/**
 * Component pages (2026-12-18 design, slice A).
 *
 * A component page is an editor workspace, never a site page: it lives in
 * `src/component-pages/`, which Astro never routes and never builds, so it is
 * absent from the Pages list and from an export with no exclusion code. It is
 * opened through the existing component view (`/__sq_component_view/…`).
 *
 * "Create component" is a SOURCE gesture on any page: the planner below turns
 * one element into a component file plus the page rewritten to hold it. The
 * gesture around it (targets, several layers, undo, selection) is
 * `createLocalComponent` in components/Editor/localStructuralOps.ts.
 */
import type { SourceLocation } from '@/bridge/types';
import type { DurableFileChange } from './types';
import { getElementSource, readOpeningTag } from '@/vite-plugin/ast-updater';
import { CLASS_PROP, LITERAL_CLASS, literalClass, locationAt, splitPlace } from './componentPageLayout';
import { generateComponentName } from '@/store/serializeDrawnTree';
import { COMPONENT_PAGES_DIR, COMPONENTS_DIR, PAGE_NAME_MARKER, componentPageFileName, isComponentPageFile } from '@/utils/componentPages';
import { applySplices, attrOf, removeAttr, scanTags, splitFrontmatter, type Span, type Splice, type Tag } from '@/store/seo/astroScan';
import { escapeRegex } from '@/utils/regex';
import { camel } from '@/utils/propOverrides';
import { importSpecifierFor } from '@/utils/localStructural';
import { rebaseImportSpecifier } from '@/utils/blogBinding';
import { createSourceIdentityMap, type PreservedSourceSpan } from '@/vite-plugin/source-transform-identity';
import { borrowedBy, boundNames, importTargets, mentions, type ImportedName } from './templateScope';
import { componentImporters } from './componentProperties';
import { acceptFileChanges, finishAcceptedFiles } from './fileAcceptance';
import { readProjectedSourceState } from './projectedSource';
import type { MutationSnapshot } from '@/store/documentMutation';

export { componentImporters };
export { COMPONENT_PAGES_DIR, isComponentPageFile } from '@/utils/componentPages';

export interface MakeComponentPlanInput {
  /** The file that holds the element: a page, a component page, or a component. */
  pageFile: string;
  /** Its current bytes. */
  pageSource: string;
  /** Existing component names — the new name is unique among them. */
  existingNames: string[];
  /** Where the element's opening tag stands in it. */
  line: number;
  column: number;
}

export interface MakeComponentPlan {
  componentName: string;
  componentPath: string;
  /** The line of the new usage tag in the page file, for selecting it after the write. */
  usageLine: number;
  /** The component file, then the page with the identities its other elements keep. */
  files: [DurableFileChange, DurableFileChange];
}

/** Offset just after the opening `---` line of a real frontmatter block, or
 *  null when the file has none (no opening fence, or no closing fence). */
function frontmatterInsertAt(source: string): number | null {
  const open = source.match(/^---\s*\n/);
  if (!open) return null;
  const rest = source.slice(open[0].length);
  return /(?:^|\n)---\s*(?:\n|$)/.test(rest) ? open[0].length : null;
}

/** The source with `lines` first in its frontmatter; a file without one gets it. */
function insertInFrontmatter(source: string, lines: string): string {
  const at = frontmatterInsertAt(source);
  return at === null ? `---\n${lines}---\n${source}` : `${source.slice(0, at)}${lines}${source.slice(at)}`;
}

/** A main's mark after the page name, and imports first. A file without a frontmatter gets one. */
export function addToHead(source: string, marker: string, imports: string): Splice[] {
  const at = frontmatterInsertAt(source) ?? splitFrontmatter(source)?.codeStart;
  const nameLine = new RegExp(`^// ${PAGE_NAME_MARKER} .*\n`, 'm').exec(source);
  const insertAt = (start: number, text: string): Splice => ({ start, end: start, text });
  if (!marker && !imports) return [];
  return at === undefined ? [insertAt(0, `---\n${marker}${imports}---\n`)]
    : [insertAt(nameLine ? nameLine.index + nameLine[0].length : at, marker), insertAt(at, imports)];
}

/** Where a page holds the main of the component it imports as `name`: a set's frame with the first variant in it, or else
 *  the first tag when the page marks it. The frame goes first: a copy may stand above it. */
export function mainTagOf(pageSource: string, tags: readonly Tag[], name: string): { frame?: Tag; usage: Tag } | null {
  const usages = tags.filter(tag => tag.name === name);
  for (const usage of usages) for (let frame = tags[usage.parent]; frame; frame = tags[frame.parent])
    if (frame.attrs.some(a => a.name === 'data-sq-set' && a.kind === 'quoted' && a.value === name)) return { frame, usage };
  const marked = splitFrontmatter(pageSource)?.code.split('\n').some(line => line.trim() === `// @sq-main ${name}`);
  return marked && usages.length ? { usage: usages[0] } : null;
}

/** Locate each component's main: its tag, or the first variant in its set. */
export function mainUsagesOf(pageSource: string, componentNames: Iterable<string>): Map<string, SourceLocation> {
  const tags = scanTags(pageSource, splitFrontmatter(pageSource)?.templateStart);
  return new Map([...new Set(componentNames)].flatMap(name => {
    const main = mainTagOf(pageSource, tags, name);
    return main ? [[name, locationAt(pageSource, main.usage.start)] as const] : [];
  }));
}

export const mainUsageOf = (pageSource: string, componentName: string): SourceLocation | null =>
  mainUsagesOf(pageSource, [componentName]).get(componentName) ?? null;

/** The name the page imports `componentPath` under where it holds the component's main. */
export const mainNameOf = (pageSource: string, pageFile: string, componentPath: string): string | null =>
  [...importTargets(pageSource, pageFile)].find(([name, file]) => file === componentPath && mainUsageOf(pageSource, name))?.[0] ?? null;

/** A whole line's statement, its line break included. */
export const cutLine = (source: string, { start, end }: Span): Splice => ({ start, end: end + (source[end] === '\n' ? 1 : 0), text: '' });

/** The `// @sq-main` lines of these names, as cuts. */
export function mainLines(source: string, names: Iterable<string>): Splice[] {
  const fm = splitFrontmatter(source);
  return !fm ? [] : [...new Set(names)].flatMap(name =>
    [...fm.code.matchAll(new RegExp(`^[ \\t]*// @sq-main ${escapeRegex(name)}[ \\t]*$`, 'gm'))].map(m =>
      cutLine(source, { start: fm.codeStart + m.index, end: fm.codeStart + m.index + m[0].length })));
}

/** The page without what only the moved markup used: imports of it, and the
 *  mark of a main component that now stands inside the new one. */
function leftBehind(source: string, moved: Span, imports: ImportedName[]): Splice[] {
  const fm = splitFrontmatter(source);
  if (!fm) return [];
  const template = source.slice(fm.templateStart, moved.start) + source.slice(moved.end);
  const out: Splice[] = [];
  for (const { name, statement, only } of imports) {
    if (!only || mentions(template, name)) continue;
    const mark = `// @sq-main ${name}\n`;
    const markAt = source.indexOf(`\n${mark}`, 0) + 1;
    const rest = source.slice(fm.codeStart, statement.start) + source.slice(statement.end, fm.codeStart + fm.code.length + 1);
    if (mentions(rest.replace(mark, ''), name)) continue;
    out.push(cutLine(source, statement));
    if (markAt > 0 && markAt < fm.templateStart) out.push({ start: markAt, end: markAt + mark.length, text: '' });
  }
  return out;
}

/** Splices → the text and the ranges it keeps, so an element elsewhere on the
 *  page stays the same element. The layer itself goes on as the tag `usage` writes, at `usageAt`. */
export function rewrite(source: string, splices: Splice[], usage?: Splice) {
  const spans: PreservedSourceSpan[] = [];
  let at = 0, text = '', usageAt = 0;
  for (const s of [...splices].sort((a, b) => a.start - b.start)) {
    spans.push({ beforeStart: at, afterStart: text.length, length: s.start - at });
    text += source.slice(at, s.start);
    if (s === usage) spans.push({ beforeStart: s.start, afterStart: usageAt = text.length, length: 1 });
    text += s.text;
    at = s.end;
  }
  spans.push({ beforeStart: at, afterStart: text.length, length: source.length - at });
  return { text: text + source.slice(at), spans, usageAt };
}

/** The file's own scoped styles that name something in the markup: Astro scopes
 *  them to the file, so the layer would lose its look without a copy. */
export function stylesReaching(source: string, markup: string): string[] {
  const names = new Set<string>();
  for (const tag of scanTags(markup)) {
    names.add(`(?:^|[\\s,{}>+~(])${escapeRegex(tag.name)}`);
    for (const a of tag.attrs) {
      if (a.name === 'id') names.add(`#${escapeRegex(a.value)}`);
      if (/^class/.test(a.name)) for (const c of a.value.split(/[^\w-]+/).filter(Boolean)) names.add(`\\.${c}`);
    }
  }
  const selector = new RegExp(`(?:${[...names].join('|')})(?![\\w-])`);
  return scanTags(source, splitFrontmatter(source)?.templateStart)
    .filter(t => t.name === 'style' && t.close && t.parent < 0 && !t.attrs.some(a => a.name === 'is:global' || a.kind === 'expression'))
    .filter(t => selector.test(source.slice(t.openEnd, t.close!.start)))
    .map(t => source.slice(t.start, t.close!.end));
}

/**
 * Plan "Create component" for one element of a file. Pure: no fetch, no doc,
 * no undo — the caller accepts the returned batch.
 *
 * The element moves to a file of its own and its place on the page is taken by
 * a usage tag. What the markup reads from the page goes with it: imports are
 * repeated in the new file, variables become props.
 */
export function planMakeComponentFromSource(input: MakeComponentPlanInput): MakeComponentPlan {
  const { pageFile, existingNames } = input;
  const crlf = input.pageSource.includes('\r\n');
  const pageSource = crlf ? input.pageSource.replace(/\r\n/g, '\n') : input.pageSource;

  const span = getElementSource(pageSource, { file: pageFile, line: input.line, column: input.column });
  const tag = /^<([\w$.:-]+)/.exec(span.source)![1];
  if (/^[A-Z]|\./.test(tag)) throw new Error('This element is already a component');
  const moved = { start: span.startOffset, end: span.endOffset };

  const componentName = generateComponentName(camel(tag), [...existingNames, ...boundNames(pageSource)]);
  const componentPath = `${COMPONENTS_DIR}/${componentName}.astro`;

  const borrowed = borrowedBy(pageSource, moved);
  const made = forwardClass(span.source.trim(), !borrowed.names.includes('className'));
  const imports = borrowed.imports.map(i =>
    `import ${i.clause} from '${rebaseImportSpecifier(i.spec, pageFile, componentPath)}';\n`).join('');
  const props = borrowed.names.length ? `const { ${borrowed.names.join(', ')} } = Astro.props;\n` : '';

  const attrs = [
    ...(borrowed.allProps ? ['{...Astro.props}'] : []),
    ...borrowed.astroProps.map(name => `${name}={Astro.props.${name}}`),
    ...borrowed.names.map(name => `${name}={${name}}`),
    ...(made.place ? [`class="${made.place}"`] : []),
    ...(made.slot ? [made.slot] : []),
  ].map(a => ` ${a}`).join('');
  // A `<slot />` that moved along is fed by the slot this file still has.
  const slots = [...new Set(scanTags(made.markup).filter(t => t.name === 'slot').map(t => t.attrs.find(a => a.name === 'name')?.value ?? ''))]
    .map(name => name ? `<slot name="${name}" slot="${name}" />` : '<slot />').join('');
  const usage: Splice = { ...moved, text: slots ? `<${componentName}${attrs}>${slots}</${componentName}>` : `<${componentName}${attrs} />` };

  const styles = stylesReaching(pageSource, pageSource.slice(moved.start, moved.end)).map(style => `\n${style}\n`).join('');
  const importLine = `import ${componentName} from '${importSpecifierFor(pageFile, componentPath)}';\n`;
  // Only a component page holds main components; everywhere else a placed component is an instance.
  const marker = isComponentPageFile(pageFile) ? `// @sq-main ${componentName}\n` : '';
  const page = rewrite(pageSource, [...addToHead(pageSource, marker, importLine), ...leftBehind(pageSource, moved, borrowed.imports), usage], usage);
  const after = crlf ? page.text.replace(/\n/g, '\r\n') : page.text;
  return {
    componentName,
    componentPath,
    usageLine: locationAt(page.text, page.usageAt).line,
    files: [
      { file: componentPath, beforeSource: null,
        afterSource: `---\n${imports}${made.frontmatter}${props}---\n${made.markup}\n${styles}` },
      { file: pageFile, beforeSource: input.pageSource, afterSource: after,
        identityMaps: [createSourceIdentityMap(input.pageSource, after, page.spans)] },
    ],
  };
}

/**
 * A new component's root forwards the `class` prop, so the page can place the
 * component (`<Name class="absolute …" />`) without the place entering its
 * markup. The element's own place classes move to that usage tag, and so does
 * the slot it fills. A root whose classes are built in code is left as it is
 * and takes no place.
 */
function forwardClass(source: string, forward: boolean): { markup: string; frontmatter: string; place: string; slot: string } {
  const [root] = scanTags(source);
  const slotAttr = attrOf(root, 'slot');
  const slot = slotAttr ? source.slice(slotAttr.start, slotAttr.end) : '';
  const markup = slotAttr ? applySplices(source, [removeAttr(source, slotAttr)]) : source;
  const tag = readOpeningTag(markup, { file: '', line: 1, column: 1 });
  const classes = literalClass(tag);
  if (!forward || classes === null || !markup.startsWith(tag)) return { markup, frontmatter: '', place: '', slot };
  const { place, rest } = splitPlace(classes);
  const inner = markup.slice(tag.length);
  // Layers placed inside it stand where they stood only while the root is positioned.
  // A copy placed in the normal flow brings no place of its own, so the root keeps one.
  const holdsPlaced = /(?:^|\s)(?:relative|absolute|fixed|sticky)(?=\s|$)/.test(place) && /["'\s]absolute(?=["'\s])/.test(inner);
  const forwarded = ` class:list={[${JSON.stringify(rest)}, className${holdsPlaced ? " ?? 'relative'" : ''}]}`;
  const next = LITERAL_CLASS.test(tag) ? tag.replace(LITERAL_CLASS, () => forwarded) : tag.replace(/^<[\w-]+/, (open) => `${open}${forwarded}`);
  return { markup: `${next}${inner}`, frontmatter: `${CLASS_PROP}\n`, place, slot };
}

/**
 * Rename a component page by its file: the old path goes, the new one arrives
 * with the same bytes — ONE accepted change, so one undo step puts it back.
 */
export async function renameComponentPage(
  projectId: string, fromFile: string, newName: string, snapshot?: MutationSnapshot,
): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
  const toFile = `${COMPONENT_PAGES_DIR}/${componentPageFileName(newName)}.astro`;
  try {
    if (!isComponentPageFile(fromFile)) throw new Error('Only a component page can be renamed this way');
    // Read inside the acceptance slot, as make component does: earlier edits not on disk yet are included.
    const accepted = await acceptFileChanges(`wc://${projectId}`, async () => {
      const source = await readProjectedSourceState(projectId, fromFile);
      if (source === null) throw new Error('This component page has no file yet');
      if (await readProjectedSourceState(projectId, toFile) !== null) throw new Error(`A component page named "${newName}" already exists`);
      return [
        { file: fromFile, beforeSource: source, afterSource: null },
        { file: toFile, beforeSource: null, afterSource: withPageName(source, newName) },
      ];
    }, undefined, () => {}, snapshot);
    void finishAcceptedFiles(accepted);
    return { ok: true, path: toFile };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** The scaffold a new component page starts from: its display name and one
 *  empty artboard, a plain div. The hint the owner reads on it is editor
 *  scenery, never file bytes. */
export function componentPageScaffold(name: string): string {
  return `---\n// ${PAGE_NAME_MARKER} ${name}\n---\n<div class="relative w-full min-h-screen"></div>\n`;
}

/** The same bytes under a new display name: the marker line is replaced, or
 *  added to the frontmatter when the file has none. */
function withPageName(source: string, name: string): string {
  const marker = new RegExp(`^\\s*//\\s*${PAGE_NAME_MARKER}\\s+.+\\n`, 'm');
  const line = `// ${PAGE_NAME_MARKER} ${name}\n`;
  if (marker.test(source)) return source.replace(marker, line);
  return insertInFrontmatter(source, line);
}

/**
 * Assets "+": create `src/component-pages/<file name>.astro` as one accepted
 * file change, so undo removes it by its exact bytes. Returns the new path, or
 * a plain reason for the toast.
 */
export async function createComponentPage(
  projectId: string, name: string, snapshot?: MutationSnapshot,
): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
  const file = `${COMPONENT_PAGES_DIR}/${componentPageFileName(name)}.astro`;
  try {
    const accepted = await acceptFileChanges(`wc://${projectId}`,
      [{ file, beforeSource: null, afterSource: componentPageScaffold(name) }], undefined, () => {}, snapshot);
    void finishAcceptedFiles(accepted);
    return { ok: true, path: file };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
