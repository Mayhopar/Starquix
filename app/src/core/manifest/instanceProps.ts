/**
 * A placed component's settings: what its tag passes, and which of its own
 * class lists a setting decides. Pure source readers — the writes live in
 * services/durableEdits/propOverrideCommands.ts (acceptComponentProp).
 */
import { maskSourceText } from './sourceText';
import type { SourceLocation } from '@/store/types';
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

const mentions = (code: string, names: Iterable<string>, prop: string) => {
  const bare = maskSourceText(code, true);
  const wanted = new Set(names);
  for (const match of bare.matchAll(/[A-Za-z_$][\w$]*/g)) {
    const before = bare.slice(0, match.index).trimEnd();
    const after = bare.slice(match.index + match[0].length).trimStart();
    // Named object keys are labels; shorthand and computed keys are reads.
    if (after.startsWith(':') && /[{,]$/.test(before)) continue;
    // Member names on unrelated objects are not references to this prop.
    if (before.endsWith('.') && !before.endsWith('...')) {
      if (match[0] === prop && /(?:^|[^\w$.])Astro\s*\.\s*props\s*\.$/.test(before)) return true;
      continue;
    }
    if (wanted.has(match[0])) return true;
  }
  return false;
};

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
