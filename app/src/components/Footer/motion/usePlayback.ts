/**
 * Shared playback for found Motion animations (design: docs/superpowers/specs/2026-12-17-motion-shared-triggers-design.md).
 * Reads the current page scan and its original Astro source, indexes the named timelines, captures a deterministic
 * source snapshot, and commits one guarded class batch through the class store. The hook never touches Tailwind files.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SourceLocation } from '@/bridge';
import type { ScannedElement } from '@/context/SelectionContext';
import { useClassStore } from '@/context/ClassStoreContext';
import { readOpeningTag, extractClassAtPosition } from '@/vite-plugin/ast-updater';
import { inspectAcceptedProject } from '@/services/durableEdits/acceptance';
import { hasProjectedSource, readProjectedSourceState, withProjectedSource } from '@/services/durableEdits/projectedSource';
import { getActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { readLocalFile } from '@/utils/localElementSource';
import { parseSourceLocationFromKey } from '@/utils/sourceLocationKey';
import { definitions, splitToken, type Definition, type Mode } from './playbackSource';
import { CONFIG_FILES, mergeSources, partFiles, type SourceKeyframe } from './keyframeSources';
import { indexPlayback, members, resolveEffect, type Binding, type Row } from './playbackIndex';
import { planPlayback, type Edit, type Scope } from './playbackEdit';
import type { FoundAnimation } from './motionKeyframes';

export type Snapshot = { selected: string; id: string; all: Binding[]; revision: string };
export type Playback = {
  revision: string, name: string, labels: string[], mode: Mode | null, reason: string | null, busy: boolean,
  change: (mode: Mode, scope: Scope) => Promise<void>
};

export function assertFresh(a: Snapshot, b: Snapshot) {
  if (a.selected !== b.selected || a.id !== b.id || a.revision !== b.revision)
    throw new Error('Animation changed. Review the refreshed group and try again.');
}

export function remap(at: number, [a, b]: readonly [number, number], [x, y]: readonly [number, number]) {
  const t = b > a ? Math.min(1, Math.max(0, (at - a) / (b - a))) : 0;
  return x + (y - x) * t;
}

/** One accepted class batch for a playback change. The check reconstructs the snapshot inside the serialized store
 *  attempt; its message is preserved when the production store turns the exception into `false`. */
export async function savePlayback(
  shown: Snapshot, mode: Mode, scope: Scope,
  readSnapshot: () => Promise<Snapshot>,
  setClassesMany: (edits: Edit[], check: () => Promise<void>) => Promise<boolean>,
): Promise<boolean> {
  const edits = planPlayback(shown.all, shown.id, mode, scope);
  if (!edits.length) return true;
  let guardError: unknown;
  let result: boolean;
  try {
    result = await setClassesMany(edits, async () => {
      const current = await readSnapshot();
      try { assertFresh(shown, current); }
      catch (error) { guardError = error; throw error; }
    });
  } catch (error) {
    throw guardError ?? error;
  }
  if (!result) throw guardError ?? new Error('The class change was not saved.');
  return true;
}

// ── Source adapter ──

const combine = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join('; ') || null;

/** Small bounded memo for immutable parsed results keyed by the exact source text read this pass. */
function memoText<T>(cache: Map<string, T>, key: string, make: () => T, limit = 8): T {
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const value = make();
  cache.set(key, value);
  while (cache.size > limit) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return value;
}

function playbackToken(token: string): boolean {
  const [, utility] = splitToken(token);
  return /^!?animate-/.test(utility)
    || /^!?\[(?:view-timeline-name:|animation-timeline:|animation-range:|--sq-motion-|animation-duration:|animation-iteration-count:)/.test(utility);
}

function hasPlaybackTokens(classes: string): boolean {
  return classes.split(/\s+/).some(token => token && playbackToken(token));
}

type TimelineToken = { kind: 'define' | 'reference' | 'dormant'; prefix: string; name: string };

function timelineToken(token: string): TimelineToken | null {
  const [prefix, utility] = splitToken(token);
  const define = /^\[view-timeline-name:(--[A-Za-z0-9_-]+)\]$/.exec(utility);
  if (define) return { kind: 'define', prefix, name: define[1] };
  const reference = /^\[animation-timeline:(--[A-Za-z0-9_-]+)\]$/.exec(utility);
  if (reference) return { kind: 'reference', prefix, name: reference[1] };
  const dormant = /^\[--sq-motion-timeline:timeline\((--[A-Za-z0-9_-]+)\)\]$/.exec(utility);
  if (dormant) return { kind: 'dormant', prefix, name: dormant[1] };
  return null;
}

const timelineKey = (t: TimelineToken) => `${t.kind}\u0000${t.prefix}\u0000${t.name}`;

function timelineTokens(classes: string): TimelineToken[] {
  const out: TimelineToken[] = [];
  for (const token of classes.split(/\s+/)) {
    if (!token) continue;
    const parsed = timelineToken(token);
    if (parsed) out.push(parsed);
  }
  return out;
}

function normalizedSource(source: string): string {
  return source.replace(/\r\n/g, '\n');
}

type SourceTag = { start: number; end: number; tag: string; classes: string; dynamic: boolean; opening: string };
type ParsedSource = { tags: SourceTag[]; lineStarts: number[] };
const sourceParseCache = new Map<string, ParsedSource>();

function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function offsetFromStarts(starts: number[], line: number, column: number): number {
  const index = Math.min(Math.max(0, line - 1), starts.length - 1);
  return (starts[index] ?? 0) + Math.max(0, column - 1);
}

/** The opening tag starting at `<`; quotes and braces hide their contents from the closing `>`. */
function openingTagAt(text: string, start: number): { opening: string; end: number } | null {
  let quote = '', depth = 0;
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote && text[i - 1] !== '\\') quote = ''; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return { opening: text.slice(start, i + 1), end: i + 1 };
  }
  return null;
}

/** Every opening tag with a class attribute or expression, skipping frontmatter, comments, scripts and styles. */
function collectSourceTags(text: string, lower: string): SourceTag[] {
  const out: SourceTag[] = [];
  const front = /^---\s*\n/.exec(text);
  let i = 0;
  if (front) {
    const close = /(^|\n)---\s*(\n|$)/.exec(text.slice(front[0].length));
    if (close) i = front[0].length + (close.index ?? 0) + close[0].length;
  }
  const startTag = /<([A-Za-z][\w.:-]*)/y;
  while (i < text.length) {
    if (text[i] !== '<') { i++; continue; }
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      i = end < 0 ? text.length : end + 3;
      continue;
    }
    startTag.lastIndex = i;
    const nameMatch = startTag.exec(text);
    if (!nameMatch) { i++; continue; }
    const tag = openingTagAt(text, i);
    if (!tag) { i++; continue; }
    const opening = tag.opening;
    const dynamic = /\bclass(?:Name|:list)?\s*=\s*\{/.test(opening);
    const literal = /\bclass\s*=\s*(["'])([\s\S]*?)\1/.exec(opening)
      ?? /\bclassName\s*=\s*(["'])([\s\S]*?)\1/.exec(opening);
    const classes = literal?.[2] ?? '';
    if (classes || dynamic) out.push({ start: i, end: tag.end, tag: nameMatch[1], classes, dynamic, opening });
    i = tag.end;
    const name = nameMatch[1].toLowerCase();
    if (name === 'script' || name === 'style') {
      const close = lower.indexOf(`</${name}`, i);
      if (close >= 0) i = close;
    }
  }
  return out;
}

function parseSource(source: string): ParsedSource {
  return memoText(sourceParseCache, source, () => {
    const text = normalizedSource(source);
    return { tags: collectSourceTags(text, text.toLowerCase()), lineStarts: lineStartsOf(text) };
  });
}

function namesInTag(tag: SourceTag): string[] {
  const names = new Set<string>();
  for (const match of tag.opening.matchAll(/(?:view-timeline-name|animation-timeline)\s*:\s*(--[A-Za-z0-9_-]+)/g)) names.add(match[1]);
  for (const match of tag.opening.matchAll(/timeline\((--[A-Za-z0-9_-]+)\)/g)) names.add(match[1]);
  return [...names];
}

type TailwindWorld = {
  files: string[];
  texts: Map<string, string | null>;
  defs: Map<string, Definition>;
  keyframes: Map<string, SourceKeyframe>;
};
const tailwindParseCache = new Map<string, { defs: Map<string, Definition>; keyframes: Map<string, SourceKeyframe> }>();

async function readTailwindWorld(): Promise<TailwindWorld> {
  const configs = await Promise.all(CONFIG_FILES.map(async file => {
    try { return [file, await readLocalFile(file)] as const; }
    catch { return [file, null] as const; }
  }));
  const found = configs.find(([, text]) => text !== null);
  if (!found) return { files: [], texts: new Map(), defs: new Map(), keyframes: new Map() };
  const [configFile, configText] = found;
  const files = partFiles(configFile, configText!);
  const texts = new Map<string, string | null>([[configFile, configText]]);
  const rest = await Promise.all(files.slice(1).map(async file => {
    try { return [file, await readLocalFile(file)] as const; }
    catch { return [file, null] as const; }
  }));
  for (const [file, text] of rest) texts.set(file, text);
  const entries = files.map(file => [file, texts.get(file) ?? null] as [string, string | null]);
  const cacheKey = entries.map(([file, text]) => `${file}\u0000${text ?? '\u0001'}`).join('\u0002');
  const parsed = memoText(tailwindParseCache, cacheKey, () => ({
    defs: definitions(entries),
    keyframes: mergeSources(entries),
  }), 4);
  return { files, texts, defs: parsed.defs, keyframes: parsed.keyframes };
}

type SourceWorld = {
  rows: Row[];
  sourceRows: Row[];
  defs: Map<string, Definition>;
  keyframes: Map<string, SourceKeyframe>;
  configFiles: string[];
  sourceProblems: Map<string, string>;
  uncoveredUtilities: Set<string>;
};

async function readSourceWorld(scan: readonly ScannedElement[], projectId: string): Promise<SourceWorld> {
  const locations = new Map<string, number>();
  const locationsByFile = new Map<string, Array<{ line: number; column: number }>>();
  for (const el of scan) {
    if (!el.sourceLocation?.file) continue;
    const { file, line, column } = el.sourceLocation;
    const key = `${file}:${line}:${column}`;
    locations.set(key, (locations.get(key) ?? 0) + 1);
    const list = locationsByFile.get(file) ?? [];
    list.push({ line, column });
    locationsByFile.set(file, list);
  }

  const baseRows: Row[] = scan.map(el => {
    const file = el.sourceLocation?.file ?? parseSourceLocationFromKey(el.key)?.file ?? el.key.split(':')[0] ?? '';
    return {
      key: el.key,
      parentKey: el.parentKey ?? null,
      file,
      classes: el.classes ?? '',
      tag: el.tagName ?? '',
    };
  });

  const relevant = scan.map(el => hasPlaybackTokens(el.classes ?? ''));
  const astroFiles = [...new Set(scan.flatMap((el, index) =>
    relevant[index] && el.sourceLocation?.file ? [el.sourceLocation.file] : []))];
  const astroTexts = new Map<string, string | null>();
  const loadAstro = async () => {
    await Promise.all(astroFiles.map(async file => {
      astroTexts.set(file, await readProjectedSourceState(projectId, file).then(text => text ?? null).catch(() => null));
    }));
  };
  // Inside a guarded acceptance slot the projection is already open; inspecting would queue on this lane.
  // Elsewhere read only the accepted Astro files under a short projection, then leave it before unrelated reads.
  if (astroFiles.length) {
    if (hasProjectedSource(projectId)) await loadAstro();
    else await inspectAcceptedProject(projectId, revision => withProjectedSource(projectId, revision, loadAstro));
  }
  const rowProblems = new Map<number, string>();
  const scannedSourceClasses = new Map<number, string>();
  const readFiles = new Map<string, string | null>();

  await Promise.all(scan.map(async (el, index) => {
    if (!relevant[index]) return;
    const row = baseRows[index];
    if (!el.sourceLocation) { rowProblems.set(index, 'Animation source is unavailable.'); return; }
    const loc = el.sourceLocation;
    if (!loc.file) { rowProblems.set(index, 'Animation source is unavailable.'); return; }
    const file = loc.file;
    const locKey = `${file}:${loc.line}:${loc.column}`;
    if ((locations.get(locKey) ?? 0) > 1) {
      rowProblems.set(index, 'Repeated component instances make timeline ownership ambiguous.');
    }
    try {
      const text = astroTexts.get(file) ?? null;
      if (!readFiles.has(file)) readFiles.set(file, text);
      if (text == null) { rowProblems.set(index, combine(rowProblems.get(index), 'Animation source is unavailable.')!); return; }
      const opening = readOpeningTag(text, loc);
      const classes = extractClassAtPosition(text, loc);
      if (!classes || /\bclass(?:Name|:list)?\s*=\s*\{/.test(opening)) {
        rowProblems.set(index, combine(rowProblems.get(index), 'This animation uses a dynamic class expression.')!);
        return;
      }
      scannedSourceClasses.set(index, classes);
      row.classes = classes;
    } catch (error) {
      rowProblems.set(index, combine(rowProblems.get(index), error instanceof Error ? error.message : String(error))!);
    }
  }));

  const rows: Row[] = baseRows.map((row, index) => {
    const problem = rowProblems.get(index);
    if (problem) return { ...row, problem: combine(row.problem, problem)! };
    if (relevant[index] && scannedSourceClasses.has(index)) return { ...row, classes: scannedSourceClasses.get(index)! };
    return row;
  });

  // Compare named timeline references in the files we read with the references covered by scanned rows.
  const sourceCounts = new Map<string, { token: TimelineToken; count: number }>();
  const scanCounts = new Map<string, number>();
  for (const classes of scannedSourceClasses.values()) {
    for (const token of timelineTokens(classes)) scanCounts.set(timelineKey(token), (scanCounts.get(timelineKey(token)) ?? 0) + 1);
  }

  const sourceProblems = new Map<string, string>();
  const uncoveredUtilities = new Set<string>();
  for (const [file, text] of readFiles) {
    if (text == null) continue;
    const parsed = parseSource(text);
    const offsets = (locationsByFile.get(file) ?? [])
      .map(loc => offsetFromStarts(parsed.lineStarts, loc.line, loc.column))
      .sort((a, b) => a - b);
    let offsetIndex = 0;
    for (const tag of parsed.tags) {
      const tokens = timelineTokens(tag.classes);
      const playback = tag.dynamic ? namesInTag(tag).length > 0 || /animate-|view-timeline-name|animation-timeline|--sq-motion-/.test(tag.opening)
        : hasPlaybackTokens(tag.classes);
      if (!playback) continue;
      while (offsetIndex < offsets.length && offsets[offsetIndex] < tag.start) offsetIndex++;
      const covered = offsetIndex < offsets.length && offsets[offsetIndex] <= tag.end;
      if (!covered) {
        if (tag.dynamic) {
          for (const name of namesInTag(tag)) sourceProblems.set(name, `Source contains a dynamic ${name} timeline reference missing from the scan.`);
        }
        for (const match of tag.classes.matchAll(/(?:^|\s)(?:[^\s]*:)?!?(animate-([A-Za-z0-9_-]+))/g)) {
          uncoveredUtilities.add(match[1]);
        }
      }
      for (const token of tokens) {
        const key = timelineKey(token);
        const entry = sourceCounts.get(key) ?? { token, count: 0 };
        entry.count++;
        sourceCounts.set(key, entry);
      }
    }
  }
  for (const { token, count } of sourceCounts.values()) {
    if (count > (scanCounts.get(timelineKey(token)) ?? 0)) {
      const what = token.kind === 'dormant' ? 'dormant timeline reference' : `${token.kind} reference`;
      sourceProblems.set(token.name, `Source contains a ${what} for ${token.name} missing from the scan.`);
    }
  }

  const tailwind = await readTailwindWorld();
  return {
    rows,
    sourceRows: rows,
    defs: tailwind.defs,
    keyframes: tailwind.keyframes,
    configFiles: tailwind.files,
    sourceProblems,
    uncoveredUtilities,
  };
}

function clockProblem(b: Binding): string | null {
  if (b.def.problem) return null;
  if (Number.isFinite(b.def.iterations) && b.def.iterations > 1) {
    return `This animation repeats ${b.def.iterations} times and cannot use shared playback.`;
  }
  if (b.clock == null && b.mode !== 'scroll') {
    return 'This animation has an unknown clock and cannot use shared playback.';
  }
  return null;
}

function groupNameOf(b: Binding): string | null {
  if (b.group) {
    try {
      const parsed = JSON.parse(b.group) as [string, string, string];
      return parsed[2] ?? null;
    } catch { return null; }
  }
  return b.timeline?.startsWith('--') ? b.timeline : null;
}

function timelineNamesOf(b: Binding): string[] {
  const names = new Set<string>();
  const groupName = groupNameOf(b);
  if (groupName) names.add(groupName);
  if (b.timeline?.startsWith('--')) names.add(b.timeline);
  for (const token of timelineTokens(b.row.classes)) names.add(token.name);
  return [...names];
}

function annotateBindings(all: Binding[], world: SourceWorld): Binding[] {
  const annotated = all.map((binding) => {
    const extras: string[] = [];
    const clock = clockProblem(binding);
    if (clock) extras.push(clock);
    for (const name of timelineNamesOf(binding)) {
      const problem = world.sourceProblems.get(name);
      if (problem) extras.push(problem);
    }
    if (world.uncoveredUtilities.has(binding.utility)) {
      extras.push(`Source contains ${binding.utility} missing from the scan.`);
    }
    return { ...binding, problem: combine(binding.problem, ...extras) };
  });
  const groups = new Map<string, Binding[]>();
  for (const binding of annotated) {
    if (!binding.group || binding.detached) continue;
    const list = groups.get(binding.group) ?? [];
    list.push(binding);
    groups.set(binding.group, list);
  }
  for (const list of groups.values()) {
    const problems = [...new Set(list.flatMap(b => (b.problem ? [b.problem] : [])))];
    if (!problems.length) continue;
    const message = problems.join('; ');
    for (const binding of list) binding.problem = message;
  }
  return annotated;
}

type Loaded = {
  snapshot: Snapshot;
  binding: Binding | null;
  name: string;
  labels: string[];
  reason: string | null;
  targetKey: string;
  targetName: string;
  targetPseudo: string | null;
};

const fallbackId = (target: FoundAnimation) =>
  JSON.stringify(['unresolved', target.key, target.name, target.pseudo ?? null]);

function normalizedRow(row: Row) {
  return { key: row.key, parentKey: row.parentKey, file: row.file, tag: row.tag, classes: row.classes, problem: row.problem ?? null };
}

function normalizedBinding(b: Binding) {
  return {
    id: b.id, prefix: b.prefix, utility: b.utility, mode: b.mode, timeline: b.timeline, range: b.range,
    group: b.group, detached: b.detached, clock: b.clock, generatedScroll: b.generatedScroll, problem: b.problem,
    row: normalizedRow(b.row),
    def: {
      file: b.def.file, text: b.def.text, name: b.def.name, ms: b.def.ms, delay: b.def.delay,
      iterations: b.def.iterations === Infinity ? 'infinite' : b.def.iterations,
      easing: b.def.easing, direction: b.def.direction, fill: b.def.fill, problem: b.def.problem,
    },
  };
}

function revisionOf(
  target: FoundAnimation, selected: string, id: string, all: Binding[], resolved: Binding | null,
  world: SourceWorld, projectId: string,
): string {
  const groupMembers = resolved ? members(all, resolved) : [];
  const sortedMembers = [...groupMembers].sort((a, b) => a.id.localeCompare(b.id)).map(normalizedBinding);
  const rows = new Map<string, Row>();
  const targetRows = world.sourceRows.filter(row => row.key === target.key);
  targetRows.forEach(row => rows.set(`${row.file}\u0000${row.key}`, row));
  groupMembers.forEach(b => rows.set(`${b.row.file}\u0000${b.row.key}`, b.row));
  let owner: { name: string; row: Row } | null = null;
  if (resolved?.group) {
    try {
      const [file, key, name] = JSON.parse(resolved.group) as [string, string, string];
      const row = world.sourceRows.find(r => r.file === file && r.key === key);
      if (row) { owner = { name, row }; rows.set(`${file}\u0000${key}`, row); }
    } catch { /* malformed group id is already a binding problem */ }
  }
  const names = [...new Set(groupMembers.map(b => b.def.name))].sort();
  const keyframes = names.map(name => {
    const source = world.keyframes.get(name);
    return { name, text: source?.text ?? null, file: source?.file ?? null, problem: source?.problem ?? null };
  });
  const suffixes = [...new Set(groupMembers.map(b => b.utility.replace(/^!?animate-/, '')))].sort();
  const missingDefinitions = suffixes.filter(suffix => !world.defs.has(suffix));
  const page = world.sourceRows.filter(row => row.parentKey === null)
    .map(row => ({ key: row.key, file: row.file, tag: row.tag }))
    .sort((a, b) => `${a.file}\u0000${a.key}`.localeCompare(`${b.file}\u0000${b.key}`));
  return JSON.stringify({
    project: projectId,
    page,
    selected,
    id,
    group: resolved?.group ?? null,
    owner: owner ? { name: owner.name, row: normalizedRow(owner.row) } : null,
    target: { key: target.key, name: target.name, pseudo: target.pseudo ?? null },
    rows: [...rows.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => normalizedRow(row)),
    membership: sortedMembers,
    config: { files: world.configFiles, definitions: suffixes.map(suffix => world.defs.get(suffix)?.text ?? null), missingDefinitions },
    keyframes,
  });
}

async function buildLoaded(target: FoundAnimation, scan: readonly ScannedElement[]): Promise<Loaded> {
  const projectId = getActiveSaveProjectId();
  if (!projectId) throw new Error('Animation source is unavailable.');
  const world = await readSourceWorld(scan, projectId);
  let all = annotateBindings(indexPlayback(world.rows, world.defs), world);
  const resolved = resolveEffect(all, world.rows, target);
  if (resolved) {
    const index = all.findIndex(b => b.id === resolved.id);
    if (index >= 0) all = all.map((b, i) => (i === index ? resolved : b));
  }
  const selected = target.key;
  const id = resolved?.id ?? fallbackId(target);
  const labels = resolved
    ? members(all, resolved).map(b => b.def.name || b.utility.replace(/^!?animate-/, ''))
    : [target.name];
  const name = resolved ? (groupNameOf(resolved) ?? resolved.def.name ?? target.name) : target.name;
  let reason = resolved?.problem ?? null;
  if (resolved && !reason) {
    const unsafe = members(all, resolved).find(b => b.problem);
    if (unsafe) reason = unsafe.problem ?? null;
  }
  if (!resolved) reason = 'This animation cannot be mapped to a single playback group.';
  const revision = revisionOf(target, selected, id, all, resolved, world, projectId);
  const snapshot: Snapshot = { selected, id, all, revision };
  return {
    snapshot,
    binding: resolved,
    name,
    labels,
    reason,
    targetKey: target.key,
    targetName: target.name,
    targetPseudo: target.pseudo ?? null,
  };
}

function errorLoaded(target: FoundAnimation, error: unknown): Loaded {
  const message = error instanceof Error ? error.message : String(error);
  const id = fallbackId(target);
  return {
    snapshot: { selected: target.key, id, all: [], revision: JSON.stringify({ selected: target.key, id, error: message }) },
    binding: null,
    name: target.name,
    labels: [target.name],
    reason: message,
    targetKey: target.key,
    targetName: target.name,
    targetPseudo: target.pseudo ?? null,
  };
}

const sameAnimation = (a: FoundAnimation | null, b: FoundAnimation | null) =>
  !!a && !!b && a.key === b.key && a.name === b.name && (a.pseudo ?? null) === (b.pseudo ?? null);

const sameTarget = (loaded: Loaded | null, target: FoundAnimation | null) =>
  !!loaded && !!target && loaded.targetKey === target.key && loaded.targetName === target.name
  && loaded.targetPseudo === (target.pseudo ?? null);

export type PlaybackInput = {
  target: FoundAnimation | null;
  rows: readonly ScannedElement[];
  revision: number;
  refresh: (mode: Mode, changed?: boolean) => Promise<void>;
  onProblem?: (message: string | null, key?: string | null) => void;
};

export function usePlayback(input: PlaybackInput): Playback | null {
  const { target, rows, revision, refresh, onProblem } = input;
  const store = useClassStore();
  const setClassesMany = store?.setClassesMany;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(input);
  inputRef.current = input;
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const pending = useRef(false);
  const running = useRef(false);
  const waiters = useRef<Array<() => void>>([]);

  const requestLoad = useCallback((): Promise<void> => {
    generation.current++;
    pending.current = true;
    const waiter = new Promise<void>(resolve => waiters.current.push(resolve));
    if (!running.current) {
      running.current = true;
      void (async () => {
        while (pending.current) {
          pending.current = false;
          const gen = generation.current;
          const current = inputRef.current;
          if (!current.target) {
            if (gen === generation.current && mounted.current) setLoaded(null);
            continue;
          }
          let next: Loaded;
          try { next = await buildLoaded(current.target, current.rows); }
          catch (error) { next = errorLoaded(current.target, error); }
          if (!mounted.current) break;
          if (gen !== generation.current) continue;
          setLoaded(next);
        }
        running.current = false;
        const done = waiters.current;
        waiters.current = [];
        done.forEach(resolve => resolve());
      })();
    }
    return waiter;
  }, []);

  useEffect(() => {
    mounted.current = true;
    if (!target) {
      generation.current++;
      pending.current = false;
      setLoaded(null);
      return;
    }
    void requestLoad();
  }, [target, rows, revision, requestLoad]);

  useEffect(() => () => {
    mounted.current = false;
    generation.current++;
    pending.current = false;
  }, []);

  const notifyProblem = useCallback((message: string | null, key?: string | null) => {
    inputRef.current.onProblem?.(message, key);
  }, []);

  const performChange = useCallback(async (current: Loaded, mode: Mode, scope: Scope) => {
    if (busyRef.current) return;
    if (current.reason) { notifyProblem(current.reason, current.targetKey); return; }
    if (current.binding?.mode === mode) return;
    const previousMode = current.binding?.mode ?? mode;
    busyRef.current = true;
    setBusy(true);
    notifyProblem(null, current.targetKey);
    let failure: unknown;
    try {
      if (typeof setClassesMany !== 'function') throw new Error('The class change was not saved.');
      await savePlayback(
        current.snapshot, mode, scope,
        async () => {
          const latest = inputRef.current;
          const selected = latest.target;
          if (!selected) throw new Error('Animation changed. Select it again.');
          const built = await buildLoaded(selected, latest.rows);
          if (!sameAnimation(inputRef.current.target, selected)) throw new Error('Animation changed. Select it again.');
          return built.snapshot;
        },
        (edits, check) => setClassesMany(edits, check),
      );
    } catch (error) {
      failure = error;
    }
    try {
      await inputRef.current.refresh(failure ? previousMode : mode, !failure);
    } catch { /* refresh failure leaves the panel problem from the save */ }
    try { await requestLoad(); } catch { /* the panel keeps the error */ }
    if (failure) notifyProblem(failure instanceof Error ? failure.message : String(failure), current.targetKey);
    busyRef.current = false;
    setBusy(false);
  }, [notifyProblem, requestLoad, setClassesMany]);

  if (!target || !sameTarget(loaded, target)) return null;
  const current = loaded!;
  return {
    revision: current.snapshot.revision,
    name: current.name,
    labels: current.labels,
    mode: current.reason ? null : current.binding?.mode ?? null,
    reason: current.reason,
    busy,
    change: (mode: Mode, scope: Scope) => performChange(current, mode, scope),
  };
}
