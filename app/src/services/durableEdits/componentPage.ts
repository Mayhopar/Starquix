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
import { CLASS_PROP, LITERAL_CLASS, literalClass, locationAt, readOffset, splitPlace, withOffset } from './componentPageLayout';
import { generateComponentName } from '@/store/serializeDrawnTree';
import { COMPONENT_PAGES_DIR, COMPONENTS_DIR, PAGE_NAME_MARKER, componentPageFileName, isComponentFile, isComponentPageFile } from '@/utils/componentPages';
import { applySplices, attrOf, removeAttr, scanTags, scanTemplate, splitFrontmatter, type Span, type Splice } from '@/store/seo/astroScan';
import { escapeRegex } from '@/utils/regex';
import { camel } from '@/utils/propOverrides';
import { importSpecifierFor } from '@/utils/localStructural';
import { rebaseImportSpecifier, rebaseRelativeImports } from '@/utils/blogBinding';
import { createSourceIdentityMap, type PreservedSourceSpan } from '@/vite-plugin/source-transform-identity';
import { borrowedBy, boundNames, importedNames, importTarget, importTargets, mentions, type ImportedName } from './templateScope';
import { componentBindings, componentImporters, inlineComponentBindings, mayReferenceComponent, projectedComponentImporters } from './componentProperties';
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

/** Locate each component's marked main, or its first usage inside a legacy set. */
export function mainUsagesOf(pageSource: string, componentNames: Iterable<string>): Map<string, SourceLocation> {
  const frontmatter = splitFrontmatter(pageSource);
  const lines = new Set(frontmatter?.code.split('\n').map(line => line.trim()));
  const tags = scanTags(pageSource, frontmatter?.templateStart);
  const wanted = new Set(componentNames);
  const out = new Map<string, SourceLocation>();
  for (const tag of tags) {
    if (!wanted.has(tag.name) || out.has(tag.name)) continue;
    let main = lines.has(`// @sq-main ${tag.name}`);
    for (let parent = tags[tag.parent]; parent && !main; parent = tags[parent.parent]) {
      main = parent.attrs.some(a => a.name === 'data-sq-set' && a.kind === 'quoted' && a.value === tag.name);
    }
    if (main) out.set(tag.name, locationAt(pageSource, tag.start));
  }
  return out;
}

export const mainUsageOf = (pageSource: string, componentName: string): SourceLocation | null =>
  mainUsagesOf(pageSource, [componentName]).get(componentName) ?? null;

/** A whole line's statement, its line break included. */
const cutLine = (source: string, { start, end }: Span): Splice => ({ start, end: end + (source[end] === '\n' ? 1 : 0), text: '' });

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
function rewrite(source: string, splices: Splice[], usage: Splice) {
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
function scopedStyles(source: string, moved: Span): string {
  const names = new Set<string>();
  for (const tag of scanTags(source.slice(moved.start, moved.end))) {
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
    .map(t => `\n${source.slice(t.start, t.close!.end)}\n`).join('');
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

  const importLine = `import ${componentName} from '${importSpecifierFor(pageFile, componentPath)}';\n`;
  // Only a component page holds main components; everywhere else a placed component is an instance.
  const marker = isComponentPageFile(pageFile) ? `// @sq-main ${componentName}\n` : '';
  const at = frontmatterInsertAt(pageSource);
  const nameLine = new RegExp(`^// ${PAGE_NAME_MARKER} .*\n`, 'm').exec(pageSource);
  const insertAt = (start: number, text: string): Splice => ({ start, end: start, text });
  const head = at === null ? [insertAt(0, `---\n${marker}${importLine}---\n`)]
    : [insertAt(nameLine ? nameLine.index + nameLine[0].length : at, marker), insertAt(at, importLine)];

  const page = rewrite(pageSource, [...head, ...leftBehind(pageSource, moved, borrowed.imports), usage], usage);
  const after = crlf ? page.text.replace(/\n/g, '\r\n') : page.text;
  return {
    componentName,
    componentPath,
    usageLine: locationAt(page.text, page.usageAt).line,
    files: [
      { file: componentPath, beforeSource: null,
        afterSource: `---\n${imports}${made.frontmatter}${props}---\n${made.markup}\n${scopedStyles(pageSource, moved)}` },
      { file: pageFile, beforeSource: input.pageSource, afterSource: after,
        identityMaps: [createSourceIdentityMap(input.pageSource, after, page.spans)] },
    ],
  };
}

export interface DetachComponentPlanInput {
  /** The component page file (project-relative). */
  pageFile: string;
  /** Its current bytes. */
  pageSource: string;
  /** The component's name as the page uses it (`<Name />`). */
  componentName: string;
  componentPath: string;
  /** The component file's current bytes. */
  componentSource: string;
  /** True when a file OTHER than this page imports the component. */
  importedElsewhere: boolean;
  /** Where the usage sits; defaults to the main, then the first usage. */
  line?: number;
  column?: number;
}

export interface DetachComponentPlan {
  files: DurableFileChange[];
  /** False when the file stays: another importer, or another usage on this page. */
  componentDeleted: boolean;
}

const FORWARDED = /^\sclass:list=\{\[("(?:[^"\\]|\\.)*"), className( \?\? 'relative')?\]\}$/;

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

/** The inverse, for detach: the root gets its literal classes back, plus the place it stood at. */
function unforwardClass(body: string, place: string): string {
  // A forwarding example inside raw text is not the root's class attribute.
  const attr = scanTags(body)[0]?.attrs.find(a => a.name === 'class:list');
  const forwarded = attr && FORWARDED.exec(body.slice(attr.start - 1, attr.end));
  if (!attr || !forwarded) {
    if (place) throw new Error('This component does not forward classes. Detach it in the Source tab');
    return body;
  }
  const classes = [JSON.parse(forwarded[1]) as string, place || (forwarded[2] ? 'relative' : '')].filter(Boolean).join(' ');
  const literal = classes ? ' class="' + classes.replace(/"/g, '&quot;') + '"' : '';
  return body.slice(0, attr.start - 1) + literal + body.slice(attr.end);
}

function componentBody(source: string): string {
  return source.slice(splitFrontmatter(source)?.templateStart ?? 0).trim();
}

/** Strip only a stand-alone default import from the expected file. A tag
 * count alone misses e.g. const widgets = [P], <P.Icon /> and item={P}. */
function withoutUnusedImport(header: string, template: string, input: DetachComponentPlanInput) {
  const { componentName, pageFile, componentPath } = input;
  const binding = componentBindings(header, pageFile, componentPath).find(b => b.name === componentName);
  if (!binding || header[binding.start - 1] !== '\n') return header;
  const declaration = header.slice(binding.start, binding.end);
  const end = /^;?[ \t]*\n/.exec(header.slice(binding.end));
  if (!end || !/^import[ \t]+[\w$]+[ \t]+from[ \t]*['"]/.test(declaration)) return header;

  const without = header.slice(0, binding.start) + header.slice(binding.end + end[0].length);
  const reference = new RegExp(`\\b${componentName}\\b`);
  if (reference.test(without) || /\\u/.test(without + template)) return header;
  if (template.includes('<' + componentName + '.') || (template.includes('{') && reference.test(template))) return header;
  return without;
}

/**
 * Plan "Detach component": the inverse of `planMakeComponentFromSource`. The
 * usage in the page becomes the component's own markup again and the import
 * goes when nothing on the page uses it; the component file is deleted only
 * when no other file imports it and no usage is left here. Pure.
 */
export function planDetachComponent(input: DetachComponentPlanInput): DetachComponentPlan {
  const { pageFile, pageSource, componentName, componentPath, componentSource } = input;
  if (!isComponentPageFile(pageFile)) throw new Error('Detach component is only available on a component page');
  if (!isComponentFile(componentPath)) throw new Error('That file is not a component');
  if (!/^[A-Z][A-Za-z0-9]*$/.test(componentName)) throw new Error('That element is not a component');
  if (pageSource.includes('\r\n')) throw new Error('This component page uses Windows line endings — convert it to LF first');

  const tags = scanTags(pageSource, splitFrontmatter(pageSource)?.templateStart);
  const usage = tags.find(tag => tag.name === componentName);
  if (!usage) throw new Error(`${componentName} is not used on this component page`);
  const location = input.line
    ? { file: pageFile, line: input.line, column: input.column ?? 1 }
    : mainUsageOf(pageSource, componentName) ?? locationAt(pageSource, usage.start);
  const span = getElementSource(pageSource, location);
  const selected = tags.find(tag => tag.start === span.startOffset && tag.name === componentName);
  if (!selected) throw new Error('Select the component again before detaching it');

  const usageClasses = selected.attrs.find(a => a.name === 'class')?.value ?? '';
  // A usage alone in its section: the whole section goes, and the element
  // stands where the section's place plus its own put it. A section in the
  // normal flow holds no place, so the element gets back only its own classes.
  let target = span;
  let place = usageClasses;
  const parent = tags[selected.parent];
  if (parent?.attrs.some(a => a.name === 'data-sq-set' && a.kind === 'quoted' && a.value === componentName)) {
    const frame = getElementSource(pageSource, locationAt(pageSource, parent.start));
    const frameTag = readOpeningTag(frame.source, { file: '', line: 1, column: 1 });
    const alone = frame.source.slice(frameTag.length, frame.source.lastIndexOf('</')).trim() === span.source.trim();
    if (frame.endOffset >= span.endOffset && alone) {
      const f = readOffset(literalClass(frameTag) ?? '');
      const u = readOffset(place);
      if (f.x !== null || f.y !== null) place = withOffset(place, (f.x ?? 0) + (u.x ?? 0), (f.y ?? 0) + (u.y ?? 0));
      target = frame;
    }
  }
  // The markup comes back with what it uses: its imports become the page's.
  const moved = rebaseRelativeImports(componentSource, componentPath, pageFile);
  const names = importedNames(moved);
  const statements = [...new Map(names.map(i => [i.statement.start, i.statement])).values()];
  const body = componentBody(inlineComponentBindings(applySplices(moved, statements.map(s => cutLine(moved, s))), selected));
  let pageAfter = `${pageSource.slice(0, target.startOffset)}${unforwardClass(body, place)}${pageSource.slice(target.endOffset)}`;
  const frontmatter = splitFrontmatter(pageAfter);
  const remaining = scanTemplate(pageAfter, frontmatter?.templateStart);
  const stillUsed = !remaining.complete || remaining.tags.some(tag => tag.name === componentName);
  let removedImport = false;
  if (!stillUsed && frontmatter) {
    // Inlined text may itself contain a marker or an example import.
    const template = pageAfter.slice(frontmatter.templateStart);
    const header = pageAfter.slice(0, frontmatter.templateStart)
      .replace(new RegExp(`^// @sq-main ${componentName}\\n`, 'gm'), '');
    const cleaned = withoutUnusedImport(header, template, input);
    removedImport = cleaned !== header;
    pageAfter = cleaned + template;
  }
  const onPage = importTargets(pageAfter, pageFile);
  const clash = names.find(i => onPage.has(i.name) && onPage.get(i.name) !== importTarget(pageFile, i.spec));
  if (clash) throw new Error(`This page already uses the name ${clash.name} for something else`);
  const missing = new Set(names.filter(i => !onPage.has(i.name)).map(i => i.statement.start));
  const back = statements.filter(s => missing.has(s.start)).map(s => `${moved.slice(s.start, s.end)}\n`).join('');
  if (back) pageAfter = insertInFrontmatter(pageAfter, back);
  const componentDeleted = removedImport && !input.importedElsewhere && !mayReferenceComponent(pageAfter, componentPath);

  return {
    componentDeleted,
    files: [
      { file: pageFile, beforeSource: pageSource, afterSource: pageAfter },
      ...(componentDeleted ? [{ file: componentPath, beforeSource: componentSource, afterSource: null }] : []),
    ],
  };
}

export interface DetachComponentGesture {
  projectId: string;
  /** The project folder — the import graph lives on disk, not in the doc. */
  projectPath: string;
  pageFile: string;
  componentPath: string;
  snapshot?: MutationSnapshot;
}

/**
 * The gesture: detach `componentPath`'s usage on the page as ONE accepted file
 * batch, so one undo step restores both files' bytes.
 */
export async function detachComponentOnComponentPage(
  args: DetachComponentGesture,
): Promise<{ ok: true; componentDeleted: boolean } | { ok: false; reason: string }> {
  try {
    let plan!: DetachComponentPlan;
    // Read inside the acceptance slot, as make component does: earlier edits not on disk yet are included.
    const accepted = await acceptFileChanges(`wc://${args.projectId}`, async () => {
      const pageSource = await readProjectedSourceState(args.projectId, args.pageFile);
      if (pageSource === null) throw new Error('This component page has no file yet');
      const componentSource = await readProjectedSourceState(args.projectId, args.componentPath);
      if (componentSource === null) throw new Error('That component has no file');
      const componentName = args.componentPath.split('/').pop()!.replace(/\.astro$/, '');
      const main = mainUsageOf(pageSource, componentName);
      if (!main) throw new Error('Select the main component again before detaching it');
      const importers = await projectedComponentImporters(args);
      plan = planDetachComponent({
        pageFile: args.pageFile, pageSource,
        componentName, line: main.line, column: main.column,
        componentPath: args.componentPath, componentSource,
        importedElsewhere: importers.some(file => file !== args.pageFile),
      });
      return plan.files;
    }, undefined, () => {}, args.snapshot);
    void finishAcceptedFiles(accepted);
    return { ok: true, componentDeleted: plan.componentDeleted };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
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
