import type { FoundAnimation } from './motionKeyframes';
import { splitToken, type Definition, type Mode } from './playbackSource';

export type Row = {
  key: string, parentKey: string | null, file: string, classes: string,
  tag: string, problem?: string
};
export type Binding = {
  id: string, row: Row, prefix: string, utility: string, def: Definition,
  mode: Mode, timeline: string | null, range: string | null,
  group: string | null, detached: boolean, problem: string | null,
  clock: number | null, generatedScroll: boolean
};

const bindingId = (row: Row, prefix: string, utility: string) =>
  JSON.stringify([row.file, row.key, prefix, utility]);
const groupId = (owner: Row, name: string) => JSON.stringify([owner.file, owner.key, name]);
export function members(all: Binding[], b: Binding): Binding[] {
  return b.group && !b.detached
    ? all.filter(x => x.group === b.group && !x.detached) : [b];
}

const ANIMATE_RE = /^animate-([A-Za-z0-9_-]+)$/;
const TIMELINE_RE = /^\[animation-timeline:([\s\S]+)\]$/;
const RANGE_RE = /^\[animation-range:([\s\S]+)\]$/;
const DEFINES_RE = /^\[(?:view|scroll)-timeline-name:(--[A-Za-z0-9_-]+)\]$/;

const rowId = (row: Row) => JSON.stringify([row.file, row.key]);
const sameRow = (a: Row, b: Row) => a.file === b.file && a.key === b.key;
const combine = (...parts: (string | null | undefined)[]) =>
  parts.filter(Boolean).join('; ') || null;

function parentOf(row: Row, by: Map<string, Row>): Row | null {
  return row.parentKey === null ? null : by.get(JSON.stringify([row.file, row.parentKey])) ?? null;
}

type Info = { row: Row; scopes: Map<string, string[]>; defines: Map<string, number> };

function scan(row: Row): Info {
  const scopes = new Map<string, string[]>();
  const defines = new Map<string, number>();
  for (const token of row.classes.split(/\s+/).filter(Boolean)) {
    const [prefix, utility] = splitToken(token);
    const list = scopes.get(prefix) ?? [];
    list.push(utility);
    scopes.set(prefix, list);
    const d = DEFINES_RE.exec(utility);
    if (d) defines.set(d[1], (defines.get(d[1]) ?? 0) + 1);
  }
  return { row, scopes, defines };
}

function uniqueToken(utilities: string[], re: RegExp): { value: string | null; problem: string | null } {
  const found = utilities.flatMap(t => {
    const m = re.exec(t);
    return m ? [m[1]] : [];
  });
  return found.length > 1
    ? { value: found[0], problem: `duplicate playback tokens (${found.length})` }
    : { value: found[0] ?? null, problem: null };
}

function ownerOf(info: Info, name: string, byId: Map<string, Info>): { owner?: Row; problem?: string } {
  const seen = new Set<string>([rowId(info.row)]);
  let parentKey = info.row.parentKey;
  while (parentKey !== null) {
    const id = JSON.stringify([info.row.file, parentKey]);
    if (seen.has(id)) return { problem: `timeline ${name} owner chain has a cycle` };
    seen.add(id);
    const parent = byId.get(id);
    if (!parent) return {};
    const count = parent.defines.get(name);
    if (count) {
      if (count > 1) return { problem: `timeline ${name} is declared ambiguously on ${parent.row.key}` };
      return { owner: parent.row };
    }
    parentKey = parent.row.parentKey;
  }
  return {};
}

/** Every animation declaration on the rows, grouped by its named timeline owner (not keyframe name). */
export function indexPlayback(rows: Row[], defs: Map<string, Definition>): Binding[] {
  const infos = rows.map(scan);
  const byId = new Map<string, Info>();
  for (const info of infos) if (!byId.has(rowId(info.row))) byId.set(rowId(info.row), info);
  const all: Binding[] = [];
  for (const info of infos) {
    for (const [prefix, utilities] of info.scopes) {
      const timeline = uniqueToken(utilities, TIMELINE_RE);
      const range = uniqueToken(utilities, RANGE_RE);
      for (const utility of utilities) {
        const match = ANIMATE_RE.exec(utility);
        if (!match) continue;
        const suffix = match[1];
        const def: Definition = defs.get(suffix) ?? {
          file: '', text: '', name: suffix, ms: null, delay: 0, iterations: 1,
          easing: 'ease', direction: 'normal', fill: 'none',
          problem: `missing playback definition for ${utility}`,
        };
        let problem = combine(info.row.problem, def.problem, timeline.problem, range.problem);
        let group: string | null = null;
        if (timeline.value?.startsWith('--')) {
          const owned = ownerOf(info, timeline.value, byId);
          if (owned.owner) {
            group = groupId(owned.owner, timeline.value);
            if (owned.owner.problem) problem = combine(problem, owned.owner.problem);
          } else {
            problem = combine(problem, owned.problem ?? `timeline ${timeline.value} has no unambiguous owner`);
          }
        }
        const mode: Mode = timeline.value !== null ? 'scroll' : def.iterations === Infinity ? 'loop' : 'once';
        all.push({
          id: bindingId(info.row, prefix, utility), row: info.row, prefix, utility, def, mode,
          timeline: timeline.value, range: range.value, group, detached: false, problem,
          clock: def.ms !== null && def.ms > 0 ? def.ms : null, generatedScroll: false,
        });
      }
    }
  }
  const groups = new Map<string, Binding[]>();
  for (const b of all) {
    if (!b.group || b.detached) continue;
    const list = groups.get(b.group) ?? [];
    list.push(b);
    groups.set(b.group, list);
  }
  for (const list of groups.values()) {
    const problems = [...new Set(list.flatMap(b => (b.problem ? [b.problem] : [])))];
    if (!problems.length) continue;
    const message = problems.join('; ');
    for (const b of list) b.problem = message;
  }
  return all;
}

// ── Resolving a reported animation to its source binding ──

function prefixSegments(prefix: string): string[] {
  const out: string[] = [];
  let depth = 0, quote = '', start = 0;
  for (let i = 0; i < prefix.length; i++) {
    const c = prefix[i];
    if (c === '\\') { i++; continue; }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === ':' && depth === 0) {
      const s = prefix.slice(start, i).trim();
      if (s) out.push(s);
      start = i + 1;
    }
  }
  const last = prefix.slice(start).trim();
  if (last) out.push(last);
  return out;
}

type Selector = { tags: string[] } | { problem: string };

function selectorOf(prefix: string): Selector {
  let selector: Selector | null = null;
  for (const seg of prefixSegments(prefix)) {
    if (!seg.startsWith('[') || !seg.endsWith(']')) continue;
    const inner = seg.slice(1, -1);
    if (!inner.includes('&')) continue;
    if (selector) return { problem: `multiple selector variants in ${prefix} cannot be resolved` };
    if (/::|:(?:before|after|first-line|first-letter|marker|selection|placeholder|backdrop|file-selector-button)\b/i.test(inner))
      return { problem: 'selector targets a pseudo-element' };
    const m = /^&((?:\s*>\s*[a-zA-Z][\w-]*)+)$/.exec(inner);
    if (!m) return { problem: `selector ${seg} cannot be mapped to a scanned element` };
    selector = { tags: [...m[1].matchAll(/>\s*([a-zA-Z][\w-]*)/g)].map(x => x[1].toLowerCase()) };
  }
  return selector ?? { tags: [] };
}

function relation(carrier: Row, target: Row, by: Map<string, Row>): 'self' | 'ancestor' | 'none' {
  const seen = new Set<string>();
  let cur: Row | null = target;
  while (cur) {
    if (sameRow(cur, carrier)) return cur === target ? 'self' : 'ancestor';
    const id = rowId(cur);
    if (seen.has(id)) return 'none';
    seen.add(id);
    cur = parentOf(cur, by);
  }
  return 'none';
}

function matchesTarget(b: Binding, target: Row, tags: string[], by: Map<string, Row>): boolean {
  if (!tags.length) return sameRow(b.row, target);
  let cur: Row | null = target;
  for (const tag of tags) {
    if (!cur || cur.tag.toLowerCase() !== tag) return false;
    cur = parentOf(cur, by);
  }
  return cur !== null && sameRow(b.row, cur);
}

/** The source binding a reported animation belongs to, or a locked binding explaining why it cannot resolve. */
export function resolveEffect(all: Binding[], rows: Row[], effect: FoundAnimation): Binding | null {
  const by = new Map<string, Row>();
  for (const row of rows) if (!by.has(rowId(row))) by.set(rowId(row), row);
  const target = rows.find(row => row.key === effect.key);
  const named = all.filter(b => b.def.name === effect.name);
  if (!named.length) return null;
  const lock = (b: Binding, why: string) => {
    b.problem = combine(b.problem, why);
    return b;
  };
  const relOf = (b: Binding) => (target ? relation(b.row, target, by) : 'none');

  if (effect.pseudo) {
    const related = named.filter(b => {
      const rel = relOf(b);
      return rel === 'self' || rel === 'ancestor';
    });
    const pick = related[0] ?? (named.length === 1 ? named[0] : undefined);
    return pick ? lock(pick, `pseudo-element ${effect.pseudo} cannot be resolved from element classes`) : null;
  }
  if (!target) {
    return named.length === 1 ? lock(named[0], `target ${effect.key} is not in the scanned page`) : null;
  }

  const candidates: Binding[] = [];
  const unresolved: { b: Binding; why: string }[] = [];
  for (const b of named) {
    const selector = selectorOf(b.prefix);
    if ('problem' in selector) {
      const rel = relOf(b);
      if (rel === 'self' || rel === 'ancestor') unresolved.push({ b, why: selector.problem });
      continue;
    }
    if (matchesTarget(b, target, selector.tags, by)) candidates.push(b);
  }
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    const why = `ambiguous animation ${effect.name} for ${effect.key}`;
    for (const b of candidates) lock(b, why);
    return candidates[0];
  }
  if (unresolved.length) return lock(unresolved[0].b, unresolved[0].why);
  return null;
}
