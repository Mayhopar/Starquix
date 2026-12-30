/**
 * Component sets (owner, 2026-12-19: as in Figma).
 *
 * A set is ONE component file whose variants are each their own markup, chosen
 * by the typed `variant` prop:
 *
 *   {variant === 'Version1' && <button class:list={["…", className]}>…</button>}
 *   {variant === 'Version2' && <button class:list={["…", className]}>…</button>}
 *
 * so every layer of every variant is an ordinary authored element the existing
 * writers edit, and a variant may differ in structure as well as in classes.
 * A set with several properties tests each one in each branch
 * (componentSetProperties.ts); `variant` is then one property among them.
 * On its component page the set is a frame (`data-sq-set`) that holds only the
 * variants, each placed by its own usage tag.
 */
import type { SourceLocation } from '@/bridge/types';
import type { DurableFileChange, SourceIdentityMap } from './types';
import { applySplices, scanTags, splitFrontmatter, type Splice } from '@/store/seo/astroScan';
import { identityMapOf } from '@/utils/propOverrides';
import { createSourceIdentityMap } from '@/vite-plugin/source-transform-identity';
import { getElementSource } from '@/vite-plugin/ast-updater';
import { isComponentFile, isComponentPageFile } from '@/utils/componentPages';
import { CLASS_PROP, locationAt, SET_GAP, readOffset, withOffset } from './componentPageLayout';
import { rewrite } from './componentPage';
import { acceptFileChanges, finishAcceptedFiles } from './fileAcceptance';
import { readProjectedSourceState } from './projectedSource';
import { prepareSourceGesture } from './sourceGesture';
import { VERSION_SET_MARKER, readSetProperties, readSetVariants, readUsageValues, testsText, withUnionValue } from './componentSetProperties';
import type { MutationSnapshot } from '@/store/documentMutation';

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

function nextVariantName(taken: readonly string[], versioned: boolean): string {
  const prefix = versioned ? 'Version' : 'Variant';
  for (let n = 2; ; n++) if (!taken.includes(`${prefix}${n}`)) return `${prefix}${n}`;
}

/** `identityMaps`: the layers there were are still the same ones. */
interface SetSource { source: string; added: string; identityMaps: SourceIdentityMap[] }

/** A plain component's source → a set with `Version1` and one more variant. Pure. */
function makeSetSource(componentSource: string): SetSource {
  const fence = splitFrontmatter(componentSource);
  const frontmatter = fence?.code ?? '';
  const body = componentSource.slice(fence?.templateStart ?? 0);
  const own = frontmatter.split('\n').filter(line => line.trim() && line.trim() !== CLASS_PROP);
  // A main may already have Boolean or Text fields created by the editor.
  // Extend only our own scaffold and keep refusing arbitrary authored Props.
  const editable = /^\/\/ @sq-props\ninterface Props \{$/m.test(frontmatter)
    && /^const \{ .*class: className \} = Astro\.props;$/m.test(frontmatter)
    && !/^\s*variant\??:/m.test(frontmatter);
  if (!editable && /\b(?:interface|type)\s+Props\b|Astro\.props/.test(own.join('\n'))) {
    throw new Error('This component already has its own properties in code. Add its variants in the Source tab for now');
  }
  const root = body.trim();
  if (getElementSource(root, { file: '', line: 1, column: 1 }).endOffset !== root.length) {
    throw new Error('A set needs a component with one top layer. Group its layers first');
  }
  const added = 'Version2';
  const head = editable ? frontmatter
    .replace('// @sq-props\ninterface Props {', "interface Props {\n  variant?: 'Version1' | 'Version2';")
    .replace(/^const \{ (?=.*class: className \} = Astro\.props;$)/m, "const { variant = 'Version1', ")
    : [
    ...own,
    'interface Props {',
    `  variant?: 'Version1' | '${added}';`,
    '  class?: string;',
    '}',
    "const { variant = 'Version1', class: className } = Astro.props;",
  ].join('\n');
  const source = `---\n${VERSION_SET_MARKER}\n${head}\n---\n{variant === 'Version1' && ${root}}\n{variant === '${added}' && ${root}}\n`;
  return { source, added, identityMaps: [createSourceIdentityMap(componentSource, source,
    [{ beforeStart: componentSource.lastIndexOf(root), afterStart: source.indexOf(root, splitFrontmatter(source)!.templateStart), length: root.length }])] };
}

/** A set's source with a copy of the variant holding `from`, under a new value
 *  of its first property (`Variant2`, `Variant3`, …). Pure. */
function addVariantSource(componentSource: string, from: Record<string, string>): SetSource {
  const [first] = readSetProperties(componentSource);
  const variant = readSetVariants(componentSource).find(v => Object.keys(v.values).every(name => v.values[name] === from[name]));
  if (!variant) throw new Error(`This set has no variant named ${Object.values(from).join(', ')}`);
  const added = nextVariantName(first.values, componentSource.startsWith(`---\n${VERSION_SET_MARKER}\n`));
  const element = getElementSource(componentSource, variant.root);
  if (componentSource[element.endOffset] !== '}') throw new Error('This variant is written in a form the editor does not add to. Add the variant in the Source tab');
  const end = element.endOffset + 1;
  const values = { ...variant.values, [first.name]: added };
  const withBranch = `${componentSource.slice(0, end)}\n{${testsText(Object.entries(values))}${element.source}}${componentSource.slice(end)}`;
  const source = withUnionValue(withBranch, first.name, added);
  return { source, added, identityMaps: [identityMapOf(componentSource, withBranch), identityMapOf(withBranch, source)] };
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

export interface AddVariantPlan { added: string; addedUsage: SourceLocation; files: DurableFileChange[] }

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
  // The AST updater normalizes CRLF offsets. Never apply them to the original bytes.
  if (pageSource.includes('\r\n') || componentSource.includes('\r\n')) throw new Error('Convert the page and component to LF before adding variants');
  const span = getElementSource(pageSource, usage);
  const tags = scanTags(pageSource, splitFrontmatter(pageSource)?.templateStart);
  const tag = tags.find(t => t.start === span.startOffset && t.name === componentName);
  if (!tag || (tag.selfClosing ? tag.openEnd : tag.close?.end) !== span.endOffset) {
    throw new Error('Select the component itself to add a variant');
  }
  const properties = readSetProperties(componentSource);
  const first = !properties.length;
  const key = properties[0]?.name ?? 'variant';
  const attr = tag.attrs.find(a => a.name === key);
  const classes = tag.attrs.find(a => a.name === 'class');
  const quoted = (a: typeof classes) => a?.kind === 'quoted' && /["']/.test(pageSource[a.end - 1]);
  if (tag.attrs.some(a => a.kind === 'spread' || a.name === 'class:list' || a.name === 'className')
    || new Set(tag.attrs.map(a => a.name)).size !== tag.attrs.length
    || (classes && !quoted(classes)) || (attr && (first || !quoted(attr)))) {
    throw new Error('This placement has conflicting or dynamic attributes. Add the variant in the Source tab');
  }

  // Clone the entire usage, including slot content and overrides. Only edit the
  // selected variant axis and positioning, using offsets relative to the copy.
  const copy = (value: string, x: number, y: number) => {
    const edits: Splice[] = [];
    let extra = '';
    for (const [field, name, text] of [[attr, key, value], [classes, 'class', withOffset(classes?.value ?? '', x, y)]] as const) {
      if (field) {
        const end = field.end - tag.start - 1;
        edits.push({ start: end - field.value.length, end, text });
      } else extra += ` ${name}="${text}"`;
    }
    const at = componentName.length + 1;
    return applySplices(span.source, [...edits, { start: at, end: at, text: extra }]);
  };
  const step = Math.round(rendered.height) + SET_GAP;
  const at = readOffset(classes?.value ?? '');
  const x = at.x ?? Math.round(rendered.x), y = at.y ?? Math.round(rendered.y);
  const indent = pageSource.slice(pageSource.lastIndexOf('\n', tag.start - 1) + 1, tag.start).match(/^\s*/)![0];
  const parent = tags[tag.parent];
  const framed = parent?.attrs.some(a => a.name === 'data-sq-set' && a.kind === 'quoted' && a.value === componentName);
  const addedLocation = (source: string, value: string): SourceLocation => {
    const addedTag = scanTags(source, splitFrontmatter(source)?.templateStart).find(t =>
      t.name === componentName && t.attrs.some(a => a.name === key && a.value === value));
    if (!addedTag) throw new Error('Could not locate the added variant');
    return { ...locationAt(source, addedTag.start), file: pageFile };
  };
  const edits: Splice[] = [];
  if (framed) {
    const frameClass = parent.attrs.find(a => a.name === 'class' && a.kind === 'quoted');
    if (frameClass) edits.push({ ...frameClass, text: pageSource.slice(frameClass.start, frameClass.end)
      .replace(/\bh-\[(\d+)px\]/, (_, h: string) => `h-[${Number(h) + step}px]`) });
  }

  if (first) {
    const made = makeSetSource(componentSource);
    const frame = withOffset(`w-[${Math.round(rendered.width) + SET_GAP * 2}px] h-[${Math.round(rendered.height) * 2 + SET_GAP * 3}px]`,
      x - SET_GAP, y - SET_GAP);
    const own = framed ? copy('Version1', x, y) : copy('Version1', SET_GAP, SET_GAP);
    const text = framed
      ? `${own}\n${indent}${copy(made.added, x, y + step)}`
      : [
        `<div data-sq-set="${componentName}" class="${frame}">`,
        `${indent}  ${own}`,
        `${indent}  ${copy(made.added, SET_GAP, SET_GAP + step)}`,
        `${indent}</div>`,
      ].join('\n');
    const board: Splice = { start: tag.start, end: span.endOffset, text };
    const { text: pageAfter, spans, usageAt } = rewrite(pageSource, [...edits, board], board);
    // The tag that stood there goes on as the first variant, with all its slot holds.
    const ownAt = usageAt + text.indexOf(own), held = span.endOffset - tag.openEnd;
    const kept = [...spans.filter(s => s.beforeStart !== tag.start), { beforeStart: tag.start, afterStart: ownAt, length: 1 },
      { beforeStart: tag.openEnd, afterStart: ownAt + own.length - held, length: held }];
    return {
      added: made.added,
      addedUsage: addedLocation(pageAfter, made.added),
      files: [
        { file: componentPath, beforeSource: componentSource, afterSource: made.source, identityMaps: made.identityMaps },
        { file: pageFile, beforeSource: pageSource, afterSource: pageAfter, identityMaps: [createSourceIdentityMap(pageSource, pageAfter, kept)] },
      ],
    };
  }

  const from = readUsageValues(pageSource.slice(tag.start, tag.openEnd), properties);
  if (!from) throw new Error('This variant gets its values from code. Add the variant in the Source tab');
  const next = addVariantSource(componentSource, from);
  edits.push({ start: span.endOffset, end: span.endOffset, text: `\n${indent}${copy(next.added, x, y + step)}` });
  const { text: pageAfter, spans } = rewrite(pageSource, edits);
  return {
    added: next.added,
    addedUsage: addedLocation(pageAfter, next.added),
    files: [
      { file: componentPath, beforeSource: componentSource, afterSource: next.source, identityMaps: next.identityMaps },
      { file: pageFile, beforeSource: pageSource, afterSource: pageAfter, identityMaps: [createSourceIdentityMap(pageSource, pageAfter, spans)] },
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
): Promise<{ ok: true; added: string; addedUsage: SourceLocation } | { ok: false; reason: string }> {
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
    }, undefined, () => {}, args.snapshot, { shifts: 'gesture' });
    void finishAcceptedFiles(accepted);
    return { ok: true, added: plan.added, addedUsage: plan.addedUsage };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
