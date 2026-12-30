/**
 * Variant properties of a component set (plan 2026-12-20, decision 1: one typed
 * prop per property).
 *
 * A set is one component file whose variants are each their own markup, chosen
 * by one test per property:
 *
 *   {style === 'Primary' && size === 'Large' && <button …>…</button>}
 *
 * A property is a typed union prop in `Props` that the branches test, its
 * default is what the `Astro.props` line gives it, and a variant is one
 * top-level branch: its value per property, and the root layer it opens with.
 * Today's one prop sets are this form with one property named `variant`.
 *
 * The planners are pure. They return the changes for the component file and for
 * every file whose usage tags they rewrite, or no change and a plain reason.
 * Each gesture accepts its changes as ONE batch, so one undo step restores them.
 */
import type { SourceLocation } from '@/bridge/types';
import type { DurableFileChange } from './types';
import { getElementSource, readOpeningTag, setOrRemoveAttribute } from '@/vite-plugin/ast-updater';
import { PROPERTY_NAME, isReservedPropertyName } from './componentPropertyName';
import { propDefaults } from '@/core/manifest/parseManifest';
import { readTagProps } from '@/core/manifest/instanceProps';
import { maskSourceText } from '@/core/manifest/sourceText';
import { openingTagAttributes } from '../../../../preview-template/src/plugins/sq-image-fill.js';
import { placementsIn } from '@/utils/propOverrides';
// Not from vite-plugin/layoutPropEdit: that module pulls node:fs server code and crashes the editor on load.
import { DESTR_RE as PROPS_LINE } from '@/core/manifest/astroPropsLine';
import { locationAt, rewriteOpeningTag } from './componentPageLayout';
import { componentImporters } from './componentPage';
import { acceptFileChanges, finishAcceptedFiles } from './fileAcceptance';
import { readProjectedSourceState } from './projectedSource';
import { prepareSourceGesture } from './sourceGesture';
import { withIdentityMaps } from './sourceIdentity';
import type { MutationSnapshot } from '@/store/documentMutation';

type Test = [name: string, value: string];

/** `{a === 'x' && b === 'y' && ` — the tests of one branch, up to its root layer. */
const BRANCH = /\{((?:[A-Za-z][A-Za-z0-9]*\s*===\s*'[^']*'\s*&&\s*)+)(?=<)/g;
const TEST = /([A-Za-z][A-Za-z0-9]*)\s*===\s*'([^']*)'/g;
/** A typed union prop line, `  size?: 'Medium' | 'Large';`: indent, name, `?: `, union, `;` with its line end. */
const UNION_PROP = /^([ \t]*)([A-Za-z][A-Za-z0-9]*)(\??:[ \t]*)((?:'[^']*'[ \t]*\|[ \t]*)*'[^']*')([ \t]*;[ \t]*\n?)/gm;
const AT_START = { file: '', line: 1, column: 1 };

const quoted = (union: string) => [...union.matchAll(/'([^']*)'/g)].map(m => m[1]);
const unionText = (values: readonly string[]) => values.map(v => `'${v}'`).join(' | ');
/** A branch's tests as the set writes them: `a === 'x' && b === 'y' && `. */
export const testsText = (tests: ReadonlyArray<readonly [string, string]>) => tests.map(([name, value]) => `${name} === '${value}' && `).join('');

// Keep the initial label independent of editable values and preserve legacy sets.
export const VERSION_SET_MARKER = '// @sq-versions';

export interface SetProperty {
  displayName?: string;
  name: string;
  /** Its values, in the order the `Props` union lists them. */
  values: string[];
  /** What the `Astro.props` line gives it; the first value when it gives none. */
  defaultValue: string;
}

export interface SetVariant {
  /** Its values joined by ", ", in property order. */
  name: string;
  /** One value per property, in property order. */
  values: Record<string, string>;
  /** Where its root layer opens. */
  root: SourceLocation;
}

/** `start`: its `{`. `prefixEnd`: its root layer. `tests`: only what it tests, no defaults. */
export interface Branch { start: number; prefixEnd: number; tests: Test[] }

/** The top-level branches of a set's source. A test inside a variant's markup is
 *  markup, so the scan goes on after each root layer. */
export function branches(source: string): Branch[] {
  const out: Branch[] = [];
  const scan = new RegExp(BRANCH);
  let m: RegExpExecArray | null;
  while ((m = scan.exec(source))) {
    const prefixEnd = m.index + m[0].length;
    out.push({ start: m.index, prefixEnd, tests: [...m[1].matchAll(TEST)].map(t => [t[1], t[2]]) });
    try { scan.lastIndex = getElementSource(source, locationAt(source, prefixEnd)).endOffset; } catch { /* unreadable root: scan on after its tests */ }
  }
  return out;
}

/** A branch's value per property (an untested one holds its default); null when it tests anything else. */
function branchValues(tests: readonly Test[], properties: readonly SetProperty[]): Record<string, string> | null {
  if (tests.some(([name]) => !properties.some(p => p.name === name))) return null;
  return Object.fromEntries(properties.map(p => [p.name, tests.find(([name]) => name === p.name)?.[1] ?? p.defaultValue]));
}

/** The typed union props of a set's source that its branches test, in file order. */
export function readSetProperties(componentSource: string, scanned = branches(componentSource)): SetProperty[] {
  const defaults = propDefaults(componentSource);
  const tested = new Set(scanned.flatMap(b => b.tests.map(([name]) => name)));
  return [...componentSource.matchAll(UNION_PROP)].filter(m => tested.has(m[2])).map(m => {
    const values = quoted(m[4]);
    const alias = m[2] === 'variant' && componentSource.startsWith(`---\n${VERSION_SET_MARKER}\n`);
    return { ...(alias ? { displayName: 'Property 1' } : {}), name: m[2], values, defaultValue: String(defaults[m[2]] ?? values[0]) };
  });
}

/** Every variant of a set's source, in file order; empty when it is not a set. */
export function readSetVariants(componentSource: string): SetVariant[] {
  const scanned = branches(componentSource);
  const properties = readSetProperties(componentSource, scanned);
  return scanned.flatMap(b => {
    const values = branchValues(b.tests, properties);
    return values ? [{ name: properties.map(p => values[p.name]).join(', '), values, root: locationAt(componentSource, b.prefixEnd) }] : [];
  });
}

/** The value a usage tag gives each property: its literal attribute, else the
 *  default. Null when one comes from code or a spread. */
export function readUsageValues(tag: string, properties: readonly SetProperty[]): Record<string, string> | null {
  const props = readTagProps(tag, AT_START);
  if (props.spread || properties.some(p => props.code.has(p.name))) return null;
  return Object.fromEntries(properties.map(p => [p.name, String(props.values[p.name] ?? p.defaultValue)]));
}

/** Decision 5: each group of variants that hold the same values, for the panel to mark. */
export function variantCollisions(componentSource: string): SetVariant[][] {
  const groups = new Map<string, SetVariant[]>();
  for (const variant of readSetVariants(componentSource)) {
    const key = JSON.stringify(variant.values);
    const group = groups.get(key);
    if (group) group.push(variant);
    else groups.set(key, [variant]);
  }
  return [...groups.values()].filter(group => group.length > 1);
}

/**
 * Decision 6: the nearest variant that holds the picked value — the one that
 * keeps the most of the usage's other values, then the first in file order.
 * Null when no variant holds that value.
 */
export function nearestVariantWithValue(
  componentSource: string,
  current: Readonly<Record<string, string>>,
  property: string,
  value: string,
): Record<string, string> | null {
  const properties = readSetProperties(componentSource);
  const candidates = readSetVariants(componentSource).filter(v => v.values[property] === value);
  const kept = (v: SetVariant) => properties.filter(p => p.name !== property && v.values[p.name] === current[p.name]).length;
  return candidates.sort((a, b) => kept(b) - kept(a))[0]?.values ?? null;
}

// ── Source edits ────────────────────────────────────────────────────────────

/** The source with the `Props` line of `name` replaced by `edit(match)`; '' removes the line. */
function editUnion(source: string, name: string, edit: (m: RegExpMatchArray) => string): string {
  const m = [...source.matchAll(UNION_PROP)].find(line => line[2] === name);
  return m ? source.slice(0, m.index) + edit(m) + source.slice(m.index! + m[0].length) : source;
}

/** The union of `name` with `value` added at its end, when it does not hold it yet. */
export function withUnionValue(source: string, name: string, value: string): string {
  return editUnion(source, name, m => quoted(m[4]).includes(value) ? m[0] : `${m[1]}${m[2]}${m[3]}${unionText([...quoted(m[4]), value])}${m[5]}`);
}

/** `name`'s entry in the `const { … } = Astro.props` line, as offsets into the source. */
function propsEntry(source: string, name: string): { start: number; end: number } | null {
  const line = PROPS_LINE.exec(maskSourceText(source, true)); // strings blanked, offsets kept
  if (!line) return null;
  let at = line.index + line[0].indexOf('{') + 1;
  for (const part of line[1].split(',')) {
    const text = source.slice(at, at + part.length);
    if (/^[\w$]+/.exec(text.trimStart())?.[0] === name) return { start: at + text.length - text.trimStart().length, end: at + text.trimEnd().length };
    at += part.length + 1;
  }
  return null;
}

/** The source without that entry and the comma that joins it to its neighbour. */
function withoutEntry(source: string, entry: { start: number; end: number }): string {
  const before = source.slice(0, entry.start).trimEnd();
  if (before.endsWith(',')) return before.slice(0, -1) + source.slice(entry.end);
  return source.slice(0, entry.start) + source.slice(entry.end + (/^\s*,\s*/.exec(source.slice(entry.end))?.[0].length ?? 0));
}

/** The source with the `Astro.props` default of `property` moved from `from` to `to`, when it is `from`. */
function withDefault(source: string, property: string, from: string, to: string): string {
  const entry = propsEntry(source, property);
  return entry ? source.slice(0, entry.start) + source.slice(entry.start, entry.end).replace(`'${from}'`, () => `'${to}'`) + source.slice(entry.end) : source;
}

/** The source with each top-level branch's tests mapped. A branch whose tests
 *  stay keeps its bytes. */
function mapBranches(source: string, map: (tests: Test[], start: number) => Test[]): string {
  return branches(source).reduceRight((out, b) => {
    const next = testsText(map(b.tests, b.start));
    return next === testsText(b.tests) ? out : `${out.slice(0, b.start)}{${next}${out.slice(b.prefixEnd)}`;
  }, source);
}

/** A tag with attribute `from` renamed to `to` in place. */
function renameAttr(tag: string, from: string, to: string): string {
  const attr = openingTagAttributes(tag).attributes.find(a => a.name === from);
  return attr ? tag.slice(0, attr.start) + to + tag.slice(attr.start + from.length) : tag;
}

export interface SetFile { file: string; source: string }

/** A planner's answer: every file it changes, or no change and a plain reason. */
export interface SetPlan { files: DurableFileChange[]; reason?: string }

export interface PropertyPlanInput {
  componentPath: string;
  componentSource: string;
  /** Every file that imports the component, with its bytes (its component page included). */
  importers: readonly SetFile[];
}

/** The component change plus every importer whose usage tags `edit` rewrote. A
 *  tag that sets `prop` in code or by a spread stays as it is. */
function planFiles(input: PropertyPlanInput, componentAfter: string, prop: string, edit: (tag: string, value: string | undefined, at: SourceLocation) => string): SetPlan {
  const usages = (file: SetFile) => placementsIn(file.source, file.file, input.componentPath).reverse().reduce((source, at) =>
    rewriteOpeningTag(source, at, tag => {
      const props = readTagProps(tag, AT_START);
      if (props.spread || props.code.has(prop)) return tag;
      return edit(tag, props.values[prop] === undefined ? undefined : String(props.values[prop]), at);
    }), file.source);
  const changes = [
    { file: input.componentPath, beforeSource: input.componentSource, afterSource: componentAfter },
    ...input.importers.map(file => ({ file: file.file, beforeSource: file.source, afterSource: usages(file) })),
  ];
  return { files: changes.filter(change => change.afterSource !== change.beforeSource) };
}

// ── Validation (decision 2) ─────────────────────────────────────────────────

// The value sits in a JS string, a TS union and a quoted attribute; the house writer quotes only these safely (setUsageValue).
const BAD_VALUE = /['"\\{}&<>\r\n]/;

const refuse = (reason: string): SetPlan => ({ files: [], reason });

function nameReason(name: string, componentSource: string): string | null {
  if (!PROPERTY_NAME.test(name)) return 'A property name uses only letters and digits, and starts with a letter';
  if (isReservedPropertyName(name)) return `${name} is reserved. Pick another name`;
  const frontmatter = /^---\n([\s\S]*?)\n---/.exec(componentSource)?.[1] ?? '';
  if (new RegExp(`\\b${name}\\b`).test(maskSourceText(frontmatter, true))) return `This component already uses the name ${name}`;
  return null;
}

function valueReason(value: string): string | null {
  if (!value) return 'A value cannot be empty';
  if (BAD_VALUE.test(value)) return 'A value cannot hold quotes, braces, a backslash, &, <, > or a line break';
  return null;
}

// ── Planners ────────────────────────────────────────────────────────────────

/** 3.2 Rename a property: its `Props` line, its default, every branch test and
 *  the attribute on every usage tag in every importing file. Pure. */
export function planRenameProperty(input: PropertyPlanInput, from: string, to: string): SetPlan {
  to = to.trim();
  if (!readSetProperties(input.componentSource).some(p => p.name === from)) return refuse(`This set has no property named ${from}`);
  if (to === from) return { files: [] };
  const bad = nameReason(to, input.componentSource);
  if (bad) return refuse(bad);
  let component = editUnion(input.componentSource, from, m => `${m[1]}${to}${m[3]}${m[4]}${m[5]}`);
  const entry = propsEntry(component, from);
  if (entry) component = component.slice(0, entry.start) + to + component.slice(entry.start + from.length);
  component = mapBranches(component, tests => tests.map(([name, value]) => [name === from ? to : name, value]));
  return planFiles(input, component, from, tag => renameAttr(tag, from, to));
}

/** 3.2 Rename a value: the union member, the default when it was that value,
 *  every branch test for it and every usage tag that holds it. Pure. */
export function planRenamePropertyValue(input: PropertyPlanInput, property: string, from: string, to: string): SetPlan {
  to = to.trim();
  const found = readSetProperties(input.componentSource).find(p => p.name === property);
  if (!found) return refuse(`This set has no property named ${property}`);
  if (!found.values.includes(from)) return refuse(`${property} has no value named ${from}`);
  if (to === from) return { files: [] };
  const bad = valueReason(to) ?? (found.values.includes(to) ? `${property} already has a value named ${to}` : null);
  if (bad) return refuse(bad);
  let component = editUnion(input.componentSource, property, m => `${m[1]}${m[2]}${m[3]}${unionText(quoted(m[4]).map(v => v === from ? to : v))}${m[5]}`);
  component = withDefault(component, property, from, to);
  component = mapBranches(component, tests => tests.map(([name, value]) => [name, name === property && value === from ? to : value]));
  return planFiles(input, component, property, (tag, value) => value === from ? setOrRemoveAttribute(tag, property, to) : tag);
}

/** 3.3 "+": a typed prop with one value, that value as its default, and its test
 *  in every branch. Usage tags need no change: the default applies. Pure. */
export function planAddProperty(input: PropertyPlanInput, name: string, value: string): SetPlan {
  name = name.trim();
  value = value.trim();
  const last = readSetProperties(input.componentSource).pop();
  if (!last) return refuse('This component is not a set');
  const bad = nameReason(name, input.componentSource) ?? valueReason(value);
  if (bad) return refuse(bad);
  const entry = propsEntry(input.componentSource, last.name);
  if (!entry) return refuse('This set does not read its properties from Astro.props. Add the property in the Source tab');
  let component = `${input.componentSource.slice(0, entry.end)}, ${name} = '${value}'${input.componentSource.slice(entry.end)}`;
  component = editUnion(component, last.name, m => `${m[0]}${m[1]}${name}?: '${value}';\n`);
  component = mapBranches(component, tests => [...tests, [name, value]]);
  return { files: [{ file: input.componentPath, beforeSource: input.componentSource, afterSource: component }] };
}

/** 3.3 "−": the prop, its default, its test in every branch and its attribute on
 *  every usage tag. Every variant stays, colliding ones included (decision 5). Pure. */
export function planRemoveProperty(input: PropertyPlanInput, name: string): SetPlan {
  const properties = readSetProperties(input.componentSource);
  if (!properties.some(p => p.name === name)) return refuse(`This set has no property named ${name}`);
  if (properties.length === 1) return refuse('A set keeps at least one property');
  let component = editUnion(input.componentSource, name, () => '');
  const entry = propsEntry(component, name);
  if (entry) component = withoutEntry(component, entry);
  component = mapBranches(component, tests => tests.filter(([test]) => test !== name));
  return planFiles(input, component, name, tag => setOrRemoveAttribute(tag, name, ''));
}

export interface VariantPlanInput extends PropertyPlanInput {
  pageFile: string;
  /** The selected variant: its usage tag on the component page. */
  usage: SourceLocation;
}

/**
 * 3.4 A new value for one property of the selected variant: its branch test,
 * and every placed copy of it (usage tags in every importing file that resolve
 * to its old values) follow, as in Figma. A new value joins the union; an old
 * value no branch tests any more leaves it, taking the default along. Pure.
 */
export function planSetVariantValue(input: VariantPlanInput, property: string, value: string): SetPlan {
  value = value.trim();
  const { pageFile, componentSource, usage } = input;
  const scanned = branches(componentSource);
  const properties = readSetProperties(componentSource, scanned);
  if (!properties.some(p => p.name === property)) return refuse(`This set has no property named ${property}`);
  const bad = valueReason(value);
  if (bad) return refuse(bad);
  const page = input.importers.find(file => file.file === pageFile);
  const tag = page ? readOpeningTag(page.source, usage) : '';
  const selected = (at: SourceLocation, t: string) => at.file === pageFile && at.line === usage.line && t === tag;
  if (!page || !placementsIn(page.source, pageFile, input.componentPath).some(at => selected(at, readOpeningTag(page.source, at)))) {
    return refuse('Select a variant of this set to change its value');
  }
  const old = readUsageValues(tag, properties);
  if (!old) return refuse('This variant gets its values from code. Change it in the Source tab');
  if (old[property] === value) return { files: [] };
  const holds = (own: Record<string, string> | null) => !!own && properties.every(p => own[p.name] === old[p.name]);
  const holders = scanned.filter(b => holds(branchValues(b.tests, properties)));
  if (holders.length === 0) return refuse('This set has no markup for that variant');
  // With colliding variants the first one in file order changes; copies stay with the others.
  let component = mapBranches(componentSource, (tests, start) => start !== holders[0].start ? tests
    : tests.some(([name]) => name === property) ? tests.map(([name, v]) => [name, name === property ? value : v]) : [...tests, [property, value]]);
  const was = old[property];
  component = readSetVariants(component).some(v => v.values[property] === was) ? withUnionValue(component, property, value)
    : withDefault(editUnion(component, property, m => {
      const values = quoted(m[4]);
      return `${m[1]}${m[2]}${m[3]}${unionText(values.includes(value) ? values.filter(v => v !== was) : values.map(v => v === was ? value : v))}${m[5]}`;
    }), property, was, value);
  return planFiles(input, component, property, (t, _value, at) =>
    selected(at, t) || (holders.length === 1 && holds(readUsageValues(t, properties))) ? setOrRemoveAttribute(t, property, value) : t);
}

// ── Gestures: read, plan, ONE acceptFileChanges, so one undo step ──────────

type GestureResult = { ok: true } | { ok: false; reason: string };

export interface SetGestureArgs {
  projectId: string;
  /** The project folder — the import graph lives on disk, not in the doc. */
  projectPath: string;
  componentPath: string;
  snapshot?: MutationSnapshot;
}

export interface VariantGestureArgs extends SetGestureArgs {
  pageFile: string;
  usage: SourceLocation;
}

async function readSource(projectId: string, file: string): Promise<string> {
  const source = await readProjectedSourceState(projectId, file);
  if (source === null) throw new Error(`Could not read ${file}`);
  return source;
}

async function runGesture(projectId: string, snapshot: MutationSnapshot | undefined, plan: () => Promise<SetPlan>): Promise<GestureResult> {
  try {
    // Planned inside the acceptance slot, as make component does: earlier edits not on disk yet are included.
    let reason: string | undefined;
    void finishAcceptedFiles(await acceptFileChanges(`wc://${projectId}`, async () => {
      const planned = await plan();
      reason = planned.reason;
      return withIdentityMaps(planned.files);
    }, undefined, () => {}, snapshot, { shifts: 'gesture' }));
    return reason ? { ok: false, reason } : { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** The set's component and every file that imports it, as the planners read them. */
async function readSet(args: SetGestureArgs): Promise<PropertyPlanInput> {
  const [componentSource, files] = await Promise.all([readSource(args.projectId, args.componentPath), componentImporters(args.projectPath, args.componentPath)]);
  const importers = await Promise.all(files.map(async file => ({ file, source: await readSource(args.projectId, file) })));
  return { componentPath: args.componentPath, componentSource, importers };
}

/** A property planner as a gesture on the set and every file that imports it. */
const onSet = <A extends string[]>(plan: (input: PropertyPlanInput, ...rest: A) => SetPlan) =>
  (args: SetGestureArgs, ...rest: A) => runGesture(args.projectId, args.snapshot, async () => plan(await readSet(args), ...rest));

export const renamePropertyOnSet = onSet(planRenameProperty);
export const renamePropertyValueOnSet = onSet(planRenamePropertyValue);
export const addPropertyOnSet = onSet(planAddProperty);
export const removePropertyOnSet = onSet(planRemoveProperty);

export const setVariantValueOnComponentPage = (args: VariantGestureArgs, property: string, value: string) => {
  const gesture = prepareSourceGesture(args.projectId); // maps the scanned usage through edits not on disk yet
  return runGesture(args.projectId, args.snapshot, async () =>
    planSetVariantValue({ ...await readSet(args), pageFile: args.pageFile, usage: await gesture.resolve(args.usage) }, property, value));
};
