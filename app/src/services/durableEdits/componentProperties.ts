/** Typed, bindable component properties. All offsets refer to the unmodified
 * projected file, including its original line endings. */
import type { SourceLocation } from '@/bridge/types';
import { DESTR_RE } from '@/core/manifest/astroPropsLine';
import { PROPERTY_NAME, isReservedPropertyName } from './componentPropertyName';
import { isHidden } from '@/core/manifest/parseManifest';
import { maskSourceText } from '@/core/manifest/sourceText';
import { isComponentFile } from '@/utils/componentPages';
import { resolveImportPath } from '@/utils/blogBinding';
import {
  applySplices as apply, isRawText, jsStringValue, removeAttr, scanTemplate, splitFrontmatter, splitTopLevel,
  type Splice as Edit, type Tag,
} from '@/store/seo/astroScan';
import { encodeInnerHtmlEntities, escapeAstroBraces } from '../../../../preview-template/src/plugins/sq-prop-fallback.js';
import { astroImportPaths } from '../../../../preview-template/src/plugins/sq-component-imports.js';
import { expressionOwnership, templateStartOffset } from '../../../../preview-template/src/plugins/sq-expression-ownership.js';
import { localFetch } from '@/utils/sqLocalBase';
import { TextNode } from 'node-html-parser';
import type { PropertyPlanInput, SetGestureArgs, SetPlan } from './componentSetProperties';
import { acceptFileChanges, finishAcceptedFiles } from './fileAcceptance';
import { projectedSourceFiles, readProjectedSourceState } from './projectedSource';
import { prepareSourceGesture } from './sourceGesture';

const insert = (at: number, text: string): Edit => ({ start: at, end: at, text });
const cut = (start: number, end: number): Edit => ({ start, end, text: '' });

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
function plan(input: PropertyPlanInput, edit: () => string, usage?: (source: string, file: string) => string): SetPlan {
  try {
    if (!isComponentFile(input.componentPath)) throw new Error('Select a component to change its properties');
    const files = [{ file: input.componentPath, beforeSource: input.componentSource, afterSource: edit() }];
    if (usage) for (const { file, source } of input.importers) {
      files.push({ file, beforeSource: source, afterSource: usage(source, file) });
    }
    return { files: files.filter(f => f.beforeSource !== f.afterSource) };
  } catch (error) {
    return { files: [], reason: message(error) };
  }
}

// Find declarations in masked code. Split the original destructuring at
// top-level commas to keep literal values and exact splice offsets.
function header(source: string) {
  const nl = source.includes('\r\n') ? '\r\n' : '\n';
  const end = templateStartOffset(source);
  if (!end && /^---\s/.test(source)) throw new Error('Close the frontmatter before editing properties');
  const head = source.slice(0, end);
  const code = maskSourceText(head, true);
  const props = /\b(?:interface\s+Props|type\s+Props\s*=)\s*\{([^{}]*)\}/.exec(code);
  const line = DESTR_RE.exec(code);
  const brace = line ? line.index + line[0].indexOf('{') + 1 : 0;
  const entries = splitTopLevel(head.slice(brace, brace + (line?.[1].length ?? 0))).map(([raw, offset]) => {
    const pos = brace + offset;
    const start = pos + raw.length - raw.trimStart().length;
    return { start, end: pos + raw.trimEnd().length, raw: raw.trim() };
  });
  return { nl, end, head, code, props, line, brace, entries };
}

export type ComponentProperty =
  | { name: string; kind: 'boolean'; defaultValue: boolean }
  | { name: string; kind: 'text'; defaultValue: string };

function properties(source: string) {
  const { props, entries, head, nl } = header(source);
  if (!props) return [];
  const start = props.index + props[0].indexOf('{') + 1;
  const result = [];
  for (const m of props[1].matchAll(/^[ \t]*([A-Za-z][A-Za-z0-9]*)\??:[ \t]*(boolean|string)[ \t]*;[ \t]*(?:\r?\n|$)/gm)) {
    const name = m[1];
    if (isHidden(name)) continue;
    const entry = entries.find(e => new RegExp('^' + name + '\\s*=').test(e.raw));
    if (!entry) continue;
    const raw = entry.raw.slice(entry.raw.indexOf('=') + 1).trim();
    const value = m[2] === 'string' ? jsStringValue(raw) : /^(true|false)$/.test(raw) ? raw === 'true' : null;
    if (value === null) continue;
    const at = start + m.index!;
    if (head.slice(at, at + m[0].length) !== m[0]) continue;
    const property: ComponentProperty = typeof value === 'string'
      ? { kind: 'text', name, defaultValue: value }
      : { kind: 'boolean', name, defaultValue: value };
    const seed = '  // @sq-text-default' + nl;
    const seeded = head.slice(0, at).endsWith(seed);
    result.push({ property, declaration: cut(at, at + m[0].length), entry, seed, seeded,
      literal: cut(entry.end - raw.length, entry.end) });
  }
  return result;
}

export function readComponentProperties(source: string): ComponentProperty[] {
  try { return properties(source).map(p => p.property); } catch { return []; }
}

function lookup(source: string, name: string, kind?: ComponentProperty['kind']) {
  const found = properties(source).find(p => p.property.name === name && (!kind || p.property.kind === kind));
  if (!found) throw new Error('This component has no editable ' + (kind ? kind + ' ' : '') + 'property named ' + name);
  return found;
}

function checkName(name: string, code: string) {
  if (!PROPERTY_NAME.test(name)) throw new Error('Use letters and digits, starting with a letter');
  if (isReservedPropertyName(name) || name === 'Astro' || name === 'Props' || name in Object.prototype) throw new Error(name + ' is reserved. Pick another name');
  if (new RegExp('\\b' + name + '\\b').test(code)) throw new Error('This component already uses the name ' + name);
}

function literal(value: string | boolean) {
  if (typeof value === 'boolean') return String(value);
  const escaped = JSON.stringify(value).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'");
  return "'" + escaped + "'";
}

function add(source: string, name: string, value: boolean | string) {
  const { code, nl, head, props, line, entries, brace } = header(source);
  checkName(name, code);
  const field = '  ' + name + '?: ' + typeof value + ';' + nl;
  const entry = name + ' = ' + literal(value);
  const edits: Edit[] = [];
  const unsupported = new Error('This component reads its properties in code. Add the property in the Source tab');
  const end = head.lastIndexOf('---');
  if (props) {
    const close = props.index + props[0].length - 1;
    if (source[close - 1] !== '\n') throw unsupported;
    edits.push(insert(close, field));
  } else {
    if (/\bProps\b/.test(code) || entries.some(e => !/^class\s*:\s*className$/.test(e.raw))) throw unsupported;
    // Mark only scaffolding we own, so removing the last field never deletes
    // an author's original empty interface, class declaration or fences.
    const scaffold = [head ? '// @sq-props' : '// @sq-props standalone', 'interface Props {',
      ...(entries.length ? ['  class?: string;'] : []), field + '}', ''].join(nl);
    edits.push(insert(line?.index ?? Math.max(end, 0), scaffold));
  }
  if (line) {
    if (!entries.length) throw unsupported;
    edits.push(insert(brace, ' ' + entry + ','));
  } else {
    if (/\bAstro\s*\.\s*props\b/.test(code)) throw unsupported;
    const declaration = 'const { ' + entry + ' } = Astro.props;' + nl;
    if (!head) return '---' + nl + edits[0].text + declaration + '---' + nl + source;
    // When both declarations are new, they share the same insertion point.
    if (!props) edits[0].text += declaration;
    else edits.push(insert(end, declaration));
  }
  return apply(source, edits);
}

function removeDeclaration(source: string, found: ReturnType<typeof lookup>) {
  const { declaration, entry } = found;
  const { entries, line, brace, nl } = header(source);
  const edits = [cut(declaration.start - (found.seeded ? found.seed.length : 0), declaration.end)];
  const index = entries.findIndex(e => e.start === entry.start);
  if (index > 0) edits.push(cut(entries[index - 1].end, entry.end));
  else if (entries.length > 1) edits.push(cut(brace, source.indexOf(',', entry.end) + 1));
  else {
    const end = line!.index + line![0].length;
    edits.push(cut(line!.index, end + /^;?(?:\r?\n)?/.exec(source.slice(end))![0].length));
  }
  let next = apply(source, edits);
  const { head, code, props } = header(next);
  if (props) {
    const marker = head.slice(0, props.index).match(/\/\/ @sq-props( standalone)?\r?\n$/);
    const shell = 'interface Props {' + nl + (props[1].includes('class') ? '  class?: string;' + nl : '') + '}' + nl;
    if (marker && head.startsWith(shell, props.index)) {
      next = apply(next, [cut(marker.index!, props.index + shell.length)]);
      const empty = '---' + nl + '---' + nl;
      if (marker[1] && next.startsWith(empty)) next = next.slice(empty.length);
    }
  }
  if (new RegExp('\\b' + found.property.name + '\\b').test(code)) throw new Error('This property is used in code. Edit it in the Source tab');
  return next;
}

// Use the shared scanner's byte spans, including tags inside Astro guards.
// A child can inherit its parent's expression. Only an immediate guard owns
// the layer, so children of a variant remain independently bindable.
function editableTemplate(source: string) {
  const scan = scanTemplate(source, templateStartOffset(source));
  if (!scan.complete) throw new Error('Cannot safely identify all layers. Check the template in the Source tab');
  return scan;
}

function extent(tag: Tag) {
  if (!tag.close && !tag.selfClosing && !/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(tag.name)) {
    throw new Error('Close the layer before binding it');
  }
  return { start: tag.start, end: tag.close?.end ?? tag.openEnd, tag: tag.name };
}

function offset(source: string, location: SourceLocation) {
  if (location.line < 1 || location.column < 1) return -1;
  let pos = 0;
  for (let i = 1; i < location.line; i++) {
    pos = source.indexOf('\n', pos) + 1;
    if (!pos) return -1;
  }
  const at = pos + location.column - 1;
  return source.slice(pos, at).includes('\n') ? -1 : at;
}

function selected(source: string, location: SourceLocation, file = location.file) {
  const pos = offset(source, location);
  const layer = editableTemplate(source).tags.find(t => t.start === pos);
  if (!layer || (location.file && location.file !== file)) throw new Error('Select the layer in this component again');
  return layer;
}

function guard(source: string, layer: Tag) {
  if (!layer.expr) return null;
  const { start, end } = layer.expr;
  const prefix = /^\{\s*([A-Za-z][A-Za-z0-9]*)\s*&&\s*$/.exec(source.slice(start, layer.start));
  if (!prefix) return null;
  const close = extent(layer).end;
  if (!/^\s*\}$/.test(source.slice(close, end))) return null;
  return { name: prefix[1], edits: [cut(start, layer.start), cut(close, end)] };
}

export function readBooleanBinding(source: string, location: SourceLocation): string | null {
  try { return guard(source, selected(source, location))?.name ?? null; } catch { return null; }
}

export function planAddBooleanProperty(input: PropertyPlanInput, name: string, value = true) {
  return plan(input, () => add(input.componentSource, name.trim(), value));
}

export function planBindBoolean(input: PropertyPlanInput, location: SourceLocation, name: string, create = false) {
  return plan(input, () => {
    const source = input.componentSource;
    const layer = extent(selected(source, location, input.componentPath));
    if (expressionOwnership(source, layer)) throw new Error('This layer is already wrapped. Detach its property first');
    if (!create) lookup(source, name, 'boolean');
    const bound = apply(source, [insert(layer.start, '{' + name + ' && '), insert(layer.end, '}')]);
    return create ? add(bound, name, true) : bound;
  });
}

export function planUnbindBoolean(input: PropertyPlanInput, location: SourceLocation) {
  return plan(input, () => {
    const source = input.componentSource;
    const binding = guard(source, selected(source, location, input.componentPath));
    if (!binding) throw new Error('This layer has no boolean binding');
    lookup(source, binding.name, 'boolean');
    return apply(source, binding.edits);
  });
}

// Text defaults are JS strings. Detaching emits escaped Astro text, never
// executable markup. Track an adopted empty default until its final detach.
const textLiteral = (value: string) => escapeAstroBraces(encodeInnerHtmlEntities(value));
const textName = (content: string) => /^\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}$/.exec(content)?.[1] ?? null;
function contentOf(source: string, location: SourceLocation, file?: string) {
  const layer = selected(source, location, file);
  if (!layer.close || isRawText(layer) || layer.attrs.some(a => /^(set:html|set:text)$/.test(a.name))) {
    throw new Error('Select a layer containing plain text');
  }
  return { start: layer.openEnd, end: layer.close.start, text: source.slice(layer.openEnd, layer.close.start) };
}

export function readTextBinding(source: string, location: SourceLocation): string | null {
  try { return textName(contentOf(source, location).text); } catch { return null; }
}

export function planAddTextProperty(input: PropertyPlanInput, name: string, value = '') {
  return plan(input, () => add(input.componentSource, name.trim(), value));
}

export function planBindText(input: PropertyPlanInput, location: SourceLocation, name: string, create = false) {
  return plan(input, () => {
    const source = input.componentSource;
    const content = contentOf(source, location, input.componentPath);
    if (/[<{]/.test(content.text)) throw new Error('Select plain text without child layers or expressions');
    // Decode the full HTML character reference table once, without parsing markup.
    const value = new TextNode(content.text).text;
    const edits = [{ ...content, text: '{' + name + '}' }];
    if (create) return add(apply(source, edits), name, value);
    const found = lookup(source, name, 'text');
    if (found.property.defaultValue === '' && value) {
      edits.push({ ...found.literal, text: literal(value) }, insert(found.declaration.start, found.seed));
    }
    return apply(source, edits);
  });
}

function clearSeed(found: ReturnType<typeof lookup>) {
  return cut(found.declaration.start - found.seed.length, found.declaration.start);
}

export function planUnbindText(input: PropertyPlanInput, location: SourceLocation) {
  return plan(input, () => {
    const source = input.componentSource;
    const content = contentOf(source, location, input.componentPath);
    const name = textName(content.text);
    if (!name) throw new Error('This layer has no text binding');
    const found = lookup(source, name, 'text');
    const edits = [{ ...content, text: textLiteral(String(found.property.defaultValue)) }];
    if (found.seeded && bindingEdits(source, found.property).length === 1) {
      edits.push(clearSeed(found), { ...found.literal, text: "''" });
    }
    return apply(source, edits);
  });
}

/** Only simple guards and text expressions belong to this editor. Refuse
 * removal/rename if another expression would lose its local variable. */
function bindingEdits(source: string, property: ComponentProperty, rename?: string) {
  const { tags, code } = editableTemplate(source);
  const edits: Edit[] = [];
  const mentions = new RegExp('\\b' + property.name + '\\b');
  function check(code: string) {
    if (mentions.test(maskSourceText(code, true))) throw new Error('This property is used in code. Edit it in the Source tab');
  }
  const guards = new Set<number>();
  for (const tag of tags) {
    for (const attr of tag.attrs) {
      if (attr.kind !== 'quoted' && attr.kind !== 'empty') check(attr.value);
    }
    if (property.kind !== 'boolean' || !tag.expr || guards.has(tag.expr.start)) continue;
    const binding = guard(source, tag);
    if (binding?.name !== property.name) continue;
    const { start } = tag.expr;
    guards.add(start);
    if (rename) edits.push({ start, end: tag.start, text: source.slice(start, tag.start).replace(property.name, rename) });
    else edits.push(...binding.edits);
  }

  // The same scan owns both tag and expression boundaries. A comment or
  // brace in a raw example must not hide a later real binding.
  for (const { start, end } of code) {
    if (guards.has(start)) continue;
    const expression = source.slice(start, end);
    if (property.kind === 'text' && textName(expression) === property.name) {
      edits.push({ start, end, text: rename ? '{' + rename + '}' : textLiteral(property.defaultValue) });
    } else check(expression);
  }
  return edits;
}

// A detached layer no longer has the component's Astro.props in scope.
// Keep the original file intact for other instances and resolve only the copy.
export function inlineComponentBindings(source: string, usage: Tag): string {
  const fields = properties(source);
  const { head, entries, line } = header(source);
  const unsupported = new Error('This component gets its properties from code. Detach it in the Source tab');
  // The property list used by the panel silently skips nonliteral defaults.
  // Detach discards the entire header, so account for every declaration first.
  const known = new Set(fields.map(f => f.entry.start));
  if (known.size !== fields.length || entries.some(e => !known.has(e.start) && !/^class\s*:\s*className$/.test(e.raw))) {
    throw unsupported;
  }
  const declarations = fields.map(f => f.declaration);
  if (line) {
    const end = line.index + line[0].length;
    declarations.push(cut(line.index, end + (head[end] === ';' ? 1 : 0)));
  }
  if (head) {
    const remaining = splitFrontmatter(apply(head, declarations))?.code
      .replace(/^[ \t]*\/\/ @sq-(?:props(?: standalone)?|text-default)\r?$/gm, '').trim();
    if (remaining === undefined || (remaining && !/^interface\s+Props\s*\{\s*(?:class\??:\s*string;\s*)?\}$/.test(remaining))) {
      throw unsupported;
    }
  }

  const names = new Set(fields.map(f => f.property.name));
  if (!usage.selfClosing || new Set(usage.attrs.map(a => a.name)).size !== usage.attrs.length
    || usage.attrs.some(a => a.name === 'class' ? a.kind !== 'quoted' : !names.has(a.name))) throw unsupported;
  const edits = fields.flatMap(({ property }) => {
    const attr = usage.attrs.find(a => a.name === property.name);
    let value: string | boolean | null = property.defaultValue;
    if (attr) {
      if (attr.kind === 'quoted') value = new TextNode(attr.value).text;
      else if (attr.kind === 'empty') value = true;
      else if (attr.kind === 'expression') {
        const expression = attr.value.trim();
        value = /^(true|false)$/.test(expression) ? expression === 'true' : jsStringValue(expression);
      } else throw unsupported;
    }
    if (typeof value !== typeof property.defaultValue) throw unsupported;
    if (property.kind === 'text' && typeof value === 'string') {
      return bindingEdits(source, { ...property, defaultValue: value });
    }
    // A false guard must stay hidden even after the declaration is gone.
    return bindingEdits(source, property, value === false ? 'false' : undefined);
  });
  return apply(source, edits);
}

/** A path may be used by a second alias, side-effect import, dynamic import
 * or query even if there is no corresponding component tag. Err on the side
 * of retaining a file for an ambiguous path in the page or projected edits. */
export function mayReferenceComponent(source: string, component: string) {
  const name = component.split('/').pop()!.toLowerCase();
  for (const path of astroImportPaths(source)) {
    if (path.split('/').pop()!.toLowerCase() === name) return true;
  }
  return false;
}

/** Identify editable default bindings in Astro frontmatter. Mask comments
 * without shifting offsets and reject matches inside strings or examples.
 * Leave mixed declarations intact so editUsages refuses the whole edit. */
export function componentBindings(source: string, file: string, component: string) {
  const fm = splitFrontmatter(source);
  if (!fm) return [];
  const code = maskSourceText(fm.code, true);
  const bindings = [];
  for (const m of maskSourceText(fm.code).matchAll(/\bimport\s+([\w$]+)\s+from\s*(['"])([^'"\r\n]+)\2/g)) {
    if (!code.startsWith('import', m.index)) continue;
    const spec = m[3];
    const path = spec.startsWith('.') ? resolveImportPath(file, spec) : spec.replace(/^[@~]\//, 'src/').replace(/^\//, '');
    if (path !== component) continue;
    const start = fm.codeStart + m.index!;
    bindings.push({ name: m[1], start, end: start + m[0].length });
  }
  return bindings;
}

function editUsages(source: string, file: string, component: string, name: string, rename?: string) {
  const bindings = componentBindings(source, file, component);
  const names = new Set(bindings.map(b => b.name));
  // Do not silently skip an alias the editor cannot resolve, or try to
  // rewrite MDX, dynamic imports or other unsupported syntax as Astro tags.
  const remaining = apply(source, bindings.map(b => cut(b.start, b.end)));
  if (!file.endsWith('.astro') || mayReferenceComponent(remaining, component)) {
    throw new Error('Cannot safely update component imports in ' + file);
  }
  if (!names.size) return source;
  const unsupported = new Error('Cannot safely update all component uses in ' + file);
  const fm = splitFrontmatter(remaining);
  if (!fm) throw unsupported;
  // Only direct tags of the verified default imports are editable. A local
  // alias, a component passed as a value, or a spread can hide overrides.
  function checkReferences(code: string) {
    const masked = maskSourceText(code, true);
    if (/\\u/.test(masked) || masked.match(/[A-Za-z_$][\w$]*/g)?.some(id => names.has(id))) throw unsupported;
  }
  checkReferences(fm.code);
  const scan = editableTemplate(source);
  for (const span of scan.code) checkReferences(source.slice(span.start, span.end));
  const edits: Edit[] = [];
  for (const tag of scan.tags) {
    for (const attr of tag.attrs) {
      if (attr.kind !== 'quoted' && attr.kind !== 'empty') checkReferences(attr.value);
    }
    if (!names.has(tag.name)) continue;
    if (tag.attrs.some(a => a.kind === 'spread')) throw unsupported;
    for (const attr of tag.attrs) {
      if (attr.name !== name) continue;
      if (!rename) edits.push(removeAttr(source, attr));
      else {
        if (tag.attrs.some(a => a.name === rename)) throw new Error('A placed copy already sets ' + rename);
        if (attr.kind === 'shorthand') edits.push(insert(attr.start, rename + '='));
        else edits.push({ start: attr.start, end: attr.start + name.length, text: rename });
      }
    }
  }
  return apply(source, edits);
}

function remove(input: PropertyPlanInput, name: string, kind: ComponentProperty['kind']) {
  return plan(input, () => {
    const source = input.componentSource;
    const found = lookup(source, name, kind);
    return removeDeclaration(apply(source, bindingEdits(source, found.property)), found);
  }, (source, file) => editUsages(source, file, input.componentPath, name));
}

export const planRemoveBooleanProperty = (input: PropertyPlanInput, name: string) => remove(input, name, 'boolean');
export const planRemoveTextProperty = (input: PropertyPlanInput, name: string) => remove(input, name, 'text');

export function planRenameComponentProperty(input: PropertyPlanInput, from: string, to: string) {
  to = to.trim();
  if (from === to) return { files: [] };
  return plan(input, () => {
    const source = input.componentSource;
    const { declaration, property, entry } = lookup(source, from);
    checkName(to, header(source).code);
    const field = source.indexOf(from, declaration.start);
    const rename = (start: number) => ({ start, end: start + from.length, text: to });
    const next = apply(source, [rename(field), rename(entry.start), ...bindingEdits(source, property, to)]);
    if (new RegExp('\\b' + from + '\\b').test(header(next).code)) throw new Error('This property is used in code. Edit it in the Source tab');
    return next;
  }, (source, file) => editUsages(source, file, input.componentPath, from, to));
}

export function planSetComponentPropertyDefault(input: PropertyPlanInput, name: string, value: string | boolean) {
  return plan(input, () => {
    const found = lookup(input.componentSource, name, typeof value === 'string' ? 'text' : 'boolean');
    const edits = [{ ...found.literal, text: literal(value) }];
    if (found.seeded) edits.push(clearSeed(found));
    return apply(input.componentSource, edits);
  });
}

// Gestures: resolve scanned coordinates inside the acceptance slot and publish
// all affected files against one snapshot. The disk graph can lag new imports.
async function readFile(projectId: string, file: string) {
  const source = await readProjectedSourceState(projectId, file);
  if (source === null) throw new Error('Could not read ' + file);
  return { file, source };
}

/** Files that import `file` DIRECTLY, from the host's reverse import graph. */
export async function componentImporters(projectPath: string, file: string): Promise<string[]> {
  const params = new URLSearchParams({ path: projectPath, file });
  const response = await localFetch(`/__sq/local/component-usages?${params}`);
  if (!response.ok) throw new Error('Could not read the project imports');
  const body = (await response.json()) as { importers?: unknown };
  if (!Array.isArray(body?.importers) || body.importers.some(f => typeof f !== 'string' || !f.trim())) {
    throw new Error('Could not read the project imports');
  }
  return body.importers;
}

/** Called inside the acceptance slot, where pending writes overlay disk. */
export async function projectedComponentImporters({ projectId, projectPath, componentPath }: SetGestureArgs) {
  const files = new Set(await componentImporters(projectPath, componentPath));
  for (const { file, afterSource, encoding } of projectedSourceFiles(projectId)) {
    if (afterSource === null) files.delete(file);
    else if (/\.(astro|mdx?|[cm]?[jt]sx?|vue|svelte)$/i.test(file)) {
      if (encoding) throw new Error('Cannot check component imports in ' + file);
      if (mayReferenceComponent(afterSource, componentPath)) files.add(file);
      else files.delete(file);
    }
  }
  files.delete(componentPath);
  return [...files];
}

async function readImporters(args: SetGestureArgs) {
  const files = await projectedComponentImporters(args);
  return Promise.all(files.map(file => readFile(args.projectId, file)));
}

type GestureResult = { ok: true } | { ok: false; reason: string };
async function run(args: SetGestureArgs, includeUsages: boolean, planner: (input: PropertyPlanInput) => Promise<SetPlan> | SetPlan): Promise<GestureResult> {
  const { projectId, componentPath, snapshot } = args;
  try {
    const accepted = await acceptFileChanges('wc://' + projectId, async () => {
      const { source } = await readFile(projectId, componentPath);
      const importers = includeUsages ? await readImporters(args) : [];
      const result = await planner({ componentPath, componentSource: source, importers });
      if (result.reason) throw new Error(result.reason);
      return result.files;
    }, undefined, () => {}, snapshot);
    void finishAcceptedFiles(accepted);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: message(error) };
  }
}

const onComponent = <A extends unknown[]>(planner: (input: PropertyPlanInput, ...rest: A) => SetPlan, includeUsages = false) =>
  (args: SetGestureArgs, ...rest: A) => run(args, includeUsages, input => planner(input, ...rest));

const onLayer = <A extends unknown[]>(planner: (input: PropertyPlanInput, location: SourceLocation, ...rest: A) => SetPlan) =>
  (args: SetGestureArgs, location: SourceLocation, ...rest: A) => {
    const gesture = prepareSourceGesture(args.projectId);
    return run(args, false, async input => planner(input, await gesture.resolve(location), ...rest));
  };

export const addBooleanPropertyOnComponent = onComponent(planAddBooleanProperty);
export const removeBooleanPropertyOnComponent = onComponent(planRemoveBooleanProperty, true);
export const bindBooleanOnComponent = onLayer(planBindBoolean);
export const unbindBooleanOnComponent = onLayer(planUnbindBoolean);

export const addTextPropertyOnComponent = onComponent(planAddTextProperty);
export const removeTextPropertyOnComponent = onComponent(planRemoveTextProperty, true);
export const bindTextOnComponent = onLayer(planBindText);
export const unbindTextOnComponent = onLayer(planUnbindText);
export const renameComponentProperty = onComponent(planRenameComponentProperty, true);
export const setComponentPropertyDefault = onComponent(planSetComponentPropertyDefault);
