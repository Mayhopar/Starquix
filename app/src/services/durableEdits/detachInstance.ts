/**
 * Detach: one instance on a page stops following its component and becomes plain
 * layers. Where not everything in the component is understood (`inlineInstance`)
 * there is no Detach: the menus do not offer it, and the shortcut does nothing.
 * The plan is pure: it works on text with `\n` line ends and puts each file's own
 * ones back. `detachInstances` accepts the plans of one gesture as one step.
 */
import toast from 'react-hot-toast';
import type * as Y from 'yjs';
import type { WrapNode } from '@/components/Editor/localStructuralOps';
import type { SourceLocation } from '@/bridge/types';
import { maskSourceText } from '@/core/manifest/sourceText';
import { awaitClassEditsInFlight } from '@/services/inFlightClassEdits';
import { getActiveSaveProjectId } from '@/services/pendingProjectMutations';
import type { MutationSnapshot } from '@/store/documentMutation';
import { clearLocalOverrides, localOverridesForPlacement, type LocalMasterOverride } from '@/store/localMasterOverrides';
import { applySplices, isRawText, scanFile, scanTemplate, skipString, spanOf, splitFrontmatter, type Span, type Splice, type Tag } from '@/store/seo/astroScan';
import { clearLinkMarkupOverride, forEachSourceLinkAttrsEntry } from '@/store/sourceOverrideEntries';
import { acquireStructuralWrite, releaseStructuralWrite } from '@/store/structuralWriteGuard';
import { parseKey } from '@/store/types';
import { isBlogCard, PAGINATION_CHROME } from '@/utils/blogBinding';
import { isComponentPageFile } from '@/utils/componentPages';
import { fileBase } from '@/utils/libraryThemes';
import { findLocalProjectEntry } from '@/utils/localMode';
import { captureLocalSourceScanOwnership, markLocalScanStaleAfterWrite, rendersSupersededSource, subscribeLocalScan } from '@/utils/localPageSync';
import { getSelectionEpoch, setLocalPendingSelection } from '@/utils/localPendingSelection';
import { resolveLocalUsageTarget } from '@/utils/localUsageTarget';
import { captureLocalElementOrigin } from '@/utils/localWriteScope';
import { settleOverrides } from '@/utils/propOverrides';
import { escapeRegex } from '@/utils/regex';
import { recoverStaleCanvas, sourceActionFailure } from '@/utils/sourceActionFeedback';
import { SQ_SYSTEM_DIR } from '@/utils/systemComponents';
import { getElementSource } from '@/vite-plugin/ast-updater';
import { createSourceIdentityMap, projectCoordinate, type PreservedSourceSpan } from '@/vite-plugin/source-transform-identity';
import { addToHead, cutLine, mainLines, mainUsagesOf, rewrite } from './componentPage';
import { locationAt, offsetOf, readOffset, withOffset } from './componentPageLayout';
import { mayReferenceComponent, projectedComponentImporters } from './componentProperties';
import { readSetVariants } from './componentSetProperties';
import { endingsOf, isMainAt, lf, readInGesture } from './deleteComponents';
import { withoutDeletedMark } from './deletedMark';
import { acceptFileChanges, finishAcceptedFiles } from './fileAcceptance';
import { inlineInstance, named, rootStarts, showsWhiteSpace } from './inlineInstance';
import { readProjectedSourceState } from './projectedSource';
import { withCurrentOwners } from './sourceClassIdentity';
import { prepareSourceGesture } from './sourceGesture';
import { importedNames, importTarget, mentions, type ImportedName } from './templateScope';
import type { DurableFileChange } from './types';

export interface DetachPlanInput {
  pageFile: string; pageSource: string; line: number; column: number;
  componentPath: string; componentSource: string;
  /** The components it imports, by file. Not used for a main. */
  inner?: ReadonlyMap<string, string>;
  /** The tag is the main. Its `@sq-main` line goes, and the
   *  component's file too when nothing else uses it, as detach does today. */
  main?: { usedElsewhere: boolean };
}
export interface DetachPlan {
  files: DurableFileChange[];
  /** Where the result stands on the changed page, one per root layer. */
  at: SourceLocation[];
}

/** null: it cannot be plain, or no tag of the component stands there (any more). */
export function planDetachInstance(input: DetachPlanInput): DetachPlan | null {
  const page = lf(input.pageSource);
  const tag = tagAt(page, input);
  return tag && namesComponent(page, tag.name, input) ? plainLayers(input, page, tag) : null;
}

function tagAt(page: string, { line, column }: DetachPlanInput): Tag | null {
  let start = offsetOf(page, { line, column });
  try { start = getElementSource(page, { file: '', line, column }).startOffset; } catch { /* a tag without an end */ }
  const { tags, complete } = scanFile(page);
  return (complete && tags.find(t => t.start === start)) || null;
}

/** Another component may stand there by now. An import only the project's settings resolve counts as this one. */
function namesComponent(page: string, name: string, { pageFile, componentPath }: DetachPlanInput): boolean {
  if (!/^[A-Z]|\./.test(name)) return false;
  const own = importedNames(page).find(i => i.name === name.split('.')[0]);
  if (!own || !own.spec.endsWith('.astro')) return true;
  return fileBase(own.spec) === fileBase(componentPath) && (!/^\.\.?\//.test(own.spec) || importTarget(pageFile, own.spec) === componentPath);
}

// ── Plain layers ────────────────────────────────────────────────────────────

function plainLayers(input: DetachPlanInput, page: string, tag: Tag): DetachPlan | null {
  const { pageFile, componentPath, main } = input;
  // The blog panel knows a list by its card.
  if (isBlogCard(page, tag.start)) return null;
  const component = withoutDeletedMark(lf(input.componentSource));
  if (main && readSetVariants(component).length) return null;

  const fill = (pageSource: string) => inlineInstance({ componentPath, componentSource: component, pageFile, pageSource, inner: main ? undefined : input.inner,
    tag: scanFile(pageSource).tags.find(t => t.start === tag.start)! });
  const section = main ? sectionOf(page, tag) : { span: spanOf(tag) };
  if (!section) return null;
  const source = section.place === undefined ? page : withClass(page, tag, section.place);
  const inlined = fill(source);
  if (!inlined) return null;

  // On a component page the place needs one layer that takes it. A main without a place needs none.
  const cls = tag.attrs.find(a => a.name === 'class');
  const isPlaced = !!section.place || (!!cls && (cls.kind !== 'quoted' || !!cls.value.trim()));
  if ((main ? isPlaced : isComponentPageFile(pageFile)) && !takesClass(fill(withClass(page, tag, PROBE))?.markup)) return null;
  if (isComponentPageFile(pageFile) && takesMainFrom(page, tag, inlined.markup)) return null;

  const target: Splice = { ...section.span, text: shifted(inlined.markup, indentAt(page, section.span.start), input) };
  const old = unusedImport(page, tag.name, [target]);
  const after = rewrite(page, [...importsInPlace(page, tag.name, inlined.imports, old.length > 0), ...(main ? mainLines(page, [tag.name]) : []), ...old, target], target);
  if (!scanFile(after.text).complete) return null;

  const spans = [...after.spans.filter(s => s.beforeStart !== target.start), { beforeStart: tag.start, afterStart: after.usageAt, length: 1 }];
  let change: DurableFileChange;
  // A page whose layers are read differently afterwards is not understood either.
  try { change = pageChange(input, after.text, spans); } catch { return null; }
  const isGone = main && !main.usedElsewhere && old.length > 0 && importTarget(pageFile, importOfTag(page, tag.name)!.spec) === componentPath && !mayReferenceComponent(after.text, componentPath);
  return {
    files: [change, ...(isGone ? [{ file: componentPath, beforeSource: input.componentSource, afterSource: null }] : [])],
    at: rootStarts(target.text).map(start => ({ ...locationAt(after.text, after.usageAt + start), file: pageFile })),
  };
}

/**
 * A main alone in its section (`data-sq-set`): the section goes with it, and the
 * layer stands where the section's place plus its own put it. One in code or in a
 * slot stays: several layers could not stand for it. null: a place from code.
 */
function sectionOf(page: string, tag: Tag): { span: Span; place?: string } | null {
  const own = spanOf(tag);
  const frame = scanFile(page).tags[tag.parent];
  if (!frame?.close || !frame.attrs.some(a => a.name === 'data-sq-set' && a.kind === 'quoted' && a.value === tag.name)
    || frame.expr || frame.attrs.some(a => a.name === 'slot') || page.slice(frame.openEnd, frame.close.start).trim() !== page.slice(own.start, own.end)) return { span: own };
  const [around, inner] = [frame, tag].map(t => t.attrs.find(a => /^class(?:Name|:list)?$/.test(a.name)));
  if (around && around.kind !== 'quoted') return null;
  const f = readOffset(around?.value ?? '');
  if (f.x === null && f.y === null) return { span: spanOf(frame) };
  if (inner && inner.kind !== 'quoted') return null;
  const u = readOffset(inner?.value ?? '');
  return { span: spanOf(frame), place: withOffset(inner?.value ?? '', (f.x ?? 0) + (u.x ?? 0), (f.y ?? 0) + (u.y ?? 0)) };
}

/** The page with this tag passing `classes`. */
function withClass(page: string, tag: Tag, classes: string): string {
  const quote = classes.includes('"') ? "'" : '"', text = `class=${quote}${classes}${quote}`;
  const cls = tag.attrs.find(a => a.name === 'class'), at = tag.start + 1 + tag.name.length;
  return applySplices(page, [cls ? { start: cls.start, end: cls.end, text } : { start: at, end: at, text: ` ${text}` }]);
}

const PROBE = 'sq-takes-class';
/** Does the class the tag was given stand on the only outermost layer? */
function takesClass(markup: string | undefined): boolean {
  const [root, ...others] = markup === undefined ? [] : rootStarts(markup);
  return root !== undefined && !others.length
    && scanTemplate(markup!.slice(root)).tags[0].attrs.some(a => /^class(?::list)?$/.test(a.name) && a.value.includes(PROBE));
}

/** The first tag of a name is its main. Would one inside the new layers stand before that? */
function takesMainFrom(page: string, tag: Tag, markup: string): boolean {
  const names = new Set(scanTemplate(named(markup)).tags.map(t => t.name));
  const own = locationAt(page, tag.start);
  return [...mainUsagesOf(page, names).values()].some(at => at.line > own.line || (at.line === own.line && at.column > own.column));
}

const indentAt = (page: string, at: number) => /^[ \t]*/.exec(page.slice(page.lastIndexOf('\n', at - 1) + 1))![0];

/** The lines after the first, as deep as the tag stood. Left alone where the spaces before a line show. */
function shifted(markup: string, indent: string, { pageSource, componentSource }: DetachPlanInput): string {
  const own = /^[ \t]*/.exec(markup.slice(markup.lastIndexOf('\n') + 1))![0];
  if (own === indent || !markup.includes('\n') || /<(?:pre|textarea|listing)\b|\bis:raw\b/i.test(markup)
    || showsWhiteSpace(pageSource + componentSource) || hasLongText(markup)) return markup;
  return markup.replace(/\n([ \t]*)(?=[^ \t\n])/g, (line, spaces: string) => spaces.startsWith(own) ? `\n${indent}${spaces.slice(own.length)}` : line);
}

/** Does code in it hold a text of several lines? */
function hasLongText(markup: string): boolean {
  const text = named(markup);
  const { tags, code } = scanTemplate(text);
  return [...code.map(c => text.slice(c.start, c.end)), ...tags.flatMap(t => t.attrs.flatMap(a => a.kind === 'expression' ? [a.value] : a.kind === 'template' ? [`\`${a.value}\``] : []))].some(piece => {
    for (let i = 0; i < piece.length; i++) {
      if (!/["'`]/.test(piece[i])) continue;
      const end = skipString(piece, i);
      if (piece.slice(i, end).includes('\n')) return true;
      i = end - 1;
    }
    return false;
  });
}

// ── The page ────────────────────────────────────────────────────────────────

function pageChange({ pageFile, pageSource }: DetachPlanInput, text: string, spans: PreservedSourceSpan[]): DurableFileChange {
  const afterSource = endingsOf(pageSource, text);
  return { file: pageFile, beforeSource: pageSource, afterSource, identityMaps: [createSourceIdentityMap(pageSource, afterSource, spans)] };
}

const importOfTag = (page: string, tagName: string) => importedNames(page).find(i => i.name === tagName.split('.')[0]);

/** Where the component's own import stands: Astro loads styles in the order of the imports, and the last of two equal rules wins. */
function insertImports(page: string, tagName: string, lines: string): Splice[] {
  const at = importOfTag(page, tagName)?.statement.start;
  return at === undefined ? addToHead(page, '', lines) : [{ start: at, end: at, text: lines }];
}

/**
 * What the plain layers use, imported where the component was. `goes`: the component's
 * own import does, which loaded these first. Those the page has further down then move up.
 */
function importsInPlace(page: string, tagName: string, imports: ImportedName[], goes: boolean): Splice[] {
  const onPage = importedNames(page);
  const own = importOfTag(page, tagName)?.statement;
  const later = goes && own ? onPage.filter(i => i.statement.start > own.start && imports.some(({ name }) => name === i.name)).map(i => i.statement) : [];
  const last = Math.max(0, ...later.map(s => s.start));
  const moves = !!own && /\bimport\b/.test(maskSourceText(page.slice(own.end, last), true));
  const lines = new Set<string>(), cuts = new Map<number, Splice>();
  for (const { name, clause, spec } of imports) {
    const there = onPage.find(i => i.name === name)?.statement;
    if (!there) lines.add(`import ${clause} from '${spec}';\n`);
    else if (moves && there.start > own.start) {
      lines.add(`${page.slice(there.start, there.end)}\n`);
      cuts.set(there.start, cutLine(page, there));
    }
  }
  return [...insertImports(page, tagName, [...lines].join('')), ...cuts.values()];
}

/** The import of the tag's name, when nothing on the page needs it after `edits` to the template. */
function unusedImport(page: string, tagName: string, edits: Splice[]): Splice[] {
  const name = tagName.split('.')[0];
  const fm = splitFrontmatter(page);
  const own = importOfTag(page, tagName);
  if (!fm || !own?.only) return [];
  const head = applySplices(page, [{ ...own.statement, text: '' }, { start: fm.templateStart, end: page.length, text: '' }]);
  const template = applySplices(page, [{ start: 0, end: fm.templateStart, text: '' }, ...edits]);
  return isUsed(head, template, name) ? [] : [cutLine(page, own.statement)];
}

/** Rather once too often: a page that needs an import it lost shows nothing. */
function isUsed(head: string, template: string, name: string): boolean {
  const code = maskSourceText(head, true);
  if (mentions(code, name) || /\\u/.test(code + template)) return true;
  if (!mentions(template, name)) return false;
  const text = named(template);
  const scan = scanTemplate(text);
  if (!scan.complete) return true;
  // A tag in a comment or in raw text is no tag. Any other counts, also one the scan took for something else.
  const raw = scan.tags.filter(t => t.close && (isRawText(t) || /^(?:title|textarea)$/.test(t.name)));
  const written = applySplices(text, raw.map(t => ({ start: t.openEnd, end: t.close!.start, text: '' }))).replace(/<!--[\s\S]*?-->/g, '');
  return new RegExp(`<${escapeRegex(name)}(?![\\w$])`).test(written)
    || scan.code.some(c => mentions(text.slice(c.start, c.end), name))
    || scan.tags.some(t => t.attrs.some(a => a.kind !== 'quoted' && a.kind !== 'empty' && mentions(a.value, name)));
}

// ── The gesture ─────────────────────────────────────────────────────────────

/** An instance's tag in the open file, and the component it draws. The blog list and built-in parts are none (Owner). */
function instanceAt(key: string, scannedByKey: ReadonlyMap<string, WrapNode>, pageFile: string | null): { usage: SourceLocation; component: string } | null {
  const usage = resolveLocalUsageTarget(key, scannedByKey, pageFile);
  const component = scannedByKey.get(key)?.sourceLocation?.file;
  if (!usage || !component || !/^src\/.*\.astro$/.test(component) || /^src\/layouts\//.test(component) || component.startsWith(SQ_SYSTEM_DIR)
    || ['BlogSlot', ...Object.values(PAGINATION_CHROME)].includes(fileBase(component))) return null;
  return { usage, component };
}

/** Would the gesture look at this layer: a component's tag in the open file, its main included? */
export const isInstance = (key: string, scannedByKey: ReadonlyMap<string, WrapNode>, pageFile: string | null): boolean => !!instanceAt(key, scannedByKey, pageFile);

/** The cheap first question of the menus, `canBecomePlain` is the second: only where the instance's own tag stands in the open file, and not on a variant in its set. */
export function canDetachInstance(key: string | null, scannedByKey: ReadonlyMap<string, WrapNode>, pageFile: string | null): boolean {
  if (!key || !instanceAt(key, scannedByKey, pageFile)) return false;
  for (let up = scannedByKey.get(key)?.parentKey; up; up = scannedByKey.get(up)?.parentKey) if (scannedByKey.get(up)?.setName) return false;
  return true;
}

/** What a stored change of the instance is filed under: a component's file and the placement that drew it. */
interface Placement { file: string; placement: string | undefined }

/** The instance and the components in it. What its slot holds belongs to the page and stays. */
function placementsIn(key: string, scannedByKey: ReadonlyMap<string, WrapNode>, pageFile: string): Placement[] {
  const memo = new Map<string, boolean>();
  const root = placementOf(key);
  const belongs = (at: string | null | undefined): boolean => {
    if (!at || !scannedByKey.has(at)) return false;
    const known = memo.get(at);
    if (known !== undefined) return known;
    memo.set(at, false);
    const own = placementOf(at), node = scannedByKey.get(at)!;
    const usage = node.usageLocation?.file;
    let is = false;
    if (own?.placement && own.file === root?.file && own.placement === root.placement) is = true;
    else if (own?.placement && usage && usage !== pageFile) {
      // The nearest layer of the file that holds its tag; a component that is another one's outermost layer has none.
      let up = node.parentKey;
      while (up && placementOf(up)?.file !== usage) up = scannedByKey.get(up)?.parentKey;
      is = belongs(up ?? node.parentKey);
    }
    memo.set(at, is);
    return is;
  };
  const out = new Map<string, Placement>();
  for (const at of [key, ...scannedByKey.keys()]) {
    if (!belongs(at)) continue;
    const own = placementOf(at)!;
    out.set(`${own.file}~${own.placement}`, own);
  }
  return [...out.values()];
}

function placementOf(key: string): Placement | null {
  const parsed = parseKey(key);
  return parsed?.type === 'source' ? { file: parsed.file, placement: parsed.placement } : null;
}

/** Nothing here can be detached (any more): no change, and nothing to say. */
class NothingToDetach extends Error {}

interface Detached { at: SourceLocation[]; main: boolean; placements: Placement[] }

/** Detach the selected instances as one accepted step. Resolves to whether anything was detached. */
export async function detachInstances({ doc, keys, scannedByKey, snapshot, deselect }: {
  doc: Y.Doc; keys: string[]; scannedByKey: ReadonlyMap<string, WrapNode>; snapshot?: MutationSnapshot; deselect: () => void;
}): Promise<boolean> {
  const origin = captureLocalElementOrigin();
  const selectionEpoch = getSelectionEpoch();
  const { pageFile } = origin;
  const targets = new Map<string, { usage: SourceLocation; component: string; placements: Placement[] }>();
  for (const key of keys) {
    const instance = instanceAt(key, scannedByKey, pageFile);
    const tag = instance && `${instance.usage.line}:${instance.usage.column}`;
    if (tag && !targets.has(tag)) targets.set(tag, { ...instance, placements: placementsIn(key, scannedByKey, pageFile!) });
  }
  if (!pageFile || !targets.size) return false;

  await acquireStructuralWrite();
  let dropped: LocalMasterOverride[] = [];
  try {
    const projectId = getActiveSaveProjectId();
    await awaitClassEditsInFlight(projectId);
    let detached: Detached[] = [];
    /** Read from the document as it is accepted: a change made a moment ago is among them. */
    const stored = (staged: Y.Doc) => detached.flatMap(d => d.placements).flatMap(p => localOverridesForPlacement(staged, p.file, p.placement));
    let accepted;
    try {
      const projectPath = projectId && findLocalProjectEntry(projectId)?.path;
      if (!projectPath) throw new Error('Project storage is not ready');
      const gesture = prepareSourceGesture(projectId, [], origin);
      accepted = await acceptFileChanges(`wc://${projectId}`, async () => {
        detached = await planGesture(gesture, projectId, projectPath, pageFile, [...targets.values()]);
        if (!detached.length) throw new NothingToDetach();
        return [...gesture.files.values()];
      }, doc, staged => {
        dropped = stored(staged);
        settleOverrides(dropped);
        clearLocalOverrides(staged, dropped);
        const links: string[] = [];
        forEachSourceLinkAttrsEntry(staged, ({ key, file }) => {
          if (detached.some(d => d.placements.some(p => p.file === file && p.placement === placementOf(key)?.placement))) links.push(key);
        });
        for (const key of links) clearLinkMarkupOverride(staged, key);
      }, withCurrentOwners(snapshot, staged => stored(staged).flatMap(({ kind, key }) => {
        const sourceLocation = kind === 'classes' && scannedByKey.get(key)?.sourceLocation;
        return sourceLocation ? [{ key, sourceLocation }] : [];
      })), { shifts: 'gesture' });
    } catch (error) {
      settleOverrides(dropped, false);
      if (error instanceof NothingToDetach || recoverStaleCanvas(error)) return false;
      // The cause talks about files: for the log, never for the toast.
      console.error('Detaching the instance failed:', error);
      toast.error(sourceActionFailure('detach-instance'));
      return false;
    }
    markLocalScanStaleAfterWrite();
    settleUntilShown(projectId!, pageFile, dropped);
    if (getSelectionEpoch() === selectionEpoch) {
      deselect();
      const at = detached.flatMap(d => d.at).map(loc => ({ ...loc, sourceRevision: accepted.revision }));
      if (at.length) setLocalPendingSelection(pageFile, at[0].line, getSelectionEpoch(), at);
    }
    if (detached.some(d => d.main)) toast.success('Component detached');
    void finishAcceptedFiles(accepted);
    return true;
  } finally {
    releaseStructuralWrite();
  }
}

/** The next instance may get a key the detached one had: its changes count again once the canvas shows the new page. */
function settleUntilShown(projectId: string, pageFile: string, dropped: LocalMasterOverride[]): void {
  if (!dropped.length) return;
  const stop = subscribeLocalScan(() => {
    const { sourceVersion } = captureLocalSourceScanOwnership(projectId, pageFile);
    if (!sourceVersion || rendersSupersededSource(projectId, { file: pageFile, line: 1, column: 1, sourceVersion })) return;
    settleOverrides(dropped, false);
    stop();
  });
}

/** What the planner is asked with, for the gesture and the menus alike. null: the page or the component is gone. */
async function planInput(read: (file: string) => Promise<string | null>, { file: pageFile, line, column }: SourceLocation, componentPath: string,
  usedElsewhere: () => Promise<boolean>): Promise<DetachPlanInput | null> {
  const [pageSource, componentSource] = await Promise.all([read(pageFile), read(componentPath)]);
  if (pageSource === null || componentSource === null) return null;
  const main = isMainAt(pageSource, { file: pageFile, line, column }, componentPath) ? { usedElsewhere: await usedElsewhere() } : undefined;
  const paths = [...new Set(importedNames(lf(componentSource)).map(({ spec }) => importTarget(componentPath, spec)))].filter(path => /^src\/.*\.astro$/.test(path));
  const sources = await Promise.all(paths.map(path => read(path).catch(() => null)));
  const inner = new Map(paths.flatMap((path, i) => sources[i] === null ? [] : [[path, lf(sources[i])] as const]));
  return { pageFile, pageSource, line, column, componentPath, componentSource, inner, main };
}

/** Would the gesture detach this main or instance? */
export async function canBecomePlain(projectId: string, key: string, scannedByKey: ReadonlyMap<string, WrapNode>, pageFile: string): Promise<boolean> {
  const instance = instanceAt(key, scannedByKey, pageFile);
  // Whether another page uses a main decides about its file only, not about the layers.
  const input = instance && await planInput(file => readProjectedSourceState(projectId, file), instance.usage, instance.component, async () => false);
  return !!input && !!planDetachInstance(input);
}

/** Every plan of the gesture, each on the page the ones before it left. In the order of `targets`. */
async function planGesture(gesture: ReturnType<typeof prepareSourceGesture>, projectId: string, projectPath: string, pageFile: string,
  targets: Array<{ usage: SourceLocation; component: string; placements: Placement[] }>): Promise<Detached[]> {
  const read = readInGesture(gesture, projectId);
  const order: Array<{ index: number; loc: SourceLocation }> = [];
  for (const [index, { usage }] of targets.entries()) order.push({ index, loc: await gesture.resolve(usage) });
  // From the end of the page, so that an instance in another one's slot comes first.
  order.sort((a, b) => b.loc.line - a.loc.line || b.loc.column - a.loc.column);

  const done: Detached[] = [];
  for (const { index } of order) {
    const { usage, component, placements } = targets[index];
    const input = await planInput(read, await gesture.resolve(usage), component, async () =>
      (await projectedComponentImporters({ projectId, projectPath, componentPath: component })).some(file => file !== pageFile));
    // No input: gone with a main detached a moment ago, the canvas has not caught up.
    const plan = input && planDetachInstance(input);
    if (!plan) continue;
    for (const change of plan.files) {
      if (change.file !== pageFile) { gesture.files.set(change.file, change); continue; }
      gesture.rewrite(pageFile, change.afterSource!, change.identityMaps);
      for (const earlier of done) if (earlier) earlier.at = earlier.at.flatMap(loc => projectCoordinate(loc, change.identityMaps!) ?? []);
    }
    done[index] = { at: plan.at, main: !!input.main, placements };
  }
  const version = gesture.files.get(pageFile)?.identityMaps?.slice(-1)[0]?.afterVersion;
  return done.filter(Boolean).map(d => ({ ...d, at: d.at.map(loc => ({ ...loc, sourceVersion: version })) }));
}
