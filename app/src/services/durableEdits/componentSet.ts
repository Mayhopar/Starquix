/**
 * Component sets (owner, 2026-12-19: as in Figma).
 *
 * A set is ONE component file whose variants are each their own markup, chosen
 * by the typed `variant` prop:
 *
 *   {variant === 'Default' && <button class:list={["…", className]}>…</button>}
 *   {variant === 'Variant2' && <button class:list={["…", className]}>…</button>}
 *
 * so every layer of every variant is an ordinary authored element the existing
 * writers edit, and a variant may differ in structure as well as in classes.
 * A set with several properties tests each one in each branch
 * (componentSetProperties.ts); `variant` is then one property among them.
 * On its component page the set is a frame (`data-sq-set`) that holds only the
 * variants, each placed by its own usage tag.
 */
import type { SourceLocation } from '@/bridge/types';
import type { DurableFileChange } from './types';
import { getElementSource, readOpeningTag } from '@/vite-plugin/ast-updater';
import { isComponentFile, isComponentPageFile } from '@/utils/componentPages';
import { SET_GAP, literalClass, locationAt, readOffset, rewriteOpeningTag, splitPlace, withOffset } from './componentPageLayout';
import { acceptFileChanges, finishAcceptedFiles } from './fileAcceptance';
import { readProjectedSourceState } from './projectedSource';
import { prepareSourceGesture } from './sourceGesture';
import { readSetProperties, readSetVariants, readUsageValues, testsText, withUnionValue } from './componentSetProperties';
import type { MutationSnapshot } from '@/store/documentMutation';

const CLASS_PROP = 'const { class: className } = Astro.props;';

/** The variant names of a set's source, in file order; empty when it is not a
 *  set. With several properties a name is its values joined by ", ". */
export function variantNames(componentSource: string): string[] {
  return readSetVariants(componentSource).map(v => v.name);
}

/** The value of the `variant` attribute on a usage tag, or null. */
export function variantOfUsage(tag: string): string | null {
  return tag.match(/\svariant=(["'])([^"']*)\1/)?.[2] ?? null;
}

/** Each variant's root layer in a set's source, as `line:column` → variant name. */
export function variantRootNames(componentSource: string): Map<string, string> {
  return new Map(readSetVariants(componentSource).map(v => [`${v.root.line}:${v.root.column}`, v.name]));
}

function nextVariantName(taken: readonly string[]): string {
  for (let n = 2; ; n++) if (!taken.includes(`Variant${n}`)) return `Variant${n}`;
}

function splitFile(source: string): { frontmatter: string; body: string } {
  const fence = source.match(/^---\n([\s\S]*?)\n?---\n?/);
  return fence ? { frontmatter: fence[1], body: source.slice(fence[0].length) } : { frontmatter: '', body: source };
}

/** A plain component's source → a set with `Default` and one more variant. Pure. */
function makeSetSource(componentSource: string): { source: string; added: string } {
  const { frontmatter, body } = splitFile(componentSource);
  const own = frontmatter.split('\n').filter(line => line.trim() && line.trim() !== CLASS_PROP);
  if (/\b(?:interface|type)\s+Props\b|Astro\.props/.test(own.join('\n'))) {
    throw new Error('This component already has its own properties in code. Add its variants in the Source tab for now');
  }
  const root = body.trim();
  if (getElementSource(root, { file: '', line: 1, column: 1 }).endOffset !== root.length) {
    throw new Error('A set needs a component with one top layer. Group its layers first');
  }
  const added = 'Variant2';
  const head = [
    ...own,
    'interface Props {',
    `  variant?: 'Default' | '${added}';`,
    '  class?: string;',
    '}',
    "const { variant = 'Default', class: className } = Astro.props;",
  ].join('\n');
  return { source: `---\n${head}\n---\n{variant === 'Default' && ${root}}\n{variant === '${added}' && ${root}}\n`, added };
}

/** A set's source with a copy of the variant holding `from`, under a new value
 *  of its first property (`Variant2`, `Variant3`, …). Pure. */
function addVariantSource(componentSource: string, from: Record<string, string>): { source: string; added: string; values: Record<string, string> } {
  const [first] = readSetProperties(componentSource);
  const variant = readSetVariants(componentSource).find(v => Object.keys(v.values).every(name => v.values[name] === from[name]));
  if (!variant) throw new Error(`This set has no variant named ${Object.values(from).join(', ')}`);
  const added = nextVariantName(first.values);
  const element = getElementSource(componentSource, variant.root);
  if (componentSource[element.endOffset] !== '}') throw new Error('This variant is written in a form the editor does not add to. Add the variant in the Source tab');
  const end = element.endOffset + 1;
  const values = { ...variant.values, [first.name]: added };
  const withBranch = `${componentSource.slice(0, end)}\n{${testsText(Object.entries(values))}${element.source}}${componentSource.slice(end)}`;
  return { source: withUnionValue(withBranch, first.name, added), added, values };
}

export interface AddVariantPlanInput {
  pageFile: string;
  pageSource: string;
  componentName: string;
  componentPath: string;
  componentSource: string;
  /** The component's usage tag on the page: the variant being copied. */
  usage: SourceLocation;
  /** That usage as it renders: its place inside its parent, and its size. */
  rendered: { x: number; y: number; width: number; height: number };
}

export interface AddVariantPlan { added: string; files: DurableFileChange[] }

/**
 * Plan "Add variant". On a plain main component it makes the set (frame plus
 * `Default` and one copy), as Figma does; on a variant it adds a copy of that
 * variant below it and grows the frame. Pure.
 */
export function planAddVariant(input: AddVariantPlanInput): AddVariantPlan {
  const { pageFile, pageSource, componentName, componentPath, componentSource, usage, rendered } = input;
  if (!isComponentPageFile(pageFile)) throw new Error('Variants are added on a component page');
  if (!isComponentFile(componentPath)) throw new Error('That file is not a component');
  if (usage.file !== pageFile) throw new Error('Select the component on its component page to add a variant');
  const usageSpan = getElementSource(pageSource, usage);
  const usageTag = readOpeningTag(usageSpan.source, { file: '', line: 1, column: 1 });
  if (!usageTag.startsWith(`<${componentName}`)) throw new Error('Select the component itself to add a variant');
  const step = Math.round(rendered.height) + SET_GAP;
  const place = (x: number, y: number) => withOffset('', x, y);
  const indent = pageSource.slice(pageSource.lastIndexOf('\n', usageSpan.startOffset - 1) + 1, usageSpan.startOffset).match(/^\s*/)![0];
  // The section that holds the usage, when it sits in one: it grows by one variant.
  const frameAt = pageSource.lastIndexOf(`<div data-sq-set="${componentName}"`, usageSpan.startOffset);
  const growFrame = (pageAfter: string) => frameAt === -1 ? pageAfter
    : rewriteOpeningTag(pageAfter, { ...locationAt(pageAfter, frameAt), file: pageFile }, tag =>
      tag.replace(/\bh-\[(\d+)px\]/, (_, h: string) => `h-[${Number(h) + step}px]`));

  if (variantNames(componentSource).length === 0 && frameAt !== -1) {
    const made = makeSetSource(componentSource);
    const at = readOffset(literalClass(usageTag) ?? '');
    const x = at.x ?? Math.round(rendered.x), y = at.y ?? Math.round(rendered.y);
    const two = `<${componentName} variant="Default" class="${place(x, y)}" />\n${indent}<${componentName} variant="${made.added}" class="${place(x, y + step)}" />`;
    return {
      added: made.added,
      files: [
        { file: componentPath, beforeSource: componentSource, afterSource: made.source },
        { file: pageFile, beforeSource: pageSource, afterSource: growFrame(`${pageSource.slice(0, usageSpan.startOffset)}${two}${pageSource.slice(usageSpan.endOffset)}`) },
      ],
    };
  }

  // A usage with no section around it (a page made before sections): build the section.
  if (variantNames(componentSource).length === 0) {
    const made = makeSetSource(componentSource);
    const at = readOffset(splitPlace(literalClass(usageTag) ?? '').place);
    const frame = withOffset(`w-[${Math.round(rendered.width) + SET_GAP * 2}px] h-[${Math.round(rendered.height) * 2 + SET_GAP * 3}px]`,
      (at.x ?? Math.round(rendered.x)) - SET_GAP, (at.y ?? Math.round(rendered.y)) - SET_GAP);
    const set = [
      `<div data-sq-set="${componentName}" class="${frame}">`,
      `${indent}  <${componentName} variant="Default" class="${place(SET_GAP, SET_GAP)}" />`,
      `${indent}  <${componentName} variant="${made.added}" class="${place(SET_GAP, SET_GAP + step)}" />`,
      `${indent}</div>`,
    ].join('\n');
    return {
      added: made.added,
      files: [
        { file: componentPath, beforeSource: componentSource, afterSource: made.source },
        { file: pageFile, beforeSource: pageSource, afterSource: `${pageSource.slice(0, usageSpan.startOffset)}${set}${pageSource.slice(usageSpan.endOffset)}` },
      ],
    };
  }

  const from = readUsageValues(usageTag, readSetProperties(componentSource));
  if (!from) throw new Error('This variant gets its values from code. Add the variant in the Source tab');
  const next = addVariantSource(componentSource, from);
  const at = readOffset(literalClass(usageTag) ?? '');
  const values = Object.entries(next.values).map(([name, value]) => `${name}="${value}"`).join(' ');
  const copy = `<${componentName} ${values} class="${place(at.x ?? Math.round(rendered.x), (at.y ?? Math.round(rendered.y)) + step)}" />`;
  const pageAfter = growFrame(`${pageSource.slice(0, usageSpan.endOffset)}\n${indent}${copy}${pageSource.slice(usageSpan.endOffset)}`);
  return {
    added: next.added,
    files: [
      { file: componentPath, beforeSource: componentSource, afterSource: next.source },
      { file: pageFile, beforeSource: pageSource, afterSource: pageAfter },
    ],
  };
}

export interface AddVariantGesture extends Omit<AddVariantPlanInput, 'pageSource' | 'componentSource'> {
  projectId: string;
  snapshot?: MutationSnapshot;
}

/** The gesture: both files are ONE accepted revision, so one undo step. */
export async function addVariantOnComponentPage(
  args: AddVariantGesture,
): Promise<{ ok: true; added: string } | { ok: false; reason: string }> {
  try {
    // Planned inside the acceptance slot, as make component does: earlier edits
    // not on disk yet are included, and the scanned usage is mapped through them.
    const gesture = prepareSourceGesture(args.projectId);
    let plan!: AddVariantPlan;
    const accepted = await acceptFileChanges(`wc://${args.projectId}`, async () => {
      const [pageSource, componentSource] = await Promise.all([
        readProjectedSourceState(args.projectId, args.pageFile),
        readProjectedSourceState(args.projectId, args.componentPath),
      ]);
      if (pageSource === null || componentSource === null) throw new Error('That component has no file yet');
      plan = planAddVariant({ ...args, usage: await gesture.resolve(args.usage), pageSource, componentSource });
      return plan.files;
    }, undefined, () => {}, args.snapshot);
    void finishAcceptedFiles(accepted);
    return { ok: true, added: plan.added };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
