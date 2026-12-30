/**
 * A placed component's settings: what its tag passes, and which of its own
 * class lists a setting decides. Pure source readers — the writes live in
 * services/durableEdits/propOverrideCommands.ts (acceptComponentProp).
 */
import { astroPropsRead, identifiersRead, maskSourceText } from './sourceText';
import type { Manifest } from './types';
import type { SourceLocation } from '@/store/types';
import { skipJs, splitFrontmatter, type Span } from '@/store/seo/astroScan';
import { readOpeningTag } from '@/vite-plugin/ast-updater';
import { openingTagAttributes } from '../../../../preview-template/src/plugins/sq-image-fill.js';
import { literalValue } from '../../../../preview-template/src/plugins/sq-prop-fallback.js';

export type SettingValue = string | number | boolean;
export interface TagProps {
  /** Props passed as literals. */
  values: Record<string, SettingValue>;
  /** Props set by code (`type={kind}`): shown, never rewritten. */
  code: Set<string>;
  /** `{...props}` on the tag: any prop may come from code. */
  spread: boolean;
}

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The props on the component tag at `usage`. */
export function readTagProps(source: string, usage: SourceLocation): TagProps {
  const tag = readOpeningTag(source, usage);
  const parsed = openingTagAttributes(tag);
  const out: TagProps = { values: {}, code: new Set(), spread: parsed.spreads.length > 0 };
  for (const a of parsed.attributes as { name: string; end: number; valueStart: number | null }[]) {
    if (a.valueStart === null) { out.values[a.name] = true; continue; }
    const raw = tag.slice(a.valueStart, a.end);
    if (/^["']/.test(raw)) { out.values[a.name] = decode(raw.slice(1, -1)); continue; }
    const inner = raw.replace(/^\{|\}$/g, '').trim();
    const text = literalValue(inner);
    if (inner === 'true' || inner === 'false') out.values[a.name] = inner === 'true';
    else if (/^-?\d+(\.\d+)?$/.test(inner)) out.values[a.name] = Number(inner);
    else if (text !== null) out.values[a.name] = text;
    else out.code.add(a.name);
  }
  return out;
}

/**
 * THE rule of a "changed" option: the tag passes a plain value that differs from
 * the default the component states. An on/off option without a default has Off;
 * any other without a known default has nothing to go back to. An option set in
 * code, and all of a tag with a spread, are out.
 */
export function changedOptions(manifest: Manifest, defaults: Readonly<Record<string, SettingValue>>, tag: TagProps): Set<string> {
  if (tag.spread) return new Set();
  return new Set(manifest.props.filter(({ name, control }) => {
    if (!(name in tag.values) || tag.code.has(name)) return false;
    const onOff = control.kind === 'boolean';
    const usual = name in defaults ? defaults[name] : onOff ? false : undefined;
    // `count="3"` and `count={3}` show the same; `wide="false"` is not Off.
    return usual !== undefined && (onOff ? tag.values[name] !== usual : String(tag.values[name]) !== String(usual));
  }).map(p => p.name));
}

/** Only a component that types its `Props` shows options. */
export const typesItsProps = (source: string): boolean => /(?:interface\s+Props\b|type\s+Props\s*=)/.test(source);

/** Where frontmatter code declares its `Props`, also with braces inside or added to another type (`X & { … }`). */
export const propsTypes = (code: string): Span[] =>
  [...maskSourceText(code, true).matchAll(/\b(?:interface\s+Props\b[^{]*|type\s+Props\s*=\s*(?:[^{};=]*[&|]\s*)?)\{/g)]
    .map(m => ({ start: m.index, end: skipJs(code, m.index + m[0].length - 1) }));

/** `code` without these spans, which do not overlap. */
export const withoutSpans = (code: string, spans: readonly Span[]): string =>
  [...spans].sort((a, b) => b.start - a.start).reduce((rest, s) => rest.slice(0, s.start) + rest.slice(s.end), code);

/** The changed options "Reset all changes" takes back: text, number and on/off. Every choice list stays, variants
 *  among them, and so does an option that may be one. */
export function resettableOptions(manifest: Manifest, defaults: Readonly<Record<string, SettingValue>>, tag: TagProps): string[] {
  const changed = changedOptions(manifest, defaults, tag);
  return manifest.props.filter(p => changed.has(p.name) && !p.unsure && ['text', 'number', 'boolean'].includes(p.control.kind)).map(p => p.name);
}

const mentions = (code: string, names: ReadonlySet<string>, prop: string) =>
  astroPropsRead(code).names.includes(prop) || identifiersRead(code).some(name => names.has(name));

/**
 * Does the class list of the element at `loc` depend on `prop`? Reads the
 * expression itself and frontmatter constants built from the prop
 * (`const look = types[type]`). A hand edit on such an element hides the
 * setting, so a pick drops it.
 */
export function classReadsProp(source: string, loc: SourceLocation, prop: string): boolean {
  let expr: string;
  try {
    const tag = readOpeningTag(source, loc);
    expr = (openingTagAttributes(tag).attributes as { name: string; end: number; valueStart: number | null }[])
      .filter(a => (a.name === 'class' || a.name === 'class:list') && a.valueStart !== null)
      .map(a => tag.slice(a.valueStart!, a.end)).filter(v => v.startsWith('{')).join(' ');
  } catch { return false; }
  if (!expr) return false;
  const fm = maskSourceText(/^\s*---\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1] ?? '');
  // The public key and its local binding can differ. Only destructuring
  // introduces bare references; explicit Astro.props reads are checked separately.
  const names = new Set<string>();
  for (const binding of maskSourceText(fm, true).matchAll(/(?:const|let)\s*\{([^{}]*)\}\s*=\s*Astro\s*\.\s*props\b/g)) {
    for (const part of binding[1].split(',')) {
      const entry = /^\s*([\w$]+)\s*(?::\s*([\w$]+))?\s*(?:=[\s\S]*)?$/.exec(part);
      if (entry?.[1] === prop) names.add(entry[2] ?? entry[1]);
    }
  }
  for (const m of fm.matchAll(/(?:const|let)\s+(\w+)[^=\n]*=([\s\S]*?)(?=;|\n\s*(?:const|let|interface|type|import|function)\b|$)/g)) {
    if (mentions(m[2], names, prop)) names.add(m[1]);
  }
  return mentions(expr, names, prop);
}

/**
 * Does `prop` stand exactly once in the component? A plain look at the raw text,
 * without its declaration in `Props` and attribute names (`title=`). All values
 * handed on at once (a spread, `Astro.props` itself) could hold it. Doubt is no.
 */
export function readsOnce(source: string, prop: string): boolean {
  if (source.includes('...') || /(?<!\}\s*(?::\s*[\w$.]+\s*)?=\s*)Astro\.props(?!\s*\??\.\s*[\w$])/.test(source)) return false;
  const name = prop.replace(/\$/g, '\\$&');
  const fm = splitFrontmatter(source);
  const text = (fm ? withoutSpans(fm.code, propsTypes(fm.code)) + source.slice(fm.templateStart) : source)
    .replace(new RegExp(`(?<=\\s)${name}=(?=["'{\`])`, 'g'), '');
  return text.match(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, 'g'))?.length === 1;
}
