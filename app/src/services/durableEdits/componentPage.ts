/**
 * Component pages (2026-12-18 design, slice A).
 *
 * A component page is an editor workspace, never a site page: it lives in
 * `src/component-pages/`, which Astro never routes and never builds, so it is
 * absent from the Pages list and from an export with no exclusion code. It is
 * opened through the existing component view (`/__sq_component_view/…`).
 *
 * "Make component" on a component page is a SOURCE gesture: local draws are
 * materialized into the file, so the selected element has a real source
 * location. The planner below turns one element into ONE accepted file batch —
 * the new component file plus the page rewritten to hold it — which is one
 * undo step whose inverse restores both files' bytes.
 */
import type { SourceLocation } from '@/bridge/types';
import type { DurableFileChange } from './types';
import { getElementSource, readOpeningTag } from '@/vite-plugin/ast-updater';
import { literalClass, locationAt, readOffset, splitPlace, withOffset } from './componentPageLayout';
import { generateComponentName } from '@/store/serializeDrawnTree';
import { COMPONENT_PAGES_DIR, COMPONENTS_DIR, PAGE_NAME_MARKER, componentPageFileName, isComponentFile, isComponentPageFile } from '@/utils/componentPages';
import { localFetch } from '@/utils/sqLocalBase';
import { acceptFileChanges, finishAcceptedFiles } from './fileAcceptance';
import { readProjectedSourceState } from './projectedSource';
import { prepareSourceGesture } from './sourceGesture';
import type { MutationSnapshot } from '@/store/documentMutation';

export { COMPONENT_PAGES_DIR, isComponentPageFile } from '@/utils/componentPages';

export interface MakeComponentPlanInput {
  /** The component page file (project-relative). */
  pageFile: string;
  /** Its current bytes. */
  pageSource: string;
  /** Tag of the selected element. */
  tag: string;
  /** Existing component names — the new name is unique among them. */
  existingNames: string[];
  /** Where the element sits; defaults to its first occurrence in the file. */
  file?: string;
  line?: number;
  column?: number;
  /** The element's rendered size: a freely placed component's section is sized around it. */
  rendered?: { width: number; height: number };
}

export interface MakeComponentPlan {
  componentName: string;
  componentPath: string;
  /** The line of the new usage tag in the page file, for selecting it after the write. */
  usageLine: number;
  files: DurableFileChange[];
}

/** Offset just after the opening `---` line of a real frontmatter block, or
 *  null when the file has none (no opening fence, or no closing fence). */
function frontmatterInsertAt(source: string): number | null {
  const open = source.match(/^---\s*\n/);
  if (!open) return null;
  const rest = source.slice(open[0].length);
  return /(?:^|\n)---\s*(?:\n|$)/.test(rest) ? open[0].length : null;
}

function firstLocationOf(source: string, tag: string, file: string): SourceLocation {
  const at = source.indexOf(`<${tag}`);
  if (at === -1) throw new Error(`No <${tag}> in this component page`);
  const before = source.slice(0, at);
  const line = before.split('\n').length;
  const column = at - (before.lastIndexOf('\n') + 1) + 1;
  return { file, line, column };
}

/** Locate the marked main, or the first usage inside a legacy set. */
export function mainUsageOf(pageSource: string, componentName: string): SourceLocation | null {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(componentName)) return null;
  const frontmatter = pageSource.match(/^---\n([\s\S]*?)\n?---(?:\n|$)/);
  const usage = new RegExp(`<${componentName}(?=[\\s/>])`, 'g');
  const bodyAt = frontmatter?.[0].length ?? 0;
  if (frontmatter?.[1].split('\n').some(line => line.trim() === `// @sq-main ${componentName}`)) {
    usage.lastIndex = bodyAt;
    const match = usage.exec(pageSource);
    return match ? locationAt(pageSource, match.index) : null;
  }
  const frames = /<div\b[^>]*\bdata-sq-set=(["'])([^"']*)\1[^>]*>/g;
  frames.lastIndex = bodyAt;
  for (const match of pageSource.matchAll(frames)) {
    if (match[2] !== componentName) continue;
    const frame = getElementSource(pageSource, locationAt(pageSource, match.index!));
    usage.lastIndex = match.index! + match[0].length;
    const found = usage.exec(pageSource);
    if (found && found.index < frame.endOffset) return locationAt(pageSource, found.index);
  }
  return null;
}

/**
 * Plan "Make component" for one element of a component page. Pure: no fetch,
 * no doc, no undo — the caller accepts the returned batch.
 */
export function planMakeComponentFromSource(input: MakeComponentPlanInput): MakeComponentPlan {
  const { pageFile, pageSource, tag, existingNames } = input;
  if (!isComponentPageFile(pageFile)) throw new Error('Make component is only available on a component page');
  if (input.file && input.file !== pageFile) throw new Error('This element belongs to another file — open it to make a component of it');
  if (/^[A-Z]/.test(tag)) throw new Error('This element is already a component');
  if (pageSource.includes('\r\n')) throw new Error('This component page uses Windows line endings — convert it to LF first');

  const location = input.line
    ? { file: pageFile, line: input.line, column: input.column ?? 1 }
    : firstLocationOf(pageSource, tag, pageFile);
  const span = getElementSource(pageSource, location);

  const componentName = generateComponentName(tag, existingNames);
  const componentPath = `${COMPONENTS_DIR}/${componentName}.astro`;
  const importLine = `import ${componentName} from '../components/${componentName}.astro';`;

  const made = forwardClass(span.source.trim());
  const usage = `<${componentName}${made.place ? ` class="${made.place}"` : ''} />`;
  const body = `${pageSource.slice(0, span.startOffset)}${usage}${pageSource.slice(span.endOffset)}`;
  const at = frontmatterInsertAt(body);
  let pageAfter = at === null
    ? `---\n${importLine}\n---\n${body}`
    : `${body.slice(0, at)}${importLine}\n${body.slice(at)}`;

  const marker = `// @sq-main ${componentName}\n`;
  const nameLine = new RegExp(`^// ${PAGE_NAME_MARKER} .*\n`, 'm');
  pageAfter = nameLine.test(pageAfter)
    ? pageAfter.replace(nameLine, line => line + marker)
    : pageAfter.replace(/^---\n/, `---\n${marker}`);

  return {
    componentName,
    componentPath,
    usageLine: pageAfter.slice(0, pageAfter.indexOf(`<${componentName}`)).split('\n').length,
    files: [
      { file: componentPath, beforeSource: null, afterSource: `---\n${made.frontmatter}---\n${made.markup}\n` },
      { file: pageFile, beforeSource: pageSource, afterSource: pageAfter },
    ],
  };
}

export interface MakeComponentGesture {  projectId: string;
  pageFile: string;
  location: SourceLocation;
  tag: string;
  existingNames: string[];
  rendered?: { width: number; height: number };
  /** The claimed Undo snapshot — its file inverses make this ONE undo step. */
  snapshot?: MutationSnapshot;
}

/**
 * The gesture: plan against the projected bytes, then accept both files as one
 * durable revision. Nothing is written when planning refuses; a refusal comes
 * back as a plain reason for the toast.
 * It plans INSIDE the acceptance slot: only there do the projected bytes include
 * the user's earlier edits that have not reached the disk yet, and the scanned
 * place is mapped through them (prepareSourceGesture). A read before the slot
 * saw the older disk copy and was refused as "Source changed before acceptance".
 */
export async function makeComponentOnComponentPage(  args: MakeComponentGesture,
): Promise<{ ok: true; componentName: string; componentPath: string; usageLine: number } | { ok: false; reason: string }> {
  try {
    const gesture = prepareSourceGesture(args.projectId);
    let plan!: MakeComponentPlan;
    const accepted = await acceptFileChanges(`wc://${args.projectId}`, async () => {
      const pageSource = await readProjectedSourceState(args.projectId, args.pageFile);
      if (pageSource === null) throw new Error('This component page has no file yet');
      const location = await gesture.resolve(args.location);
      plan = planMakeComponentFromSource({
        pageFile: args.pageFile, pageSource, tag: args.tag,
        existingNames: args.existingNames, file: location.file, line: location.line, column: location.column,
        rendered: args.rendered,
      });
      return plan.files;
    }, undefined, () => {}, args.snapshot);
    void finishAcceptedFiles(accepted);
    return { ok: true, componentName: plan.componentName, componentPath: plan.componentPath, usageLine: plan.usageLine };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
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
  /** Where the usage sits; defaults to its first occurrence in the page. */
  line?: number;
  column?: number;
}

export interface DetachComponentPlan {
  files: DurableFileChange[];
  /** False when the file stays: another importer, or another usage on this page. */
  componentDeleted: boolean;
}

/** A component file's markup: everything after its frontmatter block. */
const CLASS_PROP = 'const { class: className } = Astro.props;';
const FORWARDED = /\sclass:list=\{\[("(?:[^"\\]|\\.)*"), className\]\}/;

/**
 * A new component's root forwards the `class` prop, so the page can place the
 * component (`<Name class="absolute …" />`) without the place entering its
 * markup. The element's own place classes move to that usage tag. A root whose
 * classes are built in code is left as it is and takes no place.
 */
function forwardClass(markup: string): { markup: string; frontmatter: string; place: string } {
  const tag = readOpeningTag(markup, { file: '', line: 1, column: 1 });
  const classes = literalClass(tag);
  if (classes === null || !markup.startsWith(tag)) return { markup, frontmatter: '', place: '' };
  const { place, rest } = splitPlace(classes);
  const forwarded = ` class:list={[${JSON.stringify(rest)}, className]}`;
  const literal = /\sclass(?:Name)?\s*=\s*(["'])[\s\S]*?\1/;
  const next = literal.test(tag) ? tag.replace(literal, () => forwarded) : tag.replace(/^<[\w-]+/, (open) => `${open}${forwarded}`);
  return { markup: `${next}${markup.slice(tag.length)}`, frontmatter: `${CLASS_PROP}\n`, place };
}

/** The inverse, for detach: the root gets its literal classes back, plus the place it stood at. */
function unforwardClass(body: string, place: string): string {
  return body.replace(FORWARDED, (_, own: string) => {
    const classes = [JSON.parse(own) as string, place].filter(Boolean).join(' ');
    return classes ? ` class="${classes}"` : '';
  });
}

function componentBody(source: string): string {
  return source.replace(/^---[\s\S]*?---\s*/, '').trim();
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
  if (!/^[A-Z]/.test(componentName)) throw new Error('That element is not a component');
  if (pageSource.includes('\r\n')) throw new Error('This component page uses Windows line endings — convert it to LF first');

  const usage = new RegExp(`<${componentName}(?![\\w$])`).exec(pageSource);
  if (!usage) throw new Error(`${componentName} is not used on this component page`);
  const location = input.line
    ? { file: pageFile, line: input.line, column: input.column ?? 1 }
    : firstLocationOf(pageSource, componentName, pageFile);
  const span = getElementSource(pageSource, location);

  const usageTag = readOpeningTag(span.source, { file: '', line: 1, column: 1 });
  // A usage alone in its section: the whole section goes, and the element
  // stands where the section's place plus its own put it. A section in the
  // normal flow holds no place, so the element gets back only its own classes.
  let target = span;
  let place = splitPlace(literalClass(usageTag) ?? '').place;
  const frameAt = pageSource.lastIndexOf(`<div data-sq-set="${componentName}"`, span.startOffset);
  if (frameAt !== -1) {
    const frame = getElementSource(pageSource, { ...locationAt(pageSource, frameAt), file: pageFile });
    const frameTag = readOpeningTag(frame.source, { file: '', line: 1, column: 1 });
    const alone = frame.source.slice(frameTag.length, frame.source.lastIndexOf('</')).trim() === span.source.trim();
    if (frame.endOffset >= span.endOffset && alone) {
      const f = readOffset(literalClass(frameTag) ?? '');
      const u = readOffset(place);
      if (f.x !== null || f.y !== null) place = withOffset('', (f.x ?? 0) + (u.x ?? 0), (f.y ?? 0) + (u.y ?? 0));
      target = frame;
    }
  }
  let pageAfter = `${pageSource.slice(0, target.startOffset)}${unforwardClass(componentBody(componentSource), place)}${pageSource.slice(target.endOffset)}`;
  const stillUsed = new RegExp(`<${componentName}(?![\\w$])`).test(pageAfter);
  if (!stillUsed) {
    pageAfter = pageAfter.replace(new RegExp(`^// @sq-main ${componentName}\\n`, 'gm'), '');
    pageAfter = pageAfter.replace(new RegExp(`^import\\s+${componentName}\\s+from\\s+['"][^'"]+['"];\\n`, 'm'), '');
  }
  const componentDeleted = !input.importedElsewhere && !stillUsed;

  return {
    componentDeleted,
    files: [
      { file: pageFile, beforeSource: pageSource, afterSource: pageAfter },
      ...(componentDeleted ? [{ file: componentPath, beforeSource: componentSource, afterSource: null }] : []),
    ],
  };
}

/** Files that import `file` DIRECTLY, from the host's reverse import graph. */
export async function componentImporters(projectPath: string, file: string): Promise<string[]> {
  const params = new URLSearchParams({ path: projectPath, file });
  const response = await localFetch(`/__sq/local/component-usages?${params}`);
  if (!response.ok) throw new Error('Could not read the project imports');
  const body = (await response.json()) as { importers?: unknown };
  return Array.isArray(body.importers) ? body.importers.filter((f): f is string => typeof f === 'string') : [];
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
    const importers = await componentImporters(args.projectPath, args.componentPath);
    let plan!: DetachComponentPlan;
    // Read inside the acceptance slot, as make component does: earlier edits not on disk yet are included.
    const accepted = await acceptFileChanges(`wc://${args.projectId}`, async () => {
      const pageSource = await readProjectedSourceState(args.projectId, args.pageFile);
      if (pageSource === null) throw new Error('This component page has no file yet');
      const componentSource = await readProjectedSourceState(args.projectId, args.componentPath);
      if (componentSource === null) throw new Error('That component has no file');
      plan = planDetachComponent({
        pageFile: args.pageFile, pageSource,
        componentName: args.componentPath.split('/').pop()!.replace(/\.astro$/, ''),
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
  const at = frontmatterInsertAt(source);
  return at === null ? `---\n${line}---\n${source}` : `${source.slice(0, at)}${line}${source.slice(at)}`;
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
