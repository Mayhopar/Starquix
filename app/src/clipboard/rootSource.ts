/**
 * The page source behind a copied layer that is, or holds, a component.
 *
 * Rendered HTML has no components left in it: a pasted copy of `<Card />` was
 * plain markup that no longer followed Card. Figma makes an instance. So a copy
 * keeps the layer's own tag from the file, with the imports it needs.
 *
 * It never travels through the clipboard: anyone can write there, and this text
 * lands in an .astro file, which runs as code. It stays in memory beside the
 * last copy (clipboardActions.ts) and is used only while the clipboard still
 * holds exactly that copy.
 */
import type { ScannedElement } from '@/context/SelectionContext';
import { inspectAcceptedProject } from '@/services/durableEdits/acceptance';
import { readOffset, literalClass, rewriteClasses, splitPlace, withOffset } from '@/services/durableEdits/componentPageLayout';
import { readProjectedSourceState, withProjectedSource } from '@/services/durableEdits/projectedSource';
import { prepareSourceGesture } from '@/services/durableEdits/sourceGesture';
import { borrowedBy, freeImportName, importTarget, importTargets, mentions, type ImportedName } from '@/services/durableEdits/templateScope';
import { applySplices, scanTags, splitFrontmatter } from '@/store/seo/astroScan';
import { getElementSource, readOpeningTag } from '@/vite-plugin/ast-updater';
import { rebaseImportSpecifier, renameTag } from '@/utils/blogBinding';
import { unionRect } from '@/utils/boundsUnion';
import { freeArtboardSpot, isComponentPageArtboard } from '@/utils/componentPageArtboard';
import { isComponentPageFile } from '@/utils/componentPages';
import { resolveLocalUsageTarget } from '@/utils/localUsageTarget';

/** Where a copied root keeps its source: a symbol is never written to the
 *  clipboard's JSON, and never read back from it. */
export const SOURCE = Symbol('page source');

export interface RootSource {
  /** The file the markup is from. */
  file: string;
  markup: string;
  imports: ImportedName[];
  /** It reads variables of that file: it works only where they are in scope. */
  contextual: boolean;
  /** …and one of them may be a loop's. */
  looped: boolean;
  rect: ScannedElement['rect'];
  /** Where it stood in its parent. */
  at: { x: number; y: number };
}

/** Room between a copy and the layer it was made from. */
const GAP = 16;

/** Where a copied layer's own tag stands in its markup. */
const ROOT = { file: '', line: 1, column: 1 };

/** The sources of copied layers, by key: none for a layer whose rendered HTML is
 *  all it is. The file decides, not the canvas: a layer made a component a
 *  moment ago is still drawn as the plain layer it was. */
export async function readRootSources(keys: string[], projectId: string, pageFile: string | null, scannedByKey: ReadonlyMap<string, ScannedElement>): Promise<Map<string, RootSource>> {
  const placed = keys.flatMap(key => {
    const el = scannedByKey.get(key);
    const own = el?.sourceLocation?.file === pageFile && !/#\d+$/.test(key) ? el?.sourceLocation : null;
    const loc = resolveLocalUsageTarget(key, scannedByKey, pageFile) ?? own;
    if (!el || !loc) return [];
    const parent = el.parentKey ? scannedByKey.get(el.parentKey)?.rect : undefined;
    return [{ key, loc, rect: el.rect, at: { x: Math.round(el.rect.left - (parent?.left ?? 0)), y: Math.round(el.rect.top - (parent?.top ?? 0)) } }];
  });
  const out = new Map<string, RootSource>();
  if (!placed.length) return out;
  await inspectAcceptedProject(projectId, revision => withProjectedSource(projectId, revision, async () => {
    const gesture = prepareSourceGesture(projectId);
    for (const { key, loc, rect, at } of placed) try {
      const own = await gesture.resolve(loc);
      const source = (await readProjectedSourceState(projectId, own.file))!.replace(/\r\n/g, '\n');
      const span = getElementSource(source, own);
      if (!scanTags(span.source).some(t => /^[A-Z]|\./.test(t.name))) continue;
      const { imports, names, astroProps, allProps, looped } = borrowedBy(source, { start: span.startOffset, end: span.endOffset });
      out.set(key, { file: own.file, markup: span.source, imports, rect, at, looped, contextual: names.length > 0 || astroProps.length > 0 || allProps });
    } catch (error) { console.warn('[clipboard] a layer is copied without its components', error); }
  }));
  return out;
}

/**
 * The markup to write into `file` (its text now: `target`) and the imports it
 * still needs there. Null when the source cannot stand there: the rendered copy
 * is pasted instead. `inPlace`: next to the original, where its variables are.
 */
export function sourceMarkupFor(source: RootSource, file: string, target: string, inPlace: boolean): { markup: string; imports: Array<{ name: string; importPath: string }> } | null {
  if (source.contextual && !(inPlace && source.file === file && !source.looped)) return null;
  const bound = importTargets(target, file);
  const imports: Array<{ name: string; importPath: string }> = [];
  let markup = source.markup;
  for (const i of source.imports) {
    if (bound.get(i.name) === importTarget(source.file, i.spec)) continue;
    if (i.clause !== i.name) return null; // the import op writes default imports
    const importPath = rebaseImportSpecifier(i.spec, source.file, file);
    const name = freeImportName(target, i.name, importPath);
    imports.push({ name, importPath });
    if (name === i.name) continue;
    markup = applySplices(markup, scanTags(markup).filter(t => t.name === i.name).flatMap(t => renameTag(markup, t, name)));
    if (mentions(markup, i.name)) return null; // read as a value too
  }
  return { markup, imports };
}

/** The markup with its root's literal classes changed; a root whose classes code builds stays as it is. */
const withClasses = (markup: string, next: (classes: string) => string) => rewriteClasses(markup, ROOT, next) ?? markup;

/** An artboard places its layers by hand, a page lays them out: a copy that
 *  goes from one to the other takes or drops a place. */
export function placedFor(markup: string, from: string, to: string, scannedElements: readonly ScannedElement[]): string {
  if (isComponentPageFile(from) && !isComponentPageFile(to)) return withClasses(markup, classes => splitPlace(classes).rest);
  const spot = isComponentPageFile(to) && !isComponentPageFile(from) ? freeArtboardSpot(scannedElements) : null;
  return spot ? withClasses(markup, classes => withOffset(classes, spot.x, spot.y)) : markup;
}

/** Copies on the artboard stand beside what is there already, never exactly on
 *  top of it: to the right, then on the next row. */
export function besideOthers(markups: string[], sources: RootSource[], target: string, scannedElements: readonly ScannedElement[]): string[] {
  const classes = markups.map(markup => literalClass(readOpeningTag(markup, ROOT)) ?? '');
  // Placed another way (`right-4`): it stands where it rendered.
  const rendered = new Map(classes.flatMap((c, i) => /(^|\s)absolute(\s|$)/.test(c) ? [[c, sources[i].at] as const] : []));
  const placeOf = (c: string) => {
    const own = readOffset(c);
    return own.x === null || own.y === null ? rendered.get(c) ?? own : own;
  };
  const places = classes.map(placeOf);
  if (!places.length || places.some(p => p.x === null || p.y === null)) return markups;
  const taken = new Set(scanTags(target, splitFrontmatter(target)?.templateStart).map(t => {
    const p = placeOf(t.attrs.find(a => a.name === 'class' && a.kind === 'quoted')?.value ?? '');
    return `${p.x},${p.y}`;
  }));
  const rects = sources.map(s => s.rect);
  const box = unionRect(rects) ?? rects[0];
  const width = Math.round(box.width), height = Math.round(box.height);
  const startX = Math.min(...places.map(p => p.x!));
  const room = scannedElements.find(isComponentPageArtboard)?.rect.width ?? Infinity;
  let dx = 0, dy = 0;
  while (places.some(p => taken.has(`${p.x! + dx},${p.y! + dy}`))) {
    dx += width + GAP;
    if (startX + dx + width > room) { dx = 0; dy += height + GAP; }
  }
  return dx || dy ? markups.map((markup, i) => withClasses(markup, classes => withOffset(classes, places[i].x! + dx, places[i].y! + dy))) : markups;
}
