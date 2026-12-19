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
import { getElementSource } from '@/vite-plugin/ast-updater';
import { generateComponentName } from '@/store/serializeDrawnTree';
import { COMPONENT_PAGES_DIR, COMPONENTS_DIR, isComponentPageFile } from '@/utils/componentPages';
import { acceptFileChanges, finishAcceptedFiles } from './fileAcceptance';
import { readProjectedSourceState } from './projectedSource';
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
}

export interface MakeComponentPlan {
  componentName: string;
  componentPath: string;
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

  const body = `${pageSource.slice(0, span.startOffset)}<${componentName} />${pageSource.slice(span.endOffset)}`;
  const at = frontmatterInsertAt(body);
  const pageAfter = at === null
    ? `---\n${importLine}\n---\n${body}`
    : `${body.slice(0, at)}${importLine}\n${body.slice(at)}`;

  return {
    componentName,
    componentPath,
    files: [
      { file: componentPath, beforeSource: null, afterSource: `---\n---\n${span.source.trim()}\n` },
      { file: pageFile, beforeSource: pageSource, afterSource: pageAfter },
    ],
  };
}

export interface MakeComponentGesture {  projectId: string;
  pageFile: string;
  location: SourceLocation;
  tag: string;
  existingNames: string[];
  /** The claimed Undo snapshot — its file inverses make this ONE undo step. */
  snapshot?: MutationSnapshot;
}

/**
 * The gesture: plan against the projected bytes, then accept both files as one
 * durable revision. Nothing is written when planning refuses; a refusal comes
 * back as a plain reason for the toast.
 */
export async function makeComponentOnComponentPage(  args: MakeComponentGesture,
): Promise<{ ok: true; componentName: string; componentPath: string } | { ok: false; reason: string }> {
  try {
    const pageSource = await readProjectedSourceState(args.projectId, args.pageFile);
    if (pageSource === null) throw new Error('This component page has no file yet');
    const plan = planMakeComponentFromSource({
      pageFile: args.pageFile, pageSource, tag: args.tag,
      existingNames: args.existingNames, file: args.location.file, line: args.location.line, column: args.location.column,
    });
    const accepted = await acceptFileChanges(`wc://${args.projectId}`, plan.files, undefined, () => {}, args.snapshot);
    void finishAcceptedFiles(accepted);
    return { ok: true, componentName: plan.componentName, componentPath: plan.componentPath };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** The scaffold a new component page starts from. */
export function componentPageScaffold(name: string): string {
  return `---\n---\n<section>\n  <p>${name}</p>\n</section>\n`;
}

/**
 * Assets "+": create `src/component-pages/<name>.astro` as one accepted file
 * change, so undo removes it by its exact bytes. Returns the new path, or a
 * plain reason for the toast.
 */
export async function createComponentPage(
  projectId: string, name: string, snapshot?: MutationSnapshot,
): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
  const file = `${COMPONENT_PAGES_DIR}/${name}.astro`;
  try {
    const accepted = await acceptFileChanges(`wc://${projectId}`,
      [{ file, beforeSource: null, afterSource: componentPageScaffold(name) }], undefined, () => {}, snapshot);
    void finishAcceptedFiles(accepted);
    return { ok: true, path: file };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
