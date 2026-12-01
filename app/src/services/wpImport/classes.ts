/**
 * WordPress import: one computed declaration → one Tailwind class, exact value. The editor tidies values to the
 * scale when the user edits. Anything without a utility (or a bare keyword like `normal`, which Tailwind's scale
 * would misread) becomes an arbitrary property `[prop:value]`.
 */
import type { Starts } from './screens';
const KEYWORD: Record<string, Record<string, string>> = {
  display: { block: 'block', flex: 'flex', grid: 'grid', inline: 'inline', 'inline-block': 'inline-block', 'inline-flex': 'inline-flex',
    'inline-grid': 'inline-grid', none: 'hidden', contents: 'contents', 'list-item': 'list-item', table: 'table',
    'table-row': 'table-row', 'table-cell': 'table-cell' },
  position: { static: 'static', relative: 'relative', absolute: 'absolute', fixed: 'fixed', sticky: 'sticky' },
  'flex-direction': { row: 'flex-row', column: 'flex-col', 'row-reverse': 'flex-row-reverse', 'column-reverse': 'flex-col-reverse' },
  'flex-wrap': { wrap: 'flex-wrap', nowrap: 'flex-nowrap', 'wrap-reverse': 'flex-wrap-reverse' },
  'justify-content': { 'flex-start': 'justify-start', start: 'justify-start', center: 'justify-center', 'flex-end': 'justify-end',
    end: 'justify-end', 'space-between': 'justify-between', 'space-around': 'justify-around', 'space-evenly': 'justify-evenly' },
  'align-items': { 'flex-start': 'items-start', start: 'items-start', center: 'items-center', 'flex-end': 'items-end', end: 'items-end',
    baseline: 'items-baseline', stretch: 'items-stretch' },
  'align-self': { auto: 'self-auto', 'flex-start': 'self-start', start: 'self-start', center: 'self-center', 'flex-end': 'self-end',
    end: 'self-end', stretch: 'self-stretch', baseline: 'self-baseline' },
  'align-content': { 'flex-start': 'content-start', center: 'content-center', 'flex-end': 'content-end',
    'space-between': 'content-between', 'space-around': 'content-around', stretch: 'content-stretch' },
  'text-align': { left: 'text-left', start: 'text-start', center: 'text-center', right: 'text-right', end: 'text-end', justify: 'text-justify' },
  'text-transform': { uppercase: 'uppercase', lowercase: 'lowercase', capitalize: 'capitalize', none: 'normal-case' },
  'font-style': { italic: 'italic', normal: 'not-italic' },
  'text-decoration-line': { underline: 'underline', 'line-through': 'line-through', overline: 'overline', none: 'no-underline' },
  'white-space': { normal: 'whitespace-normal', nowrap: 'whitespace-nowrap', pre: 'whitespace-pre', 'pre-line': 'whitespace-pre-line',
    'pre-wrap': 'whitespace-pre-wrap' },
  'overflow-x': { visible: 'overflow-x-visible', hidden: 'overflow-x-hidden', auto: 'overflow-x-auto', scroll: 'overflow-x-scroll', clip: 'overflow-x-clip' },
  'overflow-y': { visible: 'overflow-y-visible', hidden: 'overflow-y-hidden', auto: 'overflow-y-auto', scroll: 'overflow-y-scroll', clip: 'overflow-y-clip' },
  'object-fit': { contain: 'object-contain', cover: 'object-cover', fill: 'object-fill', none: 'object-none', 'scale-down': 'object-scale-down' },
  visibility: { visible: 'visible', hidden: 'invisible' },
  'box-sizing': { 'border-box': 'box-border', 'content-box': 'box-content' },
  'background-repeat': { repeat: 'bg-repeat', 'no-repeat': 'bg-no-repeat', 'repeat-x': 'bg-repeat-x', 'repeat-y': 'bg-repeat-y' },
  'background-size': { cover: 'bg-cover', contain: 'bg-contain', auto: 'bg-auto' },
  width: { auto: 'w-auto', '100%': 'w-full' },
  height: { auto: 'h-auto', '100%': 'h-full', '100vh': 'h-screen' },
  'min-height': { '100vh': 'min-h-screen' },
  'margin-top': { auto: 'mt-auto' }, 'margin-right': { auto: 'mr-auto' }, 'margin-bottom': { auto: 'mb-auto' }, 'margin-left': { auto: 'ml-auto' },
  'flex-basis': { auto: 'basis-auto' },
  'font-variant-numeric': { 'tabular-nums': 'tabular-nums', 'proportional-nums': 'proportional-nums', normal: 'normal-nums' },
};
const ARBITRARY: Record<string, string> = {
  top: 'top', right: 'right', bottom: 'bottom', left: 'left', 'z-index': 'z',
  'padding-top': 'pt', 'padding-right': 'pr', 'padding-bottom': 'pb', 'padding-left': 'pl',
  'margin-top': 'mt', 'margin-right': 'mr', 'margin-bottom': 'mb', 'margin-left': 'ml',
  'row-gap': 'gap-y', 'column-gap': 'gap-x',
  width: 'w', height: 'h', 'min-width': 'min-w', 'min-height': 'min-h', 'max-width': 'max-w', 'max-height': 'max-h',
  'flex-grow': 'grow', 'flex-shrink': 'shrink', 'flex-basis': 'basis', order: 'order',
  'font-size': 'text', 'line-height': 'leading', 'letter-spacing': 'tracking', 'font-weight': 'font',
  color: 'text', 'background-color': 'bg', 'background-image': 'bg', opacity: 'opacity', 'box-shadow': 'shadow',
  'border-top-width': 'border-t', 'border-right-width': 'border-r', 'border-bottom-width': 'border-b', 'border-left-width': 'border-l',
  'border-top-color': 'border-t', 'border-right-color': 'border-r', 'border-bottom-color': 'border-b', 'border-left-color': 'border-l',
  'border-top-left-radius': 'rounded-tl', 'border-top-right-radius': 'rounded-tr',
  'border-bottom-right-radius': 'rounded-br', 'border-bottom-left-radius': 'rounded-bl',
  'grid-template-columns': 'grid-cols', 'grid-template-rows': 'grid-rows', 'grid-column-start': 'col-start', 'grid-column-end': 'col-end',
  'grid-row-start': 'row-start', 'grid-row-end': 'row-end', 'object-position': 'object',
};
const isKeyword = (v: string) => /^[a-z-]+$/i.test(v);

/** Tailwind's arbitrary-value encoding: spaces → `_`, `_` → `\_` — except inside url(…), which Tailwind reads raw. */
function escapeArbitrary(value: string): string {
  return value.trim().replace(/"/g, "'").split(/(url\(.*?\))/g).filter(Boolean)
    .map((p) => (/^url\(.*?\)$/.test(p) ? p : p.replace(/,\s+/g, ',').replace(/_/g, '\\_').replace(/\s+/g, '_'))).join('');
}

/** Tailwind v3's reading of an arbitrary value (tailwindcss/src/util/dataTypes.js normalize): url(…) stays raw,
 *  `_` is a space unless escaped. */
function tailwindReads(encoded: string): string {
  if (encoded.includes('url(')) return encoded.split(/(url\(.*?\))/g).filter(Boolean).map((p) => (/^url\(.*?\)$/.test(p) ? p : tailwindReads(p))).join('');
  return encoded.replace(/([^\\])_+/g, (m, c: string) => c + ' '.repeat(m.length - 1)).replace(/^_/, ' ').replace(/\\_/g, '_').trim();
}
/** Values Tailwind can't carry: a plain class `wpx-<hash>` whose CSS rawCss writes. */
const RAW = new Map<string, { prop: string; value: string }>();
function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
/** A raw class: `wpx-<hash>`, then a breakpoint (`-md`, `-w600`: screens.ts), then a list-position variant (`-notlast`;
 *  `-w…` through the editor's card wrapper) — the suffixes Tailwind's `md:` and `[&:not(:last-child)]:` would be. */
const MIN: Starts = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 }; // the editor's, where the site's own aren't given
const BP = `${Object.keys(MIN).join('|')}|w\\d+`;
/** Where breakpoint `bp` starts: the project's width for the name, a width-named one's own (`w600`), else the editor's. */
const startOf = (bp: string, starts: Starts) => starts[bp] ?? (/^w\d+$/.test(bp) ? Number(bp.slice(1)) : MIN[bp]);
export const RAW_CLASS = new RegExp(`\\bwpx-[0-9a-f]{8}(?:-(?:${BP}))?(?:-w?(?:not)?(?:first|last))?\\b`, 'g');
const RAW_PARTS = new RegExp(`^(wpx-[0-9a-f]{8})(?:-(${BP}))?(?:-(w?)(not)?(first|last))?$`);
export const rawDecl = (cls: string) => RAW.get(cls.match(RAW_PARTS)?.[1] ?? '');
/** A raw class's CSS for `selector` (its own class by default): its breakpoint a media query, its list position a
 *  structural selector. null for a class that isn't raw. */
export function rawRule(cls: string, selector = `.${cls}`, starts: Starts = MIN): string | null {
  const d = rawDecl(cls);
  if (!d) return null;
  const [, , bp, wrapped, not, at] = cls.match(RAW_PARTS)!;
  const child = at ? (not ? `:not(:${at}-child)` : `:${at}-child`) : '';
  const rule = `${!at ? selector : wrapped ? `[data-sq-post-slug]${child} > ${selector}` : `${selector}${child}`} { ${d.prop}: ${d.value}; }`;
  return bp ? `@media (min-width: ${startOf(bp, starts)}px) { ${rule} }` : rule;
}
/** CSS for the raw classes in use (`wpx-…` at base, `wpx-…-md` from md up), smallest breakpoint first. */
export function rawCss(used: Iterable<string>, starts: Starts = MIN): string {
  const order = (c: string) => { const bp = c.match(RAW_PARTS)?.[2]; return bp ? startOf(bp, starts) : 0; };
  return [...new Set(used)].sort((a, b) => order(a) - order(b)).flatMap((c) => rawRule(c, undefined, starts) ?? []).join('\n') + '\n';
}

/** An item look only the first or last of a list has, said as the site's CSS says it: the classes both looks share,
 *  the others' under "not first/last", the edge item's under "first/last" — relative to the item, or (wrapped) to the
 *  editor's card wrapper (`[data-sq-post-slug]`) when the item is a Blog list card. */
export function edgeClasses(edge: { at: 'first' | 'last'; on: string; normal: string }, wrapped = false): string[] {
  const on = edge.on.split(' ').filter(Boolean);
  const normal = edge.normal.split(' ').filter(Boolean);
  const variant = (cls: string, not: boolean) => {
    if (cls.startsWith('wpx-')) return `${cls}-${wrapped ? 'w' : ''}${not ? 'not' : ''}${edge.at}`;
    const [, bp = '', base] = cls.match(new RegExp(`^((?:${BP}):)?(.*)$`))!;
    const child = not ? `:not(:${edge.at}-child)` : `:${edge.at}-child`;
    return `${bp}${wrapped ? `[[data-sq-post-slug]${child}>&]` : not ? `[&${child}]` : edge.at}:${base}`;
  };
  return [...normal.filter((c) => on.includes(c)), ...normal.filter((c) => !on.includes(c)).map((c) => variant(c, true)),
    ...on.filter((c) => !normal.includes(c)).map((c) => variant(c, false))];
}

export function classFor(prop: string, value: string): string {
  const keyword = KEYWORD[prop]?.[value];
  if (keyword) return keyword;
  // The class must read back as the value (round trip through Tailwind's own decoding); else a raw class.
  const canonical = value.trim().replace(/"/g, "'").replace(/,\s+/g, ',');
  if ((value.includes('"') && value.includes("'")) || tailwindReads(escapeArbitrary(value)) !== canonical) {
    const cls = `wpx-${fnv(`${prop}:${value}`)}`;
    RAW.set(cls, { prop, value });
    return cls;
  }
  const prefix = ARBITRARY[prop];
  if (prefix && !isKeyword(value)) return `${prefix}-[${escapeArbitrary(value)}]`;
  return `[${prop}:${escapeArbitrary(value)}]`;
}
