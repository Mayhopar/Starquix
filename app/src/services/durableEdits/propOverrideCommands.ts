import type * as Y from 'yjs';
import { parseKey, type SourceLocation } from '@/store/types';
import { isCrossFileAtOrigin, allowsCrossFileOverrideWrite, captureLocalWriteOrigin, localFileLabel, type LocalWriteOrigin } from '@/utils/localWriteScope';
import { attr, awaitsStoring, cap, editedPage, keyNow, placementNow, overrideChain, sharedChain, planOverride, setTagProp, shownProp, identityMapOf, settleOverrides, latestScan, type EditedPage, type OverrideHop, type OverrideKind, type PropFileChange } from '@/utils/propOverrides';
import { parseSourceLocationFromKey } from '@/utils/sourceLocationKey';
import { forEachEditedSourceClassEntry, forEachSourceImageAttrsEntry, editedSourceClassValue, sourceBaseValue, sourceClassBaseValue, noteFromFiles, isFromFiles, FILE_FIELD, IMAGE_BASE_FIELD } from '@/store/sourceOverrideEntries';
import { forEachSourceTextEntry } from '@/store/sourceTextEntries';
import { getObservedFileValue } from '@/services/classWriteBaseline';
import { sameTokenSet } from '@/core/classes';
import type { ScannedElement } from '@/context/SelectionContext';
import { getActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { readProjectedSourceState, withProjectedSource } from './projectedSource';
import { SourcePreparationRefused } from './commandReceipts';
import type { MaterializationCommand } from './types';
import { prepareSourceGesture } from './sourceGesture';
import { importTarget } from './templateScope';
import { withCurrentOwners } from './sourceClassIdentity';
import type { MutationSnapshot } from '@/store/documentMutation';
import type { LocalMasterOverride } from '@/store/localMasterOverrides';
import { classReadsProp, readsOnce, readTagProps, resettableOptions, typesItsProps, type SettingValue, type TagProps } from '@/core/manifest/instanceProps';
import { parseComponentManifest, propDefaults } from '@/core/manifest/parseManifest';
import { readElementContent, readOpeningTag } from '@/vite-plugin/ast-updater';
import { projectCoordinate, sourceVersion } from '@/vite-plugin/source-transform-identity';
import { collectImportSpecifiers, encodeInnerHtmlEntities, parseMarkupForm, parseValueForm } from '../../../../preview-template/src/plugins/sq-prop-fallback.js';

/** `refused`: no file can carry the edit — the reason preparePropOverrides refuses it with.
 *  `shared`: one tag draws several copies, so a value set in code on it is each copy's own data.
 *  `page`: what the canvas showed then. Without it the places are those in the files as they are now (`inFilesNow`). */
export interface PropOverrideTarget { hops: OverrideHop[]; element: SourceLocation; tagName: string; kind: OverrideKind; refused?: string; shared?: boolean; page?: EditedPage }
/** `optional`: a picture no prop can carry stays in the document alone, as its own writer handles it. */
type Item = { target: PropOverrideTarget; value: string | null; key?: string; optional?: boolean };

/**
 * How files carry an element edit made on a PAGE surface (the write-scope law
 * keeps the component file itself untouched) — captured at the gesture from the
 * scan the user is looking at. Null = written directly (same file, a master
 * surface, not local, or not scanned yet); a target = the page passes a prop.
 * `refused` = nothing can: no source position, a chain the scan cannot prove,
 * or one usage tag rendering several copies. A files-truth canvas loses an
 * editor-only edit on reload, so the edit is refused, not kept on screen.
 * `dropping`: the value is taken off, not set — one tag drawing several copies
 * can do that for all of them, except for a value set in code (`{post.title}`).
 */
export function capturePropOverride(key: string, sourceLocation: SourceLocation | undefined, origin: LocalWriteOrigin,
  kind: OverrideKind = 'class', dropping = false): PropOverrideTarget | null {
  if (!origin.armed || !origin.pageFile) return null;
  const refuse = (refused: string): PropOverrideTarget =>
    ({ hops: [], element: sourceLocation ?? { file: '', line: 0, column: 0 }, tagName: '', kind, refused });
  // No position = an untracked key (`dynamic:…`); a source key without a passed location is resolved later, as before.
  if (!sourceLocation) return parseSourceLocationFromKey(key) ? null : refuse('not editable — open in code');
  if (!isCrossFileAtOrigin(origin, sourceLocation.file) || allowsCrossFileOverrideWrite(origin, sourceLocation.file)) return null;
  const scan = latestScan();
  const el = scan.find(e => e.key === key);
  if (!el) return null;
  const hops = overrideChain(scan, key, origin.pageFile);
  const shared = !!hops && sharedChain(scan, key, origin.pageFile, hops);
  if (!hops || (shared && !dropping)) return refuse(`it comes from ${localFileLabel(sourceLocation.file)} — edit it there`);
  return { hops, element: el.sourceLocation ?? sourceLocation, tagName: el.tagName, kind, page: editedPage(), ...(shared && { shared }) };
}

/** Where the tag at a place of the canvas is in the files as they are now. Every scan names the version of the file it was
 *  drawn from; a place without one cannot be told from a place of now. */
const followPlaces = (projectId: string) => {
  const { resolve, files } = prepareSourceGesture(projectId);
  return { files, resolve: async (loc: SourceLocation) => loc.sourceVersion ? resolve(loc) : loc };
};

/** Does the tag `name` surely draw something else than `component`? Not when its import cannot be told: an alias of the
 *  project names no file here. */
async function drawsAnother(projectId: string, file: string, source: string, name: string, component: string): Promise<boolean> {
  if (/^[a-z]/.test(name)) return true;
  const spec = collectImportSpecifiers(source).get(name), target = spec && importTarget(file, spec);
  return !!target?.endsWith('.astro') && target !== component
    && await readProjectedSourceState(projectId, target).catch(() => null) !== null;
}

/**
 * The target in the files as they are now, inside the acceptance slot: accepted
 * edits have moved its tags since the scan it was captured from. Throws what a
 * stale canvas is known by when a tag is gone, or draws another component now:
 * a neighbour must never get its value.
 */
async function inFilesNow(projectId: string, target: PropOverrideTarget): Promise<PropOverrideTarget> {
  if (!target.page || target.refused) return target;
  const gesture = followPlaces(projectId);
  const hops = await Promise.all(target.hops.map(async ({ component, usage }) => {
    if (!usage.sourceVersion) return { component, usage }; // also one found by imports when it is written
    const at = await gesture.resolve(usage);
    const source = gesture.files.get(at.file)?.afterSource ?? '', name = readOpeningTag(source, at).match(/^<([^\s/>.]+)/)?.[1] ?? '';
    if (await drawsAnother(projectId, at.file, source, name, component)) throw new Error('Source element has been deleted');
    return { component, usage: at };
  }));
  return { ...target, hops, element: await gesture.resolve(target.element), page: undefined };
}
const itemsNow = (projectId: string, items: readonly Item[]): Promise<Item[]> => Promise.all(items.map(async item => ({ ...item,
  target: await inFilesNow(projectId, item.target), ...(item.key && item.target.page && { key: keyNow(item.key, item.target.page) ?? undefined }) })));
/** Stored changes named as that page shows them, under the keys and at the places of now. */
const entriesNow = async (projectId: string, entries: readonly LocalMasterOverride[], page: EditedPage): Promise<LocalMasterOverride[]> => {
  const gesture = followPlaces(projectId);
  return (await Promise.all(entries.map(async entry => {
    const key = keyNow(entry.key, page);
    return key === null ? [] : [{ ...entry, key, sourceLocation: await gesture.resolve(entry.sourceLocation).catch(() => entry.sourceLocation) }];
  }))).flat();
};

/** Push / Reset / migration: a refused capture is skipped, as before. */
const captureForKey = (key: string, kind: OverrideKind, origin: LocalWriteOrigin, dropping = false) => {
  const target = capturePropOverride(key, parseSourceLocationFromKey(key) ?? undefined, origin, kind, dropping);
  return target?.refused ? null : target;
};

/**
 * Plan several overrides as ONE set of file changes — two edits on one page
 * file must chain, not race from the same `beforeSource`. `refused` = the first
 * edit no prop can carry: a refused capture, or a shape a prop cannot express
 * (text with expressions, a dynamic img src, a moved tag).
 */
async function planAll(projectId: string, items: readonly Item[]): Promise<{ files: PropFileChange[]; refused?: string; left: Set<Item> }> {
  const files = new Map<string, PropFileChange>();
  const fetch = readOnce(file => readProjectedSourceState(projectId, file));
  const read = async (file: string) => files.get(file)?.afterSource ?? fetch(file);
  let refused: string | undefined;
  const left = new Set<Item>();
  const refuse = (item: Item, reason: string) => { left.add(item); if (!item.optional) refused ??= reason; };
  for (const item of items) {
    const { value } = item;
    let { target } = item;
    if (target.refused) { refuse(item, target.refused); continue; }
    const reasonOf = (error: unknown) => error instanceof Error ? error.message : String(error);
    // Refused for a picture too: in the document it would stand under a key that is another layer's by now.
    try { target = await inFilesNow(projectId, target); } catch (error) { left.add(item); refused ??= reasonOf(error); continue; }
    let changes: PropFileChange[];
    try {
      // An earlier item can move later tags, also along one line, but never the
      // start of the tag being edited. Rebase by identity, not total line delta.
      const at = (loc: SourceLocation) => {
        if (!loc.line) return loc;
        const projected = projectCoordinate(loc, files.get(loc.file)?.identityMaps ?? []);
        if (!projected) throw new Error('Override tag moved while preparing the setting');
        return projected;
      };
      changes = await planOverride(read, target.hops.map(hop => ({ ...hop, usage: at(hop.usage) })), at(target.element), target.tagName, target.kind, value, undefined, target.shared);
    }
    catch (error) { refuse(item, reasonOf(error)); continue; }
    for (const change of changes) {
      const prior = files.get(change.file);
      files.set(change.file, { ...change, beforeSource: prior?.beforeSource ?? change.beforeSource,
        identityMaps: [...prior?.identityMaps ?? [], ...change.identityMaps ?? []] });
    }
  }
  return { files: [...files.values()].filter(f => f.afterSource !== f.beforeSource), refused, left };
}

/** One journaled file write of whatever `plan` decides. */
async function acceptPlanned(projectId: string, plan: () => Promise<PropFileChange[]>): Promise<PropFileChange[]> {
  const { acceptFileChanges, finishAcceptedFiles } = await import('./fileAcceptance');
  let changed: PropFileChange[] = [];
  const accepted = await acceptFileChanges(`wc://${projectId}`, async () => (changed = await plan()));
  if (changed.length) await finishAcceptedFiles(accepted);
  return changed;
}

// What the files carry, per project + kind + element — a later scan's
// migration does not re-plan it. Bounded by the number of override entries.
const written = new Map<string, string | null>();
/** Stored changes left alone because another layer stands there: said once in the log. */
const skipped = new Set<string>();
const writtenKey = (projectId: string, kind: OverrideKind, key: string) => `${projectId}|${kind}|${key}`;
const noteWritten = (projectId: string, items: readonly Item[]) => {
  for (const { key, target, value } of items) {
    const now = key && target.page ? keyNow(key, target.page) : key;
    if (now) written.set(writtenKey(projectId, target.kind, now), value);
  }
};

/** Stored changes got other keys: what was tried under the old ones is not tried again. */
export function followMoves(projectId: string, moves: ReadonlyArray<{ map: string; key: string; next: string }>): void {
  const done = migratedRecord(projectId);
  const kinds: Record<string, OverrideKind[]> = { sourceClasses: ['class'], sourceText: ['text'], sourceImageAttributes: ['src', 'alt'] };
  for (const { map, key, next } of moves) for (const kind of kinds[map] ?? []) {
    const value = written.get(writtenKey(projectId, kind, key)), tried = done.get(`${kind}|${key}`);
    if (value !== undefined) written.set(writtenKey(projectId, kind, next), value);
    if (tried !== undefined) done.set(`${kind}|${next}`, tried);
  }
  saveMigratedRecord(projectId, done);
}

/** Test-only: a new session knows nothing of what this one wrote. */
export const _forgetWrittenOverridesForTests = () => written.clear();

/** Did an accepted edit write this value of `key` into files last? Then no later writer needs to. */
export const overrideWritten = (projectId: string, kind: OverrideKind, key: string, value: string) =>
  written.get(writtenKey(projectId, kind, key)) === value;

/** The file batch writing overrides as props (value null = drop the page prop).
 *  THE gate of every class/text edit acceptance (both callers run it in
 *  `prepare`): an edit no file can carry throws, so the caller's revert + toast
 *  runs instead of the canvas keeping an edit the next reload drops. */
export async function preparePropOverrides(projectId: string, revision: number, items: readonly Item[]): Promise<MaterializationCommand | null> {
  if (!items.length) return null;
  const { files, refused, left } = await withProjectedSource(projectId, revision, () => planAll(projectId, items));
  if (refused) throw new SourcePreparationRefused(refused);
  noteWritten(projectId, items.filter(i => !left.has(i)));
  return files.length ? { kind: 'file-batch', payload: { files } } : null;
}

/** One instance edit written straight to files (the <img> sync path). False =
 *  not expressible as a prop — the caller keeps its editor-only behaviour. */
export async function acceptPropOverride(projectId: string, key: string, location: SourceLocation, kind: OverrideKind,
  value: string, origin: LocalWriteOrigin): Promise<boolean> {
  const target = capturePropOverride(key, location, origin, kind);
  if (!target || target.refused) return false;
  let ok = true;
  await acceptPlanned(projectId, async () => { const r = await planAll(projectId, [{ target, value }]); ok = !r.refused; return r.files; });
  if (ok) noteWritten(projectId, [{ target, value, key }]);
  return ok;
}

type StoredChange = Pick<LocalMasterOverride, 'key' | 'kind' | 'sourceLocation' | 'value'>;
/** Every value of these entries that a file carries, to be taken off. A refused one is left out.
 *  `changed`: of a picture only the parts that are stored as changed. */
const dropItems = (entries: readonly Pick<StoredChange, 'key' | 'kind' | 'value'>[], origin: LocalWriteOrigin, changed = false): Item[] => {
  const kinds = { classes: ['class'], text: ['text'], image: ['src', 'alt'] } as const;
  return entries.flatMap(({ key, kind, value }) => kinds[kind].flatMap(k => {
    if (changed && typeof value !== 'string' && !(k in value)) return [];
    const target = captureForKey(key, k, origin, true);
    return target ? [{ target, value: null, key }] : [];
  }));
};
/** The copies one tag draws share one target: planned once, noted for every copy. */
const plannedOnce = (items: readonly Item[]) => [...new Map(items.map(i => [JSON.stringify(i.target), i])).values()];

/**
 * Push ends an override: the page stops passing the prop (the plumbing stays —
 * it is inert without a value). One journaled write; the changed files are
 * returned so the caller's undo step carries them. Of a description only what
 * `descriptionGoes` lets go.
 */
export async function dropPropOverrides(entries: readonly StoredChange[]): Promise<PropFileChange[]> {
  const projectId = getActiveSaveProjectId();
  const items = dropItems(entries, captureLocalWriteOrigin(), true);
  if (!projectId || !items.length) return [];
  let dropped: Item[] = [];
  const changed = await acceptPlanned(projectId, async () => {
    const read = readOnce(file => readProjectedSourceState(projectId, file));
    dropped = [];
    for (const item of await itemsNow(projectId, items))
      if (item.target.kind !== 'alt' || await linksOf(read, item.target).then(links => !links || descriptionGoes(read, item.target, links), () => false)) dropped.push(item);
    return (await planAll(projectId, plannedOnce(dropped))).files;
  });
  noteWritten(projectId, dropped);
  return changed;
}

/**
 * Reset of layer changes: the same, and what else shows a value that left the
 * tag. A title feeds the heading, a second heading and a description: all of
 * them show the default now, so none keeps its stored change (in `cleared`, for
 * the caller to take off in one step). Of a picture only the changed parts go,
 * and only those "Reset all changes" would take; a description that stays on the
 * tag stays stored too.
 */
export async function dropForReset(doc: Y.Doc, entries: readonly LocalMasterOverride[]): Promise<{ files: PropFileChange[]; cleared: Shown[] }> {
  const projectId = getActiveSaveProjectId();
  const origin = captureLocalWriteOrigin(), page = editedPage();
  const captured = dropItems(entries, origin, true);
  if (!projectId || !captured.length) return { files: [], cleared: clearing(entries) };
  let dropped: Item[] = [];
  let cleared: Shown[] = [];
  let shown: Shown[] = [];
  let moved: LocalMasterOverride[] = []; // the caller settles the keys it knows
  const settling = () => [...moved, ...shown.filter(s => s.settles).map(s => s.entry)];
  try {
    const files = await acceptPlanned(projectId, async () => {
      const read = readOnce(file => readProjectedSourceState(projectId, file));
      const items = await itemsNow(projectId, captured), changes = await entriesNow(projectId, entries, page);
      const known = new Set(entries.map(e => e.key)), own = new Set(changes.map(e => `${e.kind}|${e.key}`));
      moved = changes.filter(e => !known.has(e.key));
      // What the caller settled under a key that is another copy's now would wait for that copy.
      settleOverrides(entries.filter(e => keyNow(e.key, page) !== e.key && !own.has(`${e.kind}|${e.key}`)), false);
      const plan = await planReset(read, projectId, changes, items, 'layer');
      dropped = plan.dropped; shown = [];
      const gone = new Map<string, { outer: OverrideHop; props: Map<string, null> }>(); // per tag on the page
      for (const item of plan.gone) {
        const links = await linksOf(read, item.target);
        if (!links) continue;
        const outer = item.target.hops[item.target.hops.length - 1], id = JSON.stringify(outer);
        const at = gone.get(id) ?? { outer, props: new Map<string, null>() };
        gone.set(id, at);
        at.props.set(links[links.length - 1].prop, null);
      }
      for (const { outer, props } of gone.values())
        shown.push(...await showing(read, (await storedOn(doc, projectId, outer, origin.pageFile)).filter(o => !own.has(`${o.entry.kind}|${o.entry.key}`)), props));
      cleared = await plan.clears();
      settleOverrides(settling());
      return plan.files;
    });
    noteWritten(projectId, dropped);
    return { files, cleared: [...cleared, ...shown] };
  } catch (error) {
    settleOverrides(settling(), false);
    throw error;
  }
}

/**
 * The one step behind both resets: which values of `items` leave their tags (`dropped`), the files without them, and
 * what leaves the document (`clears`, given the options that are taken off too). They differ in two points: only "all"
 * keeps a text or class whose value stays by `resetOf`, and one set in code also outside a list (`shared`).
 * `gone`: the items that go by `resetOf`.
 */
async function planReset(read: ReadSource, projectId: string, entries: readonly LocalMasterOverride[], items: readonly Item[], scope: 'layer' | 'all') {
  const dropped: Item[] = [], gone: Item[] = [], kept: Item[] = [];
  for (const item of items) {
    const fate = await resetOf(read, item.target), goes = fate === 'goes';
    if (goes) gone.push(item);
    if (fate === 'stays') kept.push(item);
    if (scope === 'layer' && (goes || !['src', 'alt'].includes(item.target.kind))) dropped.push(item);
    if (scope === 'all' && goes) dropped.push({ ...item, target: { ...item.target, shared: true } });
  }
  const { files, refused } = await planAll(projectId, plannedOnce(dropped));
  if (refused) throw new SourcePreparationRefused(refused);
  return { files, dropped, gone, clears: async (options: readonly string[] = []) => clearing(entries, await keptDescriptions(read, kept, dropped, options)) };
}

/** A stored change that shows a written option; `attrs`: the parts of the image that do. */
export interface Shown { entry: LocalMasterOverride; attrs?: string[]; settles: boolean }

/** What leaves the document of `entries`: of a picture all but a description of `kept`. */
const clearing = (entries: readonly LocalMasterOverride[], kept: ReadonlySet<string> = new Set()): Shown[] => entries.flatMap((entry): Shown[] => {
  if (typeof entry.value === 'string' || !('alt' in entry.value) || !kept.has(entry.key)) return [{ entry, settles: true }];
  const attrs = Object.keys(entry.value).filter(a => a !== 'alt');
  return attrs.length ? [{ entry, attrs, settles: attrs.includes('src') }] : [];
});

/** The layers among `kept` whose description still shows a value of its tag: none of `dropped` or `writes` takes that value off. */
async function keptDescriptions(read: ReadSource, kept: readonly Item[], dropped: readonly Item[], writes: readonly string[] = []): Promise<Set<string>> {
  const shownBy = async ({ target }: Item) => {
    const links = await linksOf(read, target), { usage } = target.hops[target.hops.length - 1];
    return links ? { prop: links[links.length - 1].prop, tag: `${usage.file}:${usage.line}:${usage.column}` } : null;
  };
  const gone = new Set((await Promise.all(dropped.map(shownBy))).map(s => s && `${s.tag} ${s.prop}`));
  const out = new Set<string>();
  for (const item of kept) {
    const by = item.key && item.target.kind === 'alt' ? await shownBy(item) : null;
    if (by && !writes.includes(by.prop) && !gone.has(`${by.tag} ${by.prop}`)) out.add(item.key!);
  }
  return out;
}

type Placed = { entry: LocalMasterOverride; hops: OverrideHop[] };
/** Every stored change of a layer that the page's tag at `outer` draws, also deep inside. All places are those of now. */
async function storedOn(doc: Y.Doc, projectId: string, outer: Pick<OverrideHop, 'usage'> & Partial<OverrideHop>, pageFile: string | null): Promise<Placed[]> {
  const scan = latestScan(), page = editedPage();
  const byKey = new Map(scan.map(e => [e.key, e])), byKeyNow = new Map(scan.map(e => [keyNow(e.key, page), e]));
  const stored: { entry: LocalMasterOverride; tagName: string; hops: OverrideHop[] }[] = [];
  const add = (kind: LocalMasterOverride['kind'], e: { key: string; file: string; line: number; col: number }, value: LocalMasterOverride['value']) => {
    const el = byKeyNow.get(e.key), hops = el && pageFile ? overrideChain(scan, el.key, pageFile, byKey) : null;
    if (hops) stored.push({ entry: { kind, key: e.key, sourceLocation: el!.sourceLocation ?? { file: e.file, line: e.line, column: e.col }, value }, tagName: el!.tagName, hops });
  };
  forEachEditedSourceClassEntry(doc, e => add('classes', e, e.classes));
  forEachSourceTextEntry(doc, e => add('text', e, e.textContent));
  forEachSourceImageAttrsEntry(doc, e => add('image', e, e.attributes));
  return (await Promise.all(stored.map(async ({ entry, tagName, hops: shown }): Promise<Placed[]> => {
    const now = await inFilesNow(projectId, { hops: shown, element: entry.sourceLocation, tagName, kind: 'text', page }).catch(() => null);
    const last = now?.hops[now.hops.length - 1], { usage } = outer;
    return now && last && last.usage.file === usage.file && last.usage.line === usage.line && last.usage.column === usage.column
      && (!outer.component || outer.component === last.component) ? [{ entry: { ...entry, sourceLocation: now.element }, hops: now.hops }] : [];
  }))).flat();
}

/** Those of `found` that show one of the `written` options (null: it left the tag). */
async function showing(read: ReadSource, found: readonly Placed[], written: ReadonlyMap<string, unknown>): Promise<Shown[]> {
  const out: Shown[] = [];
  for (const { entry, hops } of found) {
    const shows = async (kind: OverrideKind) => {
      const prop = await shownProp(read, hops, entry.sourceLocation, kind);
      return prop !== null && written.has(prop) ? { back: written.get(prop) === null } : null;
    };
    if (entry.kind !== 'image') {
      const value = await shows(entry.kind === 'text' ? 'text' : 'class');
      if (value) out.push({ entry, settles: value.back });
      continue;
    }
    const src = await shows('src'), alt = await shows('alt');
    const stored = Object.keys(entry.value);
    const attrs = [...src ? ['src'] : [], ...alt ? ['alt'] : []].filter(a => stored.includes(a));
    if (attrs.length) out.push({ entry, ...(attrs.length < stored.length && { attrs }), settles: !!src?.back });
  }
  return out;
}

/**
 * The stored changes that are the written options themselves: a layer reading
 * `{Astro.props.label ?? "Button"}` gets its text stored as a change by the scan,
 * also inside a component the option is handed on to. Left there, the next scan
 * paints the old text over the new one. Classes are the caller's own.
 */
const changesShowing = async (doc: Y.Doc, projectId: string, component: string, usage: SourceLocation, pageFile: string | null,
  overrides: readonly LocalMasterOverride[], written: ReadonlyMap<string, unknown>): Promise<Shown[]> =>
  showing(file => readProjectedSourceState(projectId, file), [
    ...overrides.map(entry => ({ entry, hops: [{ component, usage }] })),
    ...(await storedOn(doc, projectId, { usage }, pageFile)).filter(({ hops }) => hops.length > 1),
  ].filter(({ entry }) => entry.kind !== 'classes'), written);

/** The options on the tag at `usage`, which must be the very tag the scan selected: the shared writer would search nearby ones. */
function settingsTag(pageSource: string, usage: SourceLocation): TagProps {
  const line = pageSource.replace(/\r\n/g, '\n').split('\n')[usage.line - 1];
  if (!line || !/^<[A-Z][\w.$]*(?=[\s/>]|$)/.test(line.slice(usage.column - 1)))
    throw new SourcePreparationRefused('Component tag is gone — reload the selection');
  return readTagProps(pageSource, usage);
}

/** `files` (planned from `pageSource`) with the options at `usage` written too. */
async function withTagProps(files: PropFileChange[], pageSource: string, usage: SourceLocation,
  writes: readonly (readonly [string, SettingValue | null])[]): Promise<PropFileChange[]> {
  const prior = files.find(f => f.file === usage.file);
  const before = prior?.afterSource ?? pageSource;
  const at = prior ? projectCoordinate(usage, prior.identityMaps ?? []) : usage;
  const nameAt = (source: string, loc: SourceLocation) => readOpeningTag(source, loc).match(/^<[^\s/>]+/)?.[0];
  if (!at || nameAt(before, at) !== nameAt(pageSource, usage))
    throw new SourcePreparationRefused('Component tag moved while preparing the setting');
  let afterSource = before;
  for (const [name, next] of writes) afterSource = await setTagProp(afterSource, at, name, next);
  const page: PropFileChange = { file: usage.file, beforeSource: pageSource, afterSource,
    identityMaps: [...prior?.identityMaps ?? [], ...afterSource === before ? [] : [identityMapOf(before, afterSource)]] };
  return [...files.filter(f => f !== prior), page].filter(f => f.afterSource !== f.beforeSource);
}

const classOwners = (items: readonly Item[]) => items.flatMap(({ target, key }) =>
  key && target.kind === 'class' ? [{ key, sourceLocation: target.element }] : []);

/** Take the part that shows a written option off the stored changes. */
export function clearShown(staged: Y.Doc, shown: readonly Shown[], clear: (doc: Y.Doc, entries: LocalMasterOverride[]) => void): void {
  clear(staged, shown.filter(s => !s.attrs).map(s => s.entry));
  for (const { entry, attrs } of shown) {
    const image = attrs && staged.getMap<Y.Map<unknown>>('sourceImageAttributes').get(entry.key);
    // What the file said about the picture goes with the picture.
    if (image) for (const field of attrs.includes('src') ? [...attrs, IMAGE_BASE_FIELD, FILE_FIELD.sourceImageAttributes] : attrs) image.delete(field);
  }
}

/**
 * One pick in a placed component's settings: the page tag passes `prop`, and
 * hand-edited classes that setting decides are dropped — they hold the full
 * class list, so they would hide the pick. One accepted write, one ⌘Z.
 * Stored text and image changes that show the option itself go too
 * (`changesShowing`); all others stay. `also`: more props the same pick
 * moves (a set copy switching to the nearest variant), in the same write.
 */
export async function acceptComponentProp(doc: Y.Doc, edit: { component: string; usage: SourceLocation; prop: string;
  value: string | number | boolean | null; also?: Readonly<Record<string, string | number | boolean | null>>;
  overrides: readonly LocalMasterOverride[]; expectedSources?: { component: string; page: string } }, snapshot?: MutationSnapshot): Promise<void> {
  const projectId = getActiveSaveProjectId();
  if (!projectId) throw new Error('Project storage is not ready');
  const { component, usage, prop, value } = edit;
  const writes = [[prop, value] as const, ...Object.entries(edit.also ?? {})];
  const origin = captureLocalWriteOrigin(), page = editedPage();
  // Keep failed captures: an affected override must be removed or the pick
  // would appear accepted while its old class prop still hides the setting.
  const captured = edit.overrides.filter(o => o.kind === 'classes').map(entry => ({
    entry, target: capturePropOverride(entry.key, entry.sourceLocation, origin, 'class'),
  }));
  const [{ acceptFileChanges, finishAcceptedFiles }, { clearLocalOverrides }] = await Promise.all([
    import('./fileAcceptance'), import('@/store/localMasterOverrides')]);
  let dropped: { entry: LocalMasterOverride; item: Item }[] = [];
  let shown: Shown[] = [];
  /** A late scan of the page before a reset must not store its text again. A new value is no reset: the page goes on showing it. */
  const settling = () => [...dropped, ...shown.filter(s => s.settles)].map(c => c.entry);
  const accepted = await acceptFileChanges(`wc://${projectId}`, async () => {
    const source = await readProjectedSourceState(projectId, component);
    const pageSource = await readProjectedSourceState(projectId, usage.file);
    if (source === null || pageSource === null) throw new SourcePreparationRefused('Source no longer exists — reload the selection');
    if (edit.expectedSources && (source !== edit.expectedSources.component || pageSource !== edit.expectedSources.page))
      throw new SourcePreparationRefused('Source changed since settings were loaded — reload the selection');
    const props = settingsTag(pageSource, usage);
    for (const [name] of writes) if (props.spread || props.code.has(name)) throw new SourcePreparationRefused(`${name} is set in code`);
    const classes = await Promise.all(captured.map(async ({ entry, target }) => ({
      entry: (await entriesNow(projectId, [entry], page))[0] ?? entry, target: target && await inFilesNow(projectId, target) })));
    dropped = classes.filter(c => writes.some(([name]) => classReadsProp(source, c.entry.sourceLocation, name))).map(({ entry, target }) => {
      if (!target || target.refused)
        throw new SourcePreparationRefused(target?.refused ?? 'Cannot locate the affected class override — reload the selection');
      return { entry, item: { target, value: null, key: entry.key } };
    });
    const { files, refused } = await planAll(projectId, dropped.map(c => c.item));
    if (refused) throw new SourcePreparationRefused(refused);
    const changes = await withTagProps(files, pageSource, usage, writes);
    shown = await changesShowing(doc, projectId, component, usage, origin.pageFile, await entriesNow(projectId, edit.overrides, page), new Map(writes));
    settleOverrides(settling());
    return changes;
  }, doc, staged => {
    clearLocalOverrides(staged, dropped.map(c => c.entry));
    clearShown(staged, shown, clearLocalOverrides);
  }, withCurrentOwners(snapshot, () => classOwners(dropped.map(c => c.item)))).catch(error => {
    settleOverrides(settling(), false);
    throw error;
  });
  noteWritten(projectId, dropped.map(c => c.item));
  await finishAcceptedFiles(accepted);
}

type ReadSource = (file: string) => Promise<string | null>;
/** Each file read once: all is judged by the same bytes. */
const readOnce = (read: ReadSource): ReadSource => {
  const files = new Map<string, Promise<string | null>>();
  return file => files.get(file) ?? files.set(file, read(file)).get(file)!;
};
/** One component on the way from the tag to the layer: the property it reads, and whether it states what to show without it. */
interface Link { component: string; prop: string; fallback: boolean }

/** The way of a tag's value to the layer, from the layer out. Null = the layer shows none.
 *  A layer that is no longer where the scan saw it is refused: its value may still be on the tag. */
async function linksOf(read: ReadSource, { hops, element, tagName, kind }: PropOverrideTarget): Promise<Link[] | null> {
  const load = async (file: string) => {
    const source = await read(file);
    if (source === null) throw new SourcePreparationRefused(`Source does not exist: ${file}`);
    return source;
  };
  const valueOf = (tag: string, name: string): string => attr(tag, name) ?? '';
  const source = await load(element.file), tag = readOpeningTag(source, element);
  const name = /^<([A-Za-z][\w-]*)/.exec(tag)?.[1];
  // A tag chosen in code (`<Tag>`) draws any element.
  if (!name || (/^[a-z]/.test(name) && name.toLowerCase() !== tagName.toLowerCase())) throw new SourcePreparationRefused('The changed layer moved — reload the selection');
  let value: string;
  if (kind === 'text') {
    try { value = readElementContent(source, element); } catch { return null; } // no content, so no text of the tag
  } else value = (kind === 'class' && valueOf(tag, 'class:list')) || valueOf(tag, kind);
  const links: Link[] = [];
  for (const [i, { component, usage }] of hops.entries()) {
    const markup = kind === 'text' && !i ? parseMarkupForm(value) : null;
    const form = markup ?? parseValueForm(value);
    if (!form) return null;
    links.push({ component, prop: form.prop, fallback: !!markup || (form as { fallback?: string }).fallback !== undefined });
    if (i < hops.length - 1) value = valueOf(readOpeningTag(await load(usage.file), usage), form.prop);
  }
  return links;
}

/**
 * May a description leave the tag with its picture? When its property is one the
 * editor made for this <img> (`imgAlt`, handed on as `cardImgAlt`), or when the
 * component's text shows this one use of it. In every other case it stays, and
 * the layer still shows as changed for it.
 */
async function descriptionGoes(read: ReadSource, { element }: PropOverrideTarget, links: readonly Link[]): Promise<boolean> {
  const source = await read(element.file) ?? '';
  return links.every(({ prop }, i) => i
    ? /Alt\d*$/.test(links[i - 1].prop) && new RegExp(`\\w${cap(links[i - 1].prop)}\\d*$`).test(prop)
    : /^imgAlt\d*$/.test(prop) || readsOnce(source, prop));
}

/**
 * What "Reset all changes" does with the value a changed layer shows. The scan
 * stores whatever the tag passes as a change of the layer, so the tag decides:
 * `stays` = a choice list or what may be one, a value set in code, or one that nothing on the way
 * states a default for (a heading would go away). A class is only such an option
 * when the component declares it as one. A description goes only by
 * `descriptionGoes`. `none` = the tag carries no value.
 */
async function resetOf(read: ReadSource, target: PropOverrideTarget): Promise<'goes' | 'stays' | 'none'> {
  const links = await linksOf(read, target);
  if (!links?.length) return 'none';
  const { prop } = links[links.length - 1], { usage } = target.hops[target.hops.length - 1];
  if (usage.line) { // 0: found by imports when it is written
    const tag = settingsTag(await read(usage.file) ?? '', usage);
    if (!(prop in tag.values)) return tag.spread || tag.code.has(prop) ? 'stays' : 'none';
  }
  const sources = await Promise.all(links.map(async link => await read(link.component) ?? ''));
  const specs = links.map((link, i) => parseComponentManifest(sources[i]).props.find(p => p.name === link.prop));
  if (specs.some(spec => spec?.control.kind === 'enum' || spec?.unsure) || (target.kind === 'alt' && !await descriptionGoes(read, target, links))) return 'stays';
  const option = specs[specs.length - 1]?.control.kind;
  if (links.some(link => link.fallback) || option === 'boolean' || prop in propDefaults(sources[sources.length - 1])) return 'goes';
  return target.kind === 'class' && !option ? 'goes' : 'stays';
}

/** Would "Reset all changes" take back any of these layer changes? Not those that only show a value it leaves on the tag. */
export async function anyLayerResets(entries: readonly LocalMasterOverride[], readFile: ReadSource): Promise<boolean> {
  const origin = captureLocalWriteOrigin(), projectId = getActiveSaveProjectId();
  const read = readOnce(readFile);
  for (const entry of entries) {
    // A part of a picture that no tag carries, such as `loading`: every reset takes it off.
    if (typeof entry.value !== 'string' && Object.keys(entry.value).some(part => part !== 'src' && part !== 'alt')) return true;
    const fates = await Promise.all(dropItems([entry], origin, true).map(async ({ target }) => resetOf(read, projectId ? await inFilesNow(projectId, target) : target)));
    // A change no file carries goes from the canvas.
    if (!fates.length || fates.some(fate => fate !== 'stays')) return true;
  }
  return false;
}

/**
 * "Reset all changes": every stored layer change of the placement leaves files
 * and document, and the changed text, number and on/off options leave the tag at
 * `usage` (null: the instance shows no options, or its tag is not on this page).
 * One accepted write, one ⌘Z. All of it is read inside the acceptance slot, so a
 * change accepted a moment ago is among it.
 */
export async function resetAllChanges({ doc, componentPath, placement, usage: shownUsage, snapshot }: { doc: Y.Doc; componentPath: string;
  placement: string | undefined; usage: SourceLocation | null; snapshot?: MutationSnapshot }): Promise<void> {
  const projectId = getActiveSaveProjectId();
  if (!projectId) throw new Error('Project storage is not ready');
  const origin = captureLocalWriteOrigin(), page = editedPage();
  const [{ acceptFileChanges, finishAcceptedFiles }, { clearLocalOverrides, localOverridesForPlacement }] = await Promise.all([
    import('./fileAcceptance'), import('@/store/localMasterOverrides')]);
  let entries: LocalMasterOverride[] = [];
  let cleared: Shown[] = [];
  let dropped: Item[] = [];
  let shown: Shown[] = [];
  let changes: PropFileChange[] = [];
  const claimed = withCurrentOwners(snapshot, () => classOwners(dropped));
  const accepted = await acceptFileChanges(`wc://${projectId}`, async () => {
    const read = readOnce(file => readProjectedSourceState(projectId, file));
    const usage = shownUsage && await followPlaces(projectId).resolve(shownUsage);
    const own = placement && placementNow(placement, page);
    entries = own === null ? [] : localOverridesForPlacement(doc, componentPath, own);
    // Until the canvas shows a step, the document lacks what the tags carry (shiftedChanges.ts): then every layer is asked.
    const canvas = editedPage();
    const onCanvas = !awaitsStoring() ? entries : latestScan().flatMap(({ key }) => {
      const at = parseKey(key);
      return at?.type === 'source' && at.file === componentPath && at.placement && placementNow(at.placement, canvas) === own ? (['classes', 'text', 'image'] as const).map(kind => ({ kind, key, value: '' })) : [];
    });
    let names: string[] = [];
    const plan = await planReset(read, projectId, entries, await itemsNow(projectId, dropItems(onCanvas, origin)), 'all');
    dropped = plan.dropped;
    changes = plan.files;
    if (usage) {
      const [source, pageSource] = [await read(componentPath), await read(usage.file)];
      if (source === null || pageSource === null) throw new SourcePreparationRefused('Source no longer exists — reload the selection');
      const tag = settingsTag(pageSource, usage);
      names = typesItsProps(source) ? resettableOptions(parseComponentManifest(source), propDefaults(source), tag) : [];
      const writes = names.map(name => [name, null] as const);
      changes = await withTagProps(plan.files, pageSource, usage, writes);
      // Its own entries go by `clearing`; these are the ones of components inside that are handed an option.
      shown = await changesShowing(doc, projectId, componentPath, usage, origin.pageFile, [], new Map(writes));
    }
    cleared = await plan.clears(names);
    settleOverrides([...cleared.filter(c => c.settles), ...shown].map(s => s.entry));
    return changes;
  }, doc, staged => {
    clearShown(staged, [...cleared, ...shown], clearLocalOverrides);
  }, claimed && {
    ...claimed,
    // Taken back a moment ago already: no ⌘Z that restores nothing.
    commit: () => { if (changes.length || cleared.length || shown.length) claimed.commit(); },
  }).catch(error => {
    settleOverrides([...entries, ...shown.map(s => s.entry)], false);
    throw error;
  });
  noteWritten(projectId, dropped);
  await finishAcceptedFiles(accepted);
}

/**
 * Overrides made before files carried them (or by a path that could not write
 * then) exist only in the editor store — they would not survive export →
 * import or deploy. After each admitted scan, write the ones on this page into
 * files. Values the files already carry are skipped without any read; the rest
 * are re-checked inside the acceptance lane, so a racing Push/Reset wins.
 */
/** Values already moved into files, per project, ACROSS sessions (owner
 * 2026-10-11): the editor cache outlives the files — after a Versions restore
 * or a restored copy, replaying an old cached edit undid the restore. One
 * migration per value, ever; a new edit is a new value (written at edit time).
 * ponytail: localStorage, per-machine — the cache it guards is per-machine too. */
const MIGRATED_KEY = (projectId: string) => `sq:override-migrated:${projectId}`;
function migratedRecord(projectId: string): Map<string, string> {
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem(MIGRATED_KEY(projectId)) ?? '{}') as Record<string, string>)); }
  catch { return new Map(); }
}
function saveMigratedRecord(projectId: string, record: Map<string, string>): void {
  try { localStorage.setItem(MIGRATED_KEY(projectId), JSON.stringify(Object.fromEntries(record))); } catch { /* best-effort: the in-memory set still guards this session */ }
}

/** `fromFiles`: `kind|key` of what the scan itself has just stored. The files show it, perhaps from a component in between. */
export async function migrateEditorOverrides(doc: Y.Doc, scannedKeys: ReadonlySet<string>, fromFiles: ReadonlySet<string> = new Set()): Promise<void> {
  const projectId = getActiveSaveProjectId();
  if (!projectId) return;
  const unmarked = unmarkedOverrides(doc, projectId, scannedKeys); // targets of THIS scan, before anything awaits
  await writeEditorOverrides(doc, projectId, scannedKeys, fromFiles);
  await noteCarriedOverrides(doc, projectId, unmarked);
}

type UnmarkedOverride = { id: string; mapName: string; key: string; attribute?: 'src' | 'alt'; value: string; item: Item };
/** Values the sources did NOT carry when compared this session (project, key, kind, value). */
const compared = new Set<string>();
/** The files a check read for an override: its component and every file passing it on. */
const checkedFiles = new Map<string, Set<string>>();
export const filesCheckedFor = (projectId: string, key: string): ReadonlySet<string> | undefined => checkedFiles.get(`${projectId}|${key}`);

/** When a migration last planned a write of an override into the files, as a running count (a write that then fails counts too: a mark less is safe).
 *  No undo step owns that write: undo brings the old value back, not the old files. */
const moved = new Map<string, number>();
let moves = 0;
export const overrideMoves = (): number => moves;
/** An undo step refused and removed is on the same count: what it wrote stays in the files too. */
export const noteRefusedStep = (): number => ++moves;
export const overrideMovedSince = (projectId: string, kind: OverrideKind, key: string, since: number): boolean =>
  (moved.get(writtenKey(projectId, kind, key)) ?? 0) > since;

/** Overrides no files mark vouches for: made or restored before marks existed. */
function unmarkedOverrides(doc: Y.Doc, projectId: string, scannedKeys: ReadonlySet<string>): UnmarkedOverride[] {
  const origin = captureLocalWriteOrigin();
  const out: UnmarkedOverride[] = [];
  const consider = (mapName: string, key: string, kind: OverrideKind, value: string, attribute?: 'src' | 'alt') => {
    const id = JSON.stringify([projectId, kind, key, value]);
    if (!scannedKeys.has(key) || compared.has(id) || isFromFiles(doc, mapName, key, attribute)) return;
    const target = captureForKey(key, kind, origin);
    // A text prop is planned as element content: typed text goes in encoded.
    if (!target) return;
    const files = checkedFiles.get(`${projectId}|${key}`) ?? new Set<string>();
    for (const file of [target.element.file, ...target.hops.flatMap(hop => [hop.component, hop.usage.file])]) files.add(file);
    checkedFiles.set(`${projectId}|${key}`, files);
    out.push({ id, mapName, key, attribute, value, item: { target, value: kind === 'text' ? encodeInnerHtmlEntities(value) : value } });
  };
  forEachEditedSourceClassEntry(doc, ({ key, classes }) => consider('sourceClasses', key, 'class', classes));
  forEachSourceTextEntry(doc, ({ key, textContent }) => consider('sourceText', key, 'text', textContent));
  forEachSourceImageAttrsEntry(doc, ({ key, attributes }) => {
    for (const attribute of ['src', 'alt'] as const) if (attributes[attribute] !== undefined) consider('sourceImageAttributes', key, attribute, attributes[attribute], attribute);
  });
  return out;
}

/** Mark the ones the files already carry. Read only: plans, never writes a file
 *  or the migrated record. */
async function noteCarriedOverrides(doc: Y.Doc, projectId: string, entries: readonly UnmarkedOverride[]): Promise<void> {
  if (!entries.length) return;
  const { inspectAcceptedProject } = await import('./acceptance');
  const carried = await inspectAcceptedProject(projectId, revision => withProjectedSource(projectId, revision, async () => {
    const found: UnmarkedOverride[] = [];
    for (const entry of entries) {
      if (compared.has(entry.id) || !await scanStillDescribes(projectId, entry.item.target)) continue; // the next scan compares it
      // One that lost its mark since (an undo) is compared again. The scan's places are those of now, so nothing is to be followed.
      if (await filesCarry(projectId, { ...entry.item, target: { ...entry.item.target, page: undefined } })) found.push(entry);
      else compared.add(entry.id);
    }
    return found;
  }));
  for (const { mapName, key, attribute, value } of carried) {
    const entry = doc.getMap<Y.Map<unknown>>(mapName).get(key);
    if (entry?.get(attribute ?? (mapName === 'sourceClasses' ? 'classes' : 'textContent')) === value) noteFromFiles(doc, mapName, key, attribute);
  }
}

/** The scan's coordinates name elements of these bytes (a write since then can put a neighbour there). */
async function scanStillDescribes(projectId: string, target: PropOverrideTarget): Promise<boolean> {
  for (const loc of [target.element, ...target.hops.map(hop => hop.usage)]) {
    if (!loc.sourceVersion) continue;
    const source = await readProjectedSourceState(projectId, loc.file);
    if (source === null || sourceVersion(source) !== loc.sourceVersion) return false;
  }
  return true;
}

/** Would writing this override change nothing? Then the files render it. */
async function filesCarry(projectId: string, item: Item): Promise<boolean> {
  const plan = await planAll(projectId, [item]);
  if (plan.refused || plan.files.length) return false;
  // The page passes it: dropping it would change the page.
  if ((await planAll(projectId, [{ ...item, value: null }])).files.length) return true;
  // Nothing on the page: the value is the master's own literal. A file between
  // them, or a spread, may still pass another value the planner does not see.
  const [hop, outer] = item.target.hops;
  if (outer || !hop?.usage.line) return false;
  const page = await readProjectedSourceState(projectId, hop.usage.file);
  return page !== null && !readTagProps(page, hop.usage).spread;
}

async function writeEditorOverrides(doc: Y.Doc, projectId: string, scannedKeys: ReadonlySet<string>, fromFiles: ReadonlySet<string>): Promise<void> {
  const fresh: { key: string; kind: OverrideKind; value: string }[] = [];
  const done = migratedRecord(projectId);
  const elements = new Map((latestScan() as readonly Partial<ScannedElement>[]).map(e => [e.key, e]));
  /** The key names a place. A change remembers what its layer's component said there: when the layer that reads its value at
   *  that place now says something else, it is another one, or its component has moved on. Neither is written. */
  const isOf = (key: string, kind: 'class' | 'text', value: string): boolean => {
    const el = elements.get(key), base = kind === 'class' ? sourceBaseValue(doc, 'sourceClasses', 'baseClasses', key) : sourceBaseValue(doc, 'sourceText', 'baseText', key);
    const says = kind === 'class' ? el?.masterClasses ?? el?.classes : el?.masterText ?? el?.textContent;
    const start = (text: string) => text.trim().slice(0, 200); // as much as a scan reports
    const same = (a: string) => kind === 'class' ? sameTokenSet(a.split(/\s+/).filter(Boolean), says!) : start(a) === start(says!);
    return base === undefined || says === undefined || same(base) || same(value);
  };
  const consider = (key: string, kind: 'class' | 'text', value: string) => {
    if (!scannedKeys.has(key) || written.get(writtenKey(projectId, kind, key)) === value || done.get(`${kind}|${key}`) === value) return;
    if (fromFiles.has(`${kind}|${key}`)) { written.set(writtenKey(projectId, kind, key), value); done.set(`${kind}|${key}`, value); return; }
    if (isOf(key, kind, value)) { fresh.push({ key, kind, value }); return; }
    const id = `${writtenKey(projectId, kind, key)}|${value}`;
    if (!skipped.has(id)) console.warn(`[overrides] ${key}: a stored change was made on another layer or before its component changed, and is not written`, value);
    skipped.add(id);
  };
  forEachEditedSourceClassEntry(doc, ({ key, classes }) => consider(key, 'class', classes));
  forEachSourceTextEntry(doc, ({ key, textContent }) => consider(key, 'text', textContent));
  if (fromFiles.size) saveMigratedRecord(projectId, done);
  if (!fresh.length) return;
  const origin = captureLocalWriteOrigin();
  for (const i of fresh) done.set(`${i.kind}|${i.key}`, i.value);
  saveMigratedRecord(projectId, done);
  const planned = fresh.flatMap(i => {
    written.set(writtenKey(projectId, i.kind, i.key), i.value); // once per value, whatever the outcome
    const target = captureForKey(i.key, i.kind, origin);
    return target ? [{ ...i, target }] : [];
  });
  if (!planned.length) return;
  const current = (key: string, kind: OverrideKind) => kind === 'class' ? editedSourceClassValue(doc, key)
    : (doc.getMap('sourceText').get(key) as Y.Map<unknown> | undefined)?.get('textContent');
  const live = () => planned.filter(i => current(i.key, i.kind) === i.value);
  const { inspectAcceptedProject } = await import('./acceptance');
  // Dry run first: a page that already carries the value must not cost a journal entry.
  const needed = await inspectAcceptedProject(projectId, revision => withProjectedSource(projectId, revision, () => planAll(projectId, live())));
  if (needed.files.length) await acceptPlanned(projectId, async () => {
    const items = live();
    for (const i of items) if ((await planAll(projectId, [i])).files.length) moved.set(writtenKey(projectId, i.kind, i.key), ++moves);
    return (await planAll(projectId, items)).files;
  });
}

/**
 * At the edit: remember on the entry what the MASTER renders (the observed
 * file value before the page passed anything). A page that passes the prop
 * renders the override, so for a fallback the tagger cannot report (a
 * class:list, an expression) this is the only record of the master — reopen
 * would otherwise take the override for the file and retire it.
 */
export function stampMasterFileValue(staged: Y.Doc, key: string): void {
  noteFromFiles(staged, 'sourceClasses', key); // called only once preparePropOverrides accepted this value
  const entry = staged.getMap<Y.Map<unknown>>('sourceClasses').get(key);
  if (!entry || entry.has(FILE_FIELD.sourceClasses)) return;
  const master = getObservedFileValue('classes', key) ?? sourceClassBaseValue(staged, key);
  if (master !== undefined) entry.set(FILE_FIELD.sourceClasses, master);
}
