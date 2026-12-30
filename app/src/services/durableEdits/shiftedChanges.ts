/**
 * Changes made on an instance stay on their layer and their copy (2026-12-26
 * design, ruling S17).
 *
 * The document keeps them under `<component file>:<line>:<column>~<placement>`,
 * and the placement counts the copies of the component on the page. A gesture that
 * adds or takes a line in a component (Delete, Restore) or a copy on a page
 * (detach, delete, cut, paste, insert, duplicate) hands those keys to neighbours.
 * So does one that moves a copy past another, takes one into a new component, or
 * edits the properties of the component.
 * Its own accepted step (`shifts` in `acceptFileChanges`) takes the changes
 * under the keys it touches out: the page's tag carries them, and the next scan
 * stores them again. What a scan would not store again moves with its layer, or
 * is left out when it has no certain place. Undo and redo put back what the
 * document held. No other edit comes here; one made before the canvas shows the
 * step is stored under the keys after it (`storeUnderKeysOfNow`).
 */
import * as Y from 'yjs';
import { sameTokenSet } from '@/core/classes';
import { readTagProps } from '@/core/manifest/instanceProps';
import { scanFile } from '@/store/seo/astroScan';
import { forEachEditedSourceClassEntry, forEachSourceImageAttrsEntry, forEachSourceLinkAttrsEntry, linkMarkupFlatText, SOURCE_OVERRIDE_MAP_NAMES } from '@/store/sourceOverrideEntries';
import { forEachSourceTextEntry } from '@/store/sourceTextEntries';
import { parseKey } from '@/store/types';
import { isComponentPageFile } from '@/utils/componentPages';
import { findLocalProjectEntry } from '@/utils/localMode';
import { keyNow, latestScan, shownProp, tellsMaster, type EditedPage, type OverrideHop, type OverrideKind, type Unshown } from '@/utils/propOverrides';
import { projectCoordinate } from '@/vite-plugin/source-transform-identity';
import { buildIdentityByNode, placementId } from '../../../../preview-template/src/plugins/sq-placement.js';
import { collectImportSpecifiers } from '../../../../preview-template/src/plugins/sq-prop-fallback.js';
import { readProjectedSourceState } from './projectedSource';
import { invertIdentityMaps } from './sourceIdentity';
import { importTarget } from './templateScope';
import type { DurableFileChange, SourceCoordinate } from './types';

let editorDoc: Y.Doc | null = null;
/** Most of these gestures are accepted without the document: this is the one their stored changes are in. */
export function noteEditorDoc(doc: Y.Doc): () => void {
  editorDoc = doc;
  return () => { if (editorDoc === doc) editorDoc = null; };
}
export const editorDocOf = (projectId: string) => editorDoc?.getMap('meta').get('projectId') === projectId ? editorDoc : null;

/** Entries by map and key, as plain values. */
type Entries = Record<string, Record<string, unknown>>;
/** One accepted step, known by the ids of its identity maps: undo and redo carry the same ones. */
interface Step extends Unshown { ids: string[]; before: Entries; after: Entries }
let steps: Step[] = [];
/** Runs in staging, before the edit's own changes to the document; what it returns, after them. */
type Replay = (staged: Y.Doc) => () => void;
/** From here on a scan cuts a text or an address off, and does not store it. */
const SCANNED_LENGTH = 200;

// ── The document ────────────────────────────────────────────────────────────

const maps = (doc: Y.Doc) => [...SOURCE_OVERRIDE_MAP_NAMES, 'acceptedSourceClassTargets'].map(name => [name, doc.getMap(name)] as const);

function take(staged: Y.Doc, touches: Step['touches']): Entries {
  const out: Entries = {};
  for (const [name, map] of maps(staged)) for (const key of [...map.keys()].filter(touches)) {
    const value = map.get(key);
    (out[name] ??= {})[key] = value instanceof Y.Map ? value.toJSON() : value;
    map.delete(key);
  }
  return out;
}
const toY = (value: unknown): unknown => value && typeof value === 'object' ? new Y.Map(Object.entries(value).map(([k, v]) => [k, toY(v)])) : value;
function put(staged: Y.Doc, entries: Entries): void {
  for (const [name, map] of maps(staged)) for (const [key, value] of Object.entries(entries[name] ?? {})) map.set(key, toY(value));
}
/** These entries under other keys, without the place they were made at: from there on the key says it. */
function moved(entries: Entries, moves: ReadonlyArray<{ map: string; key: string; next: string }>): Entries {
  const out: Entries = {};
  for (const { map, key, next } of moves) {
    const entry = entries[map]?.[key];
    const value = entry && typeof entry === 'object' ? Object.fromEntries(Object.entries(entry).filter(([field]) => field !== 'sourceLocation')) : entry;
    if (typeof value === 'object' ? Object.keys(value as object).length : value !== undefined) (out[map] ??= {})[next] = value;
  }
  return out;
}

/**
 * An edit made on a page the canvas shows, when a step has given its layers other keys since. Its writer goes on under the
 * keys of that page: here they stand for their own layers, and the function returned puts all of it under the keys of now
 * (added to `stored`). Of a layer without a certain place nothing is stored: the next scan does it.
 */
export function storeUnderKeysOfNow(staged: Y.Doc, edited: ReadonlyArray<{ key: string; page?: EditedPage }>, stored: Set<string>): () => void {
  const now = new Map(edited.flatMap(({ key, page }) => { const next = page ? keyNow(key, page) : key; return next === key ? [] : [[key, next] as const]; }));
  if (!now.size) return () => {};
  const names = maps(staged).map(([name]) => name);
  const between = (from: (key: string, next: string) => [string, string]) =>
    names.flatMap(map => [...now].flatMap(([key, next]) => next === null ? [] : [{ map, key: from(key, next)[0], next: from(key, next)[1] }]));
  const news = new Set([...now.values()].filter(next => next !== null));
  const held = take(staged, key => now.has(key) || news.has(key));
  put(staged, moved(held, between((key, next) => [next, key])));
  return () => {
    const written = take(staged, key => now.has(key));
    put(staged, Object.fromEntries(Object.entries(held).map(([map, entries]) => [map, Object.fromEntries(Object.entries(entries).filter(([key]) => !news.has(key)))])));
    put(staged, moved(written, between((key, next) => [key, next])));
    for (const key of news) stored.add(key);
  };
}

// ── The files ───────────────────────────────────────────────────────────────

/** The file an import names. An alias of the project (`@components/B.astro`) is not told by its text: it is the one file on
 *  the canvas that ends like it. Without one it stays as written, and nothing in it is followed. */
function componentFile(file: string, spec: string): string {
  const target = importTarget(file, spec);
  if (target.startsWith('src/')) return target;
  const end = target.slice(target.indexOf('/'));
  const like = new Set(latestScan().flatMap(({ sourceLocation }) => sourceLocation?.file.endsWith(end) ? [sourceLocation.file] : []));
  return like.size === 1 ? [...like][0] : target;
}
/** A placed component's tag. `site`: what the tagger makes its placement of; `next`: the same after the step. Null: the tag is not there before, or after. */
interface Usage extends SourceCoordinate { component: string; site: string | null; next: string | null }
function usagesOf(file: string, raw: string): Usage[] {
  const source = raw.replace(/\r\n/g, '\n'), specifiers = collectImportSpecifiers(source);
  const nodes = scanFile(source).tags.map(tag => ({ tagName: tag.name, attributes: tag.attrs, start: tag.start }));
  return [...buildIdentityByNode(nodes.filter(node => /^[A-Z]|\./.test(node.tagName)), file, specifiers, file)].map(([{ tagName, start }, { stamped }]) => {
    const [name, ...member] = tagName.split('.'), before = source.slice(0, start);
    return { line: before.split('\n').length, column: start - before.lastIndexOf('\n'), site: stamped, next: stamped,
      component: [componentFile(file, specifiers.get(name)!), ...member].join('.') };
  });
}
const isAt = (a: SourceCoordinate | null, b: SourceCoordinate) => a?.line === b.line && a.column === b.column;
const isPage = (file: string) => file.startsWith('src/pages/') || isComponentPageFile(file);

/**
 * Inside the acceptance slot, before the edit is stored: what the step does to
 * the stored changes. Null: it touches none. Never rejects, the user's gesture
 * does not depend on it.
 */
export async function planShift(projectId: string, doc: Y.Doc, files: readonly DurableFileChange[]): Promise<{ step: Step; apply: Replay } | null> {
  try {
    const changed = new Map<string, { usages: Usage[]; to(at: SourceCoordinate): SourceCoordinate | null }>();
    const roots = new Set<string>(), shifted: string[] = [];
    const read = async (file: string) => (file.startsWith('src/') ? await readProjectedSourceState(projectId, file) : null) ?? files.find(f => f.file === file)?.afterSource ?? null;
    for (const { file, encoding, beforeSource, afterSource, identityMaps } of files) {
      if (encoding || !file.endsWith('.astro') || beforeSource === null || afterSource === null || !identityMaps?.length) continue;
      const to = ({ line, column }: SourceCoordinate) => projectCoordinate({ file, line, column }, identityMaps);
      const after = usagesOf(file, afterSource);
      const usages: Usage[] = [];
      for (const usage of usagesOf(file, beforeSource)) {
        const now = to(usage), at = after.findIndex(u => isAt(now, u));
        usages.push({ ...usage, next: after[at]?.component === usage.component ? after.splice(at, 1)[0].site : null });
      }
      usages.push(...after.map(added => ({ ...added, site: null })));
      changed.set(file, { usages, to });
      if (!isPage(file) && identityMaps[0].entries.some(({ before }) => before && !isAt(to(before), before))) shifted.push(file);
      if (shifted.includes(file) || usages.some(u => u.next !== u.site)) roots.add(file);
    }
    if (!roots.size) return null;

    // Every way to a layer they draw starts at a page that leads there, or at the file itself when it is the open one.
    const { projectedComponentImporters } = await import('./componentProperties');
    const projectPath = findLocalProjectEntry(projectId)?.path ?? `wc://${projectId}`;
    for (const file of roots) if (!isPage(file)) for (const importer of await projectedComponentImporters({ projectId, projectPath, componentPath: file })) roots.add(importer);
    /** The placements on these ways, with the one each becomes, and those that are new to their copy. */
    const placements = new Map<string, { next: string | null; hops: OverrideHop[] }>(), fresh = new Set<string>();
    /** A component is reached once per copy: its tags are read once. */
    const unchanged = new Map<string, Usage[]>();
    const usagesIn = async (file: string): Promise<Usage[]> => {
      const known = changed.get(file)?.usages ?? unchanged.get(file);
      if (known) return known;
      const usages = usagesOf(file, await read(file) ?? '');
      unchanged.set(file, usages);
      return usages;
    };
    const walk = async (file: string, was: string | null, is: string | null, outer: OverrideHop[]): Promise<void> => {
      for (const { component, site, next: nextSite, line, column } of await usagesIn(file)) {
        const [id, next] = [[was, site], [is, nextSite]].map(([parent, own]) => parent === null || own === null ? null : placementId(parent, own, 's'));
        const hops = [{ component, usage: { file, line, column } }, ...outer];
        if (id !== null) placements.set(id, { next, hops });
        if (next !== null && next !== id) fresh.add(next);
        if ((next !== id || roots.has(component)) && hops.length < 12) await walk(component, id, next, hops);
      }
    };
    for (const file of roots) if (file.endsWith('.astro')) await walk(file, '', '', []);

    const touches = (key: string): boolean => {
      const at = parseKey(key);
      if (at?.type !== 'source' || !at.placement) return false;
      const own = placements.get(at.placement);
      return shifted.includes(at.file) || fresh.has(at.placement) || (!!own && own.next !== at.placement);
    };

    const place = (key: string, placement: (at: string) => string | null, layer: (at: { file: string } & SourceCoordinate) => SourceCoordinate | null) => {
      const at = parseKey(key);
      if (at?.type !== 'source' || !at.placement) return key;
      const next = placement(at.placement), to = layer({ file: at.file, line: at.line, column: at.col });
      return next && to && `${at.file}:${to.line}:${to.column}${key.slice(`${at.file}:${at.line}:${at.col}`.length).replace(at.placement, next)}`;
    };
    const followPlacement = (at: string) => { const own = placements.get(at); return own ? own.next : fresh.has(at) ? null : at; };
    const follow = (key: string) => place(key, followPlacement, at => shifted.includes(at.file) ? changed.get(at.file)!.to(at) : at);
    const before = new Map([...placements].flatMap(([id, { next }]) => next === null ? [] : [[next, id] as const]));
    const backPlacement = (at: string) => before.get(at) ?? (placements.has(at) || fresh.has(at) ? null : at);
    const back = (key: string) => place(key, backPlacement, at =>
      projectCoordinate(at, invertIdentityMaps(shifted.includes(at.file) ? files.find(f => f.file === at.file)!.identityMaps! : [])));

    // What the next scan does not store again: the key of its layer after the step.
    const moves: Array<{ map: string; key: string; next: string }> = [];
    const consider = async (map: string, key: string, says: Array<[string, string]>) => {
      const at = parseKey(key);
      if (at?.type !== 'source' || !at.placement) return;
      const own = placements.get(at.placement), hops = own?.hops, element = { file: at.file, line: at.line, column: at.col };
      const isCarried = async ([kind, value]: [string, string]) => {
        const prop = hops && ['class', 'text', 'src', 'alt'].includes(kind) ? await shownProp(read, hops, element, kind as OverrideKind) : null;
        if (!prop) return false;
        const { usage } = hops![hops!.length - 1], given = readTagProps(await read(usage.file) ?? '', usage).values[prop];
        return typeof given === 'string' && (kind === 'class' ? sameTokenSet(value.split(/\s+/).filter(Boolean), given)
          : kind === 'text' ? [given, linkMarkupFlatText(given)].some(text => text.trim() === value.trim()) : given === value);
      };
      const isCarriedAll = (await Promise.all(says.map(isCarried))).every(Boolean);
      const source = await read(at.file) ?? '';
      if (isCarriedAll && says.every(([kind, value]) => (kind === 'class' || value.trim().length < SCANNED_LENGTH) && tellsMaster(source, element, kind as OverrideKind))) return;
      const next = follow(key);
      if (next) moves.push({ map, key, next });
      else if (!isCarriedAll) console.warn(`[stored changes] ${key} has no place after this step and is left out`, says);
    };
    const stored: Array<Parameters<typeof consider>> = [];
    forEachEditedSourceClassEntry(doc, e => { stored.push(['sourceClasses', e.key, [['class', e.classes]]]); });
    forEachSourceTextEntry(doc, e => { stored.push(['sourceText', e.key, [['text', e.textContent]]]); });
    forEachSourceImageAttrsEntry(doc, e => { stored.push(['sourceImageAttributes', e.key, Object.entries(e.attributes)]); });
    forEachSourceLinkAttrsEntry(doc, e => { stored.push(['sourceLinkAttributes', e.key, [...Object.entries(e.attributes), ...e.markup === undefined ? [] : [['text', e.markup] as [string, string]]]]); });
    for (const entry of stored) if (touches(entry[1])) await consider(...entry);
    if (moves.length) (await import('./propOverrideCommands')).followMoves(projectId, moves);

    const shown = { touches, files: [...changed.keys()], shifted };
    const step: Step = { ids: files.flatMap(f => f.identityMaps ?? []).map(map => map.id), ...shown, follow, followPlacement, before: {}, after: {},
      inverse: { ...shown, follow: back, followPlacement: backPlacement, get inverse() { return step; } } };
    return { step, apply: staged => {
      step.before = take(staged, touches);
      steps = [...steps, step].slice(-60);
      const own = moved(step.before, moves);
      return () => put(staged, own);
    } };
  } catch (error) {
    console.error('[stored changes] could not follow this step', error);
    return null;
  }
}

/** The steps an undo or redo with these files takes back or repeats, in its order. */
export function replayedShifts(files: readonly DurableFileChange[] = []): { steps: Step[]; back: boolean } {
  const carried = new Map(files.flatMap(f => f.identityMaps ?? []).map(map => [map.id, !!map.inverse]));
  const own = carried.size ? steps.filter(step => step.ids.every(id => carried.has(id))) : [];
  const back = own.length > 0 && carried.get(own[0].ids[0])!;
  return { steps: back ? own.reverse() : own, back };
}
/** The same, as steps the canvas does not show yet. */
export const unshownOf = ({ steps: own, back }: ReturnType<typeof replayedShifts>): Unshown[] => back ? own.map(step => step.inverse) : own;
/** The document's half of a replay, whole: a snapshot leaves out what the component said. */
export function replayShifts(staged: Y.Doc, { steps: own, back }: ReturnType<typeof replayedShifts>): () => void {
  if (!own.length) return () => {};
  for (const step of own) {
    const [here, there] = back ? ['after', 'before'] as const : ['before', 'after'] as const;
    step[here] = take(staged, step.touches);
    put(staged, step[there]);
  }
  const touches = (key: string) => own.some(step => step.touches(key)), held = take(staged, touches);
  return () => { take(staged, touches); put(staged, held); };
}
