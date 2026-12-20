import type * as Y from 'yjs';
import type { SourceLocation } from '@/store/types';
import { isCrossFileAtOrigin, allowsCrossFileOverrideWrite, captureLocalWriteOrigin, localFileLabel, type LocalWriteOrigin } from '@/utils/localWriteScope';
import { overrideChain, sharedChain, planOverride, setTagProp, identityMapOf, settleOverrides, latestScan, type OverrideHop, type OverrideKind, type PropFileChange } from '@/utils/propOverrides';
import { parseSourceLocationFromKey } from '@/utils/sourceLocationKey';
import { forEachEditedSourceClassEntry, editedSourceClassValue, sourceClassBaseValue, FILE_FIELD } from '@/store/sourceOverrideEntries';
import { forEachSourceTextEntry } from '@/store/sourceTextEntries';
import { getObservedFileValue } from '@/services/classWriteBaseline';
import { getActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { readProjectedSourceState, withProjectedSource } from './projectedSource';
import { SourcePreparationRefused } from './commandReceipts';
import type { MaterializationCommand } from './types';
import { applySourceClassTarget } from './sourceClassIdentity';
import type { MutationSnapshot } from '@/store/documentMutation';
import type { LocalMasterOverride } from '@/store/localMasterOverrides';
import { classReadsProp, readTagProps } from '@/core/manifest/instanceProps';
import { readOpeningTag } from '@/vite-plugin/ast-updater';
import { projectCoordinate } from '@/vite-plugin/source-transform-identity';

/** `refused`: no file can carry the edit — the reason preparePropOverrides refuses it with. */
export interface PropOverrideTarget { hops: OverrideHop[]; element: SourceLocation; tagName: string; kind: OverrideKind; refused?: string }
type Item = { target: PropOverrideTarget; value: string | null; key?: string };

/**
 * How files carry an element edit made on a PAGE surface (the write-scope law
 * keeps the component file itself untouched) — captured at the gesture from the
 * scan the user is looking at. Null = written directly (same file, a master
 * surface, not local, or not scanned yet); a target = the page passes a prop.
 * `refused` = nothing can: no source position, a chain the scan cannot prove,
 * or one usage tag rendering several copies. A files-truth canvas loses an
 * editor-only edit on reload, so the edit is refused, not kept on screen.
 */
export function capturePropOverride(key: string, sourceLocation: SourceLocation | undefined, origin: LocalWriteOrigin,
  kind: OverrideKind = 'class'): PropOverrideTarget | null {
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
  if (!hops || sharedChain(scan, key, origin.pageFile, hops)) return refuse(`it comes from ${localFileLabel(sourceLocation.file)} — edit it there`);
  return { hops, element: el.sourceLocation ?? sourceLocation, tagName: el.tagName, kind };
}

/** Push / Reset / migration: a refused capture is skipped, as before. */
const captureForKey = (key: string, kind: OverrideKind, origin: LocalWriteOrigin) => {
  const target = capturePropOverride(key, parseSourceLocationFromKey(key) ?? undefined, origin, kind);
  return target?.refused ? null : target;
};

/**
 * Plan several overrides as ONE set of file changes — two edits on one page
 * file must chain, not race from the same `beforeSource`. `refused` = the first
 * edit no prop can carry: a refused capture, or a shape a prop cannot express
 * (text with expressions, a dynamic img src, a moved tag).
 */
async function planAll(projectId: string, items: readonly Item[]): Promise<{ files: PropFileChange[]; refused?: string }> {
  const files = new Map<string, PropFileChange>();
  const fetched = new Map<string, Promise<string | null>>();
  const fetch = (file: string) => fetched.get(file) ?? fetched.set(file, readProjectedSourceState(projectId, file)).get(file)!;
  const read = async (file: string) => files.get(file)?.afterSource ?? fetch(file);
  const base = async (file: string) => files.get(file)?.beforeSource ?? fetch(file);
  let refused: string | undefined;
  for (const { target, value } of items) {
    if (target.refused) { refused ??= target.refused; continue; }
    let changes: PropFileChange[];
    try {
      // Dropping multiline attributes can move later tags, but never moves the
      // start of the tag being edited. Rebase by identity, not total line delta.
      const at = (loc: SourceLocation) => {
        if (!loc.line) return loc;
        const projected = projectCoordinate(loc, files.get(loc.file)?.identityMaps ?? []);
        if (!projected) throw new Error('Override tag moved while preparing the setting');
        return projected;
      };
      changes = value === null
        ? await planOverride(read, target.hops.map(hop => ({ ...hop, usage: at(hop.usage) })), at(target.element), target.tagName, target.kind, value)
        : await planOverride(read, target.hops, target.element, target.tagName, target.kind, value, base);
    }
    catch (error) { refused ??= error instanceof Error ? error.message : String(error); continue; }
    for (const change of changes) {
      const prior = files.get(change.file);
      files.set(change.file, { ...change, beforeSource: prior?.beforeSource ?? change.beforeSource,
        identityMaps: [...prior?.identityMaps ?? [], ...change.identityMaps ?? []] });
    }
  }
  return { files: [...files.values()].filter(f => f.afterSource !== f.beforeSource), refused };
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
const writtenKey = (projectId: string, kind: OverrideKind, key: string) => `${projectId}|${kind}|${key}`;
const noteWritten = (projectId: string, items: readonly Item[]) => {
  for (const i of items) if (i.key) written.set(writtenKey(projectId, i.target.kind, i.key), i.value);
};

/** The file batch writing overrides as props (value null = drop the page prop).
 *  THE gate of every class/text edit acceptance (both callers run it in
 *  `prepare`): an edit no file can carry throws, so the caller's revert + toast
 *  runs instead of the canvas keeping an edit the next reload drops. */
export async function preparePropOverrides(projectId: string, revision: number, items: readonly Item[]): Promise<MaterializationCommand | null> {
  if (!items.length) return null;
  const { files, refused } = await withProjectedSource(projectId, revision, () => planAll(projectId, items));
  if (refused) throw new SourcePreparationRefused(refused);
  noteWritten(projectId, items);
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

/**
 * Push and Reset end an override: the page stops passing the prop (the
 * plumbing stays — it is inert without a value). One journaled write; the
 * changed files are returned so the caller's undo step carries them.
 */
export async function dropPropOverrides(entries: readonly { key: string; kind: 'classes' | 'text' | 'image' }[]): Promise<PropFileChange[]> {
  const projectId = getActiveSaveProjectId();
  const origin = captureLocalWriteOrigin();
  const kinds = { classes: ['class'], text: ['text'], image: ['src', 'alt'] } as const;
  const items: Item[] = entries.flatMap(({ key, kind }) => kinds[kind].flatMap(k => {
    const target = captureForKey(key, k, origin);
    return target ? [{ target, value: null, key }] : [];
  }));
  if (!projectId || !items.length) return [];
  const changed = await acceptPlanned(projectId, async () => (await planAll(projectId, items)).files);
  noteWritten(projectId, items);
  return changed;
}

/**
 * One pick in a placed component's settings: the page tag passes `prop`, and
 * hand-edited classes that setting decides are dropped — they hold the full
 * class list, so they would hide the pick. One accepted write, one ⌘Z.
 * Text, image and unrelated class edits stay. `also`: more props the same pick
 * moves (a set copy switching to the nearest variant), in the same write.
 */
export async function acceptComponentProp(doc: Y.Doc, edit: { component: string; usage: SourceLocation; prop: string;
  value: string | number | boolean | null; also?: Readonly<Record<string, string | number | boolean | null>>;
  overrides: readonly LocalMasterOverride[]; expectedSources?: { component: string; page: string } }, snapshot?: MutationSnapshot): Promise<void> {
  const projectId = getActiveSaveProjectId();
  if (!projectId) throw new Error('Project storage is not ready');
  const { component, usage, prop, value } = edit;
  const writes = [[prop, value] as const, ...Object.entries(edit.also ?? {})];
  const origin = captureLocalWriteOrigin();
  // Keep failed captures: an affected override must be removed or the pick
  // would appear accepted while its old class prop still hides the setting.
  const classes = edit.overrides.filter(o => o.kind === 'classes').map(entry => ({
    entry, target: capturePropOverride(entry.key, entry.sourceLocation, origin, 'class'),
  }));
  const [{ acceptFileChanges, finishAcceptedFiles }, { clearLocalOverrides }] = await Promise.all([
    import('./fileAcceptance'), import('@/store/localMasterOverrides')]);
  let dropped: { entry: LocalMasterOverride; item: Item }[] = [];
  const currentOwnerSnapshot = snapshot && {
    ...snapshot,
    stage: (staged: Y.Doc) => {
      // The first hand edit may have added override plumbing to the component.
      // Its entry still owns the older source version; capturing it unchanged
      // makes undo's repaint prefer the current scan over the restored edit.
      // Normalize only the entries being removed, on the acceptance staging doc.
      for (const { entry, item } of dropped)
        applySourceClassTarget(staged, entry.key, { sourceLocation: item.target.element, reset: false });
      snapshot.stage(staged);
    },
  };
  const accepted = await acceptFileChanges(`wc://${projectId}`, async () => {
    const source = await readProjectedSourceState(projectId, component);
    const pageSource = await readProjectedSourceState(projectId, usage.file);
    if (source === null || pageSource === null) throw new SourcePreparationRefused('Source no longer exists — reload the selection');
    if (edit.expectedSources && (source !== edit.expectedSources.component || pageSource !== edit.expectedSources.page))
      throw new SourcePreparationRefused('Source changed since settings were loaded — reload the selection');
    // The shared writer searches nearby tags. Settings must require the exact tag
    // the scan selected, before removing any overrides or touching the store.
    const line = pageSource.replace(/\r\n/g, '\n').split('\n')[usage.line - 1];
    if (!line || !/^<[A-Z][\w.$]*(?=[\s/>]|$)/.test(line.slice(usage.column - 1)))
      throw new SourcePreparationRefused('Component tag is gone — reload the selection');
    const tag = readOpeningTag(pageSource, usage);
    const props = readTagProps(pageSource, usage);
    for (const [name] of writes) if (props.spread || props.code.has(name)) throw new SourcePreparationRefused(`${name} is set in code`);
    dropped = classes.filter(c => writes.some(([name]) => classReadsProp(source, c.entry.sourceLocation, name))).map(({ entry, target }) => {
      if (!target || target.refused)
        throw new SourcePreparationRefused(target?.refused ?? 'Cannot locate the affected class override — reload the selection');
      return { entry, item: { target, value: null, key: entry.key } };
    });
    const { files, refused } = await planAll(projectId, dropped.map(c => c.item));
    if (refused) throw new SourcePreparationRefused(refused);
    const prior = files.find(f => f.file === usage.file);
    const before = prior?.afterSource ?? await readProjectedSourceState(projectId, usage.file);
    if (before === null) throw new Error(`Source does not exist: ${usage.file}`);
    const at = prior ? projectCoordinate(usage, prior.identityMaps ?? []) : usage;
    if (!at || readOpeningTag(before, at).match(/^<[^\s/>]+/)?.[0] !== tag.match(/^<[^\s/>]+/)?.[0])
      throw new SourcePreparationRefused('Component tag moved while preparing the setting');
    let afterSource = before;
    for (const [name, next] of writes) afterSource = await setTagProp(afterSource, at, name, next);
    const page: PropFileChange = { file: usage.file, beforeSource: prior?.beforeSource ?? before, afterSource,
      identityMaps: [...prior?.identityMaps ?? [], ...afterSource === before ? [] : [identityMapOf(before, afterSource)]] };
    settleOverrides(dropped.map(c => c.entry));
    return [...files.filter(f => f !== prior), page].filter(f => f.afterSource !== f.beforeSource);
  }, doc, staged => clearLocalOverrides(staged, dropped.map(c => c.entry)), currentOwnerSnapshot).catch(error => {
    settleOverrides(dropped.map(c => c.entry), false);
    throw error;
  });
  noteWritten(projectId, dropped.map(c => c.item));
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

export async function migrateEditorOverrides(doc: Y.Doc, scannedKeys: ReadonlySet<string>): Promise<void> {
  const projectId = getActiveSaveProjectId();
  if (!projectId) return;
  const fresh: { key: string; kind: OverrideKind; value: string }[] = [];
  const done = migratedRecord(projectId);
  const consider = (key: string, kind: OverrideKind, value: string) => {
    if (scannedKeys.has(key) && written.get(writtenKey(projectId, kind, key)) !== value && done.get(`${kind}|${key}`) !== value) fresh.push({ key, kind, value });
  };
  forEachEditedSourceClassEntry(doc, ({ key, classes }) => consider(key, 'class', classes));
  forEachSourceTextEntry(doc, ({ key, textContent }) => consider(key, 'text', textContent));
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
  if (needed.files.length) await acceptPlanned(projectId, async () => (await planAll(projectId, live())).files);
}

/**
 * At the edit: remember on the entry what the MASTER renders (the observed
 * file value before the page passed anything). A page that passes the prop
 * renders the override, so for a fallback the tagger cannot report (a
 * class:list, an expression) this is the only record of the master — reopen
 * would otherwise take the override for the file and retire it.
 */
export function stampMasterFileValue(staged: Y.Doc, key: string): void {
  const entry = staged.getMap<Y.Map<unknown>>('sourceClasses').get(key);
  if (!entry || entry.has(FILE_FIELD.sourceClasses)) return;
  const master = getObservedFileValue('classes', key) ?? sourceClassBaseValue(staged, key);
  if (master !== undefined) entry.set(FILE_FIELD.sourceClasses, master);
}
