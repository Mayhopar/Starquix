import type { FoundAnimation } from './motionKeyframes';
import { splitToken, type Definition, type Mode } from './playbackSource';
import { decodeTokens } from './playbackTokens';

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
const DEFINES_RE = /^\[(?:view|scroll)-timeline-name:(--[A-Za-z0-9_-]+)\]$/;
const NAMED_REF_RESP = [
  /^!?\[animation-timeline:(--[A-Za-z0-9_-]+)\]$/,
  /^\[--sq-motion-timeline:timeline\((--[A-Za-z0-9_-]+)\)\]$/,
];

function namedTimelineRef(utility: string): string | null {
  for (const re of NAMED_REF_RESP) {
    const match = re.exec(utility);
    if (match) return match[1];
  }
  return null;
}

const sameRow = (a: Row, b: Row) => a.file === b.file && a.key === b.key;
const combine = (...parts: (string | null | undefined)[]) =>
  parts.filter(Boolean).join('; ') || null;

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

type Owned = { owner?: Row; candidates: Row[]; problem?: string };

/** Resolves by scan-wide unique key (rows may span .astro files). Candidates are visited owners for refusals. */
function ownerOf(info: Info, name: string, byKey: Map<string, Info[]>): Owned {
  const candidates: Row[] = [];
  const selfCount = info.defines.get(name);
  if (selfCount) {
    candidates.push(info.row);
    if (selfCount > 1) return { candidates, problem: `timeline ${name} is declared ambiguously on ${info.row.key}` };
  }
  const seen = new Set<string>([info.row.key]);
  let parentKey = info.row.parentKey;
  while (parentKey !== null) {
    if (seen.has(parentKey)) return { candidates, problem: `timeline ${name} owner chain has a cycle` };
    seen.add(parentKey);
    const parents = byKey.get(parentKey);
    if (!parents) return { candidates, problem: `timeline ${name} has no unambiguous owner` };
    if (parents.length > 1) {
      for (const p of parents) if (p.defines.has(name)) candidates.push(p.row);
      return { candidates, problem: `duplicate element key ${parentKey} in timeline owner chain` };
    }
    const parent = parents[0];
    const count = parent.defines.get(name);
    if (count) {
      if (count > 1) {
        candidates.push(parent.row);
        return { candidates, problem: `timeline ${name} is declared ambiguously on ${parent.row.key}` };
      }
      // CSS resolves a declaration on the element itself before any ancestor, but the chain still has to be sound.
      if (!selfCount) return { owner: parent.row, candidates };
    }
    parentKey = parent.row.parentKey;
  }
  return selfCount ? { owner: info.row, candidates } : { candidates, problem: `timeline ${name} has no unambiguous owner` };
}

/** Every animation declaration on the rows, grouped by its named timeline owner (not keyframe name). */
export function indexPlayback(rows: Row[], defs: Map<string, Definition>): Binding[] {
  const infos = rows.map(scan);
  const byKey = new Map<string, Info[]>();
  for (const info of infos) {
    const list = byKey.get(info.row.key) ?? [];
    list.push(info);
    byKey.set(info.row.key, list);
  }
  const duplicates = new Set([...byKey].filter(([, list]) => list.length > 1).map(([key]) => key));
  const all: Binding[] = [];
  const unresolved: { problem: string; candidates: Row[]; name: string }[] = [];
  for (const info of infos) {
    const duplicate = duplicates.has(info.row.key)
      ? `duplicate element key ${info.row.key} in scan` : null;
    for (const [prefix, utilities] of info.scopes) {
      // A named reference not consumed by an emitted animation in the same prefix would disappear from its group.
      // Important timeline references are never consumed even when an animate utility sits in the same prefix.
      const hasAnimation = utilities.some(u => ANIMATE_RE.test(u));
      for (const utility of utilities) {
        const ref = namedTimelineRef(utility);
        if (!ref) continue;
        const importantTimeline = /^!\[animation-timeline:/.test(utility);
        if (hasAnimation && !importantTimeline) continue;
        const owned = ownerOf(info, ref, byKey);
        const kind = importantTimeline ? 'important native'
          : utility.includes('--sq-motion-timeline') ? 'dormant' : 'native';
        unresolved.push({
          problem: `unpaired ${kind} timeline reference ${ref} in prefix ${prefix || '(base)'} on ${info.row.file}:${info.row.key}`,
          candidates: owned.owner ? [owned.owner] : owned.candidates,
          name: ref,
        });
      }
      for (const utility of utilities) {
        const match = ANIMATE_RE.exec(utility);
        if (!match) continue;
        const suffix = match[1];
        const def: Definition = defs.get(suffix) ?? {
          file: '', text: '', name: suffix, ms: null, delay: 0, iterations: 1,
          easing: 'ease', direction: 'normal', fill: 'none',
          problem: `missing playback definition for ${utility}`,
        };
        const decoded = decodeTokens(utilities, def);
        const timeline = decoded.timeline;
        let problem = combine(duplicate, info.row.problem, def.problem, decoded.problem);
        let group: string | null = null;
        if (timeline?.startsWith('--')) {
          const owned = ownerOf(info, timeline, byKey);
          if (owned.owner) {
            group = groupId(owned.owner, timeline);
            if (owned.owner.problem) problem = combine(problem, owned.owner.problem);
          } else {
            problem = combine(problem, owned.problem ?? `timeline ${timeline} has no unambiguous owner`);
            unresolved.push({ problem: problem!, candidates: owned.candidates, name: timeline });
          }
        }
        all.push({
          id: bindingId(info.row, prefix, utility), row: info.row, prefix, utility, def,
          mode: decoded.mode, timeline: decoded.timeline, range: decoded.range,
          group, detached: decoded.detached, problem,
          clock: decoded.clock, generatedScroll: decoded.generatedScroll,
        });
      }
    }
  }
  const byRow = new Map<string, Row[]>();
  for (const row of rows) {
    const list = byRow.get(row.key) ?? [];
    list.push(row);
    byRow.set(row.key, list);
  }
  const visible = all.filter(b => !isShadowed(b, all, byRow));
  const groups = new Map<string, Binding[]>();
  for (const b of visible) {
    if (!b.group || b.detached) continue;
    const list = groups.get(b.group) ?? [];
    list.push(b);
    groups.set(b.group, list);
  }
  // An unresolved member refuses every plausible candidate owner's group, without touching distinct sections.
  const extra = new Map<string, string[]>();
  for (const u of unresolved) {
    if (!u.problem) continue;
    for (const candidate of u.candidates) {
      const id = groupId(candidate, u.name);
      if (!groups.has(id)) continue;
      const list = extra.get(id) ?? [];
      list.push(u.problem);
      extra.set(id, list);
    }
  }
  for (const [id, list] of groups) {
    const problems = [...new Set([
      ...list.flatMap(b => (b.problem ? [b.problem] : [])),
      ...(extra.get(id) ?? []),
    ])];
    if (!problems.length) continue;
    const message = problems.join('; ');
    for (const b of list) b.problem = message;
  }
  return visible;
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

type Guards = { variants: string[]; supports: string[] };

const unescapeArbitrary = (s: string) => s.replace(/\\_/g, '\u0000').replace(/_/g, ' ').replace(/\u0000/g, '_');

function stripOuterParens(s: string): string {
  let out = s.trim();
  for (;;) {
    if (!out.startsWith('(') || !out.endsWith(')')) break;
    let depth = 0, wraps = true;
    for (let i = 0; i < out.length; i++) {
      if (out[i] === '(') depth++;
      else if (out[i] === ')') {
        depth--;
        if (depth === 0 && i < out.length - 1) { wraps = false; break; }
      }
    }
    if (!wraps || depth !== 0) break;
    out = out.slice(1, -1).trim();
  }
  return out;
}

function normalizeCondition(s: string): string {
  return stripOuterParens(s).replace(/\s+/g, ' ').replace(/\s*:\s*/g, ':').replace(/\s*\/\s*/g, '/').trim();
}

function splitConjunction(s: string): string[] {
  const parts: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && s.slice(i, i + 5).toLowerCase() === ' and ') {
      parts.push(s.slice(start, i));
      start = i + 5;
      i += 4;
    }
  }
  parts.push(s.slice(start));
  return parts.map(normalizeCondition).filter(Boolean);
}

/** Break a chained supports-[A]:supports-[B] and a conjunction supports-[(A)_and_(B)] into the same atoms. */
function supportAtoms(inner: string): string[] | null {
  const condition = unescapeArbitrary(inner).trim();
  if (!condition) return null;
  let depth = 0;
  for (const c of condition) {
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth < 0) return null; }
  }
  if (depth !== 0) return null;
  return splitConjunction(condition);
}

function guardsOf(prefix: string): Guards | null {
  const variants: string[] = [];
  const supports: string[] = [];
  for (const seg of prefixSegments(prefix)) {
    if (!seg) continue;
    if (seg.startsWith('[') && seg.endsWith(']') && seg.includes('&')) continue;
    if (seg.startsWith('supports-[') && seg.endsWith(']')) {
      const atoms = supportAtoms(seg.slice('supports-['.length, -1));
      if (!atoms || !atoms.length) return null;
      supports.push(...atoms);
      continue;
    }
    variants.push(seg);
  }
  supports.sort();
  return { variants, supports };
}

const sameGuards = (a: Guards, b: Guards) => JSON.stringify(a) === JSON.stringify(b);

/** A malformed binding or an important animation/timeline/range declaration must never be hidden. */
function hasImportantShadowOverride(b: Binding): boolean {
  return b.row.classes.split(/\s+/).filter(Boolean).some(token => {
    const [prefix, utility] = splitToken(token);
    if (prefix !== b.prefix) return false;
    const bare = utility.replace(/^!/, '').replace(/!$/, '');
    if (bare === utility) return false;
    return bare === b.utility || /^animate-/.test(bare) || /^\[animation-(?:timeline|range):/.test(bare);
  });
}

/** A direct binding is dead CSS only when the same owner's guarded descendant path is provably more specific.
 * Equal-origin non-important rules: the tag-only descendant path adds type specificity, so source order cannot win. */
function isShadowed(b: Binding, all: Binding[], by: Map<string, Row[]>): boolean {
  if (!b.group || b.problem || hasImportantShadowOverride(b)) return false;
  const self = selectorOf(b.prefix);
  if ('problem' in self || self.tags.length) return false;
  const guards = guardsOf(b.prefix);
  if (!guards) return false;
  return all.some(other => {
    if (other === b || other.group !== b.group || other.problem || hasImportantShadowOverride(other)) return false;
    const path = selectorOf(other.prefix);
    if ('problem' in path || path.tags.length === 0) return false;
    const otherGuards = guardsOf(other.prefix);
    if (!otherGuards || !sameGuards(guards, otherGuards)) return false;
    return matchesTarget(other, b.row, path.tags, by);
  });
}

function parentRow(row: Row, by: Map<string, Row[]>): Row | null {
  if (row.parentKey === null) return null;
  const list = by.get(row.parentKey);
  return list && list.length === 1 ? list[0] : null;
}

function relation(carrier: Row, target: Row, by: Map<string, Row[]>): 'self' | 'ancestor' | 'none' {
  const seen = new Set<string>();
  let cur: Row | null = target;
  while (cur) {
    if (sameRow(cur, carrier)) return cur === target ? 'self' : 'ancestor';
    if (seen.has(cur.key)) return 'none';
    seen.add(cur.key);
    cur = parentRow(cur, by);
  }
  return 'none';
}

function matchesTarget(b: Binding, target: Row, tags: string[], by: Map<string, Row[]>): boolean {
  if (!tags.length) return sameRow(b.row, target);
  let cur: Row | null = target;
  for (const tag of tags) {
    if (!cur || cur.tag.toLowerCase() !== tag) return false;
    cur = parentRow(cur, by);
  }
  return cur !== null && sameRow(b.row, cur);
}

/** The source binding a reported animation belongs to; refusals return a copy so the index is never mutated. */
export function resolveEffect(all: Binding[], rows: Row[], effect: FoundAnimation): Binding | null {
  const by = new Map<string, Row[]>();
  for (const row of rows) {
    const list = by.get(row.key) ?? [];
    list.push(row);
    by.set(row.key, list);
  }
  const targetRows = rows.filter(row => row.key === effect.key);
  const target = targetRows.length === 1 ? targetRows[0] : undefined;
  const named = all.filter(b => b.def.name === effect.name);
  if (!named.length) return null;
  const lock = (b: Binding, why: string): Binding => ({ ...b, problem: combine(b.problem, why) });
  const relOf = (b: Binding) => (target ? relation(b.row, target, by) : 'none');

  if (targetRows.length > 1) {
    const related = named.find(b => targetRows.some(row => sameRow(row, b.row)));
    return related ? lock(related, `duplicate element key ${effect.key} makes the target ambiguous`) : null;
  }
  if (effect.pseudo) {
    const related = named.filter(b => {
      const rel = relOf(b);
      return rel === 'self' || rel === 'ancestor';
    });
    return related.length
      ? lock(related[0], `pseudo-element ${effect.pseudo} cannot be resolved from element classes`) : null;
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
  if (candidates.length > 1)
    return lock(candidates[0], `ambiguous animation ${effect.name} for ${effect.key}`);
  if (unresolved.length) return lock(unresolved[0].b, unresolved[0].why);
  return null;
}
