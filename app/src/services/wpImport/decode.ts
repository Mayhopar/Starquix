/**
 * WordPress import: IR → element tree with classes. Mobile-first: a class goes on at the first range it differs from
 * the default (or parent, for inherited props) and again only where the value changes. Sizes, margins and offsets
 * arrive as computed (`auto`, `40%`, `64px`: extract.mjs reads the typed OM), so they map 1:1.
 */
import { classFor } from './classes';
import { defaultsOf, inheritedOf, valueAt, type IrNode, type WpIr } from './types';
import { sanitizeUrl } from '@/utils/sanitizeUrl';

export interface OutNode {
  tag: string; attrs: Record<string, string>; classes: string[]; children: Array<OutNode | string>; raw?: string;
  /** Attributes written as Astro expressions (`class={…}`), in place of the static value. */
  expr?: Record<string, string>;
}
export interface DecodeContext { assetMap: Map<string, string>; linkMap: Map<string, string>; defaults: WpIr['defaults'] }
interface Decl { cls: string; isDefault: boolean }

const KEEP = new Set(('a abbr address article aside b blockquote br button caption cite code dd del details dfn div dl dt em figcaption '
  + 'figure footer form h1 h2 h3 h4 h5 h6 header hr i iframe img input ins kbd label legend li main mark nav ol p picture pre q s '
  + 'section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul video svg body').split(' '));
const DROP = new Set(['source', 'track', 'map', 'area', 'object', 'embed', 'canvas', 'audio']);
const COLLAPSIBLE = new Set(['div', 'span', 'picture']);
const ATTRS = new Set(['href', 'src', 'alt', 'id', 'title', 'target', 'rel', 'type', 'name', 'placeholder', 'value', 'for',
  'aria-label', 'role', 'allow', 'allowfullscreen', 'loading', 'colspan', 'rowspan', 'rows', 'cols']);
const CHILD_OF_FLEX = ['flex-grow', 'flex-shrink', 'flex-basis', 'order', 'align-self',
  'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end'];
const OFFSETS = ['top', 'right', 'bottom', 'left', 'z-index'];
// Initial value currentcolor: computed styles resolve it, so a value equal to the element's colour is the default. The
// capture measures which props do (followsColor); older captures: these.
const CURRENT_COLOR = ['text-decoration-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color'];
const SIDES = ['top', 'right', 'bottom', 'left'];

function decls(ir: WpIr, i: number, r: number, ctx: DecodeContext): Map<string, Decl> {
  const n = ir.nodes[i]!;
  const parentDisplay = n.parent >= 0 ? valueAt(ir, n.parent, 'display', r) : 'block';
  const inFlexOrGrid = /flex|grid/.test(parentDisplay);
  const position = valueAt(ir, i, 'position', r);
  const out = new Map<string, Decl>();
  for (const prop of Object.keys(n.style)) {
    let value = valueAt(ir, i, prop, r);
    // A prop whose UA value depends on the context (uaSets: a[href] colour, p margin 1em) is always emitted.
    let isDefault = !ir.uaSets?.[n.ua ?? n.tag]?.includes(prop) && (inheritedOf(ir).has(prop) && n.parent >= 0
      ? value === valueAt(ir, n.parent, prop, r)
      : value === (defaultsOf(ctx.defaults, n)[prop] ?? ''));
    if ((ir.followsColor ?? CURRENT_COLOR).includes(prop) && value === valueAt(ir, i, 'color', r)) isDefault = true; // follows the text colour
    const side = SIDES.find((s) => prop === `border-${s}-color` || prop === `border-${s}-style`);
    if (side && valueAt(ir, i, `border-${side}-width`, r) === '0px') isDefault = true;
    if (OFFSETS.includes(prop) && position === 'static') isDefault = true;
    if (CHILD_OF_FLEX.includes(prop) && !inFlexOrGrid) isDefault = true;
    if (prop === 'background-image') value = value.replace(/url\("?([^")]+)"?\)/g, (m, u) => (ctx.assetMap.has(u) ? `url("${ctx.assetMap.get(u)}")` : m));
    out.set(prop, { cls: classFor(prop, value), isDefault });
  }
  return out;
}

function localHref(href: string, linkMap: Map<string, string>): string | null {
  if (sanitizeUrl(href) === null) return null; // javascript:, vbscript:, file:, data:text/html
  try {
    const url = new URL(href);
    const hash = url.hash;
    url.hash = '';
    const local = linkMap.get(url.href);
    return local ? local + hash : href;
  } catch {
    return href;
  }
}

function cleanAttrs(n: IrNode, ctx: DecodeContext): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(n.attrs)) if (ATTRS.has(k)) out[k] = v;
  if (out.href !== undefined) {
    const href = localHref(out.href, ctx.linkMap);
    if (href === null) delete out.href; else out.href = href;
  }
  if (out.src !== undefined) {
    out.src = ctx.assetMap.get(out.src) ?? out.src;
    if (!/^(https?:|\/|data:image\/)/.test(out.src)) delete out.src;
  }
  return out;
}

// shortcut: regex scrub of inline SVG (scripts, on* handlers); use a real sanitizer before this ships.
const scrubSvg = (svg: string) =>
  svg.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+\s*=\s*"[^"]*"/gi, '').replace(/\son\w+\s*=\s*'[^']*'/gi, '');
// shortcut: the SVG gets its desktop size only; per-range sizes and site CSS on it (fill, margins) are lost.
const sizeSvg = (svg: string, [w, h]: [number, number]) => svg.replace(/^<svg\b[^>]*>/i, (open) =>
  open.replace(/\s(width|height)\s*=\s*"[^"]*"/gi, '').replace(/^<svg/i, `<svg width="${Math.round(w)}" height="${Math.round(h)}"`));

function decodeNode(ir: WpIr, i: number, ctx: DecodeContext): OutNode | null {
  const n = ir.nodes[i];
  if (!n || DROP.has(n.tag)) return null;
  if (n.raw) return { tag: 'svg', attrs: {}, classes: [], children: [], raw: sizeSvg(scrubSvg(n.raw), n.box[n.box.length - 1]) };
  const classes: string[] = [];
  let prev = new Map<string, Decl>();
  ir.ranges.forEach((range, r) => {
    const cur = decls(ir, i, r, ctx);
    const prefix = range.bp === 'base' ? '' : `${range.bp}:`;
    for (const [slot, d] of cur) {
      const before = prev.get(slot);
      // A raw class (wpx-…) is not Tailwind: its breakpoint is a suffix that rawCss turns into a media query.
      if (!before ? !d.isDefault : before.cls !== d.cls) classes.push(d.cls.startsWith('wpx-') ? (prefix ? `${d.cls}-${range.bp}` : d.cls) : prefix + d.cls);
    }
    prev = cur;
  });
  const tag = KEEP.has(n.tag) ? n.tag : 'div';
  const attrs = cleanAttrs(n, ctx);
  const children = n.children.flatMap<OutNode | string>((c) => (typeof c === 'string' ? c : decodeNode(ir, c, ctx) ?? []));
  if (COLLAPSIBLE.has(tag) && classes.length === 0 && Object.keys(attrs).length === 0
    && children.length === 1 && typeof children[0] !== 'string') return children[0];
  return { tag, attrs, classes, children };
}

export function decodePage(ir: WpIr, ctx: DecodeContext): OutNode {
  return decodeNode(ir, 0, ctx)!;
}
