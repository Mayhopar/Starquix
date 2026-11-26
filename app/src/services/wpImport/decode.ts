/**
 * WordPress import: IR → element tree with classes. Mobile-first: a class goes on at the first range it differs from
 * the default (or parent, for inherited props) and again only where the value changes. Sizes, margins and offsets
 * arrive as computed (`auto`, `40%`, `64px`: extract.mjs reads the typed OM), so they map 1:1.
 */
import { classFor } from './classes';
import { defaultsOf, inheritedOf, valueAt, type IrNode, type WpIr } from './types';
import { escapeHtml } from '@/utils/escapeHtml';
import { sanitizeUrl } from '@/utils/sanitizeUrl';
import { VOID_ELEMENTS } from '@/utils/staticMarkup';

export interface OutNode {
  tag: string; attrs: Record<string, string>; classes: string[]; children: Array<OutNode | string>; raw?: string;
  /** Attributes written as Astro expressions (`class={…}`), in place of the static value. */
  expr?: Record<string, string>;
}
/** A decoded tree as plain HTML (no Astro syntax): a `set:html` value. */
export const toHtml = (nodes: Array<OutNode | string>): string => nodes.map((n) => {
  if (typeof n === 'string') return escapeHtml(n);
  if (n.raw !== undefined) return n.raw;
  const attrs = (n.classes.length ? ` class="${escapeHtml(n.classes.join(' '))}"` : '') + Object.entries(n.attrs).map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('');
  return VOID_ELEMENTS.has(n.tag) ? `<${n.tag}${attrs}>` : `<${n.tag}${attrs}>${toHtml(n.children)}</${n.tag}>`;
}).join('');
export interface DecodeContext { assetMap: Map<string, string>; linkMap: Map<string, string>; defaults: WpIr['defaults'];
  /** Something the copy won't have, noticed on this page (report.ts Loss): a file it shows or links to that stays on the
   *  old site (`why`: 'linked' for one only linked), a link to a page of the site that wasn't imported, a part with
   *  nothing to copy. */
  miss?: (kind: 'file' | 'link' | 'left', what: string, why?: string) => void }
interface Decl { cls: string; isDefault: boolean }

const KEEP = new Set(('a abbr address article aside b blockquote br button caption cite code dd del details dfn div dl dt em figcaption '
  + 'figure footer form h1 h2 h3 h4 h5 h6 header hr i iframe img input ins kbd label legend li main mark nav ol p picture pre q s '
  + 'section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul video svg body '
  + 'audio source option optgroup fieldset colgroup col').split(' '));
// shortcut: <track> (subtitles) is dropped; keep it with its file when a site's videos need captions.
// The dropped ones a visitor would miss (a track is captions; an area belongs to its map).
const LEFT = new Set(['map', 'object', 'embed', 'canvas']);
const DROP = new Set([...LEFT, 'track', 'area']);
const FILE = /\.(pdf|zip|docx?|xlsx?|pptx?|jpe?g|png|gif|webp|avif|svg|mp4|webm|mp3)$/i;
const COLLAPSIBLE = new Set(['div', 'span', 'picture']);
const ATTRS = new Set(['href', 'src', 'alt', 'id', 'title', 'target', 'rel', 'type', 'name', 'placeholder', 'value', 'for',
  'aria-label', 'role', 'allow', 'allowfullscreen', 'loading', 'colspan', 'rowspan', 'rows', 'cols',
  'srcset', 'sizes', 'media', 'poster', 'autoplay', 'muted', 'loop', 'playsinline', 'controls',
  'checked', 'selected', 'disabled', 'required', 'multiple', 'readonly', 'min', 'max', 'step', 'viewBox', 'preserveAspectRatio']);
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
    if (prop === 'background-image') value = value.replace(/url\("?([^")]+)"?\)/g, (m, u: string) => { const local = localFile(u, ctx); return local ? `url("${local}")` : m; });
    out.set(prop, { cls: classFor(prop, value), isDefault });
  }
  return out;
}

/** A file the page shows: the copy's own; one that stays on the old site is said so. */
function localFile(url: string, ctx: DecodeContext): string | undefined {
  const local = ctx.assetMap.get(url);
  if (!local && /^https?:/.test(url)) ctx.miss?.('file', url);
  return local;
}

/** `page`: the page the link is on — a link to its own site that isn't an imported page still points at the old site. */
function localHref(href: string, ctx: DecodeContext, page: string): string | null {
  if (sanitizeUrl(href) === null) return null; // javascript:, vbscript:, file:, data:text/html
  try {
    const url = new URL(href);
    const hash = url.hash;
    url.hash = '';
    const local = ctx.linkMap.get(url.href);
    if (!local && /^https?:$/.test(url.protocol) && url.origin === new URL(page).origin) {
      if (FILE.test(url.pathname)) ctx.miss?.('file', url.href, 'linked'); else ctx.miss?.('link', url.pathname + url.search);
    }
    return local ? local + hash : href;
  } catch {
    return href;
  }
}

function cleanAttrs(n: IrNode, ctx: DecodeContext, page: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(n.attrs)) if (ATTRS.has(k)) out[k] = v;
  if (out.href !== undefined) {
    const href = localHref(out.href, ctx, page);
    if (href === null) delete out.href; else out.href = href;
  }
  if (out.src !== undefined) {
    if (n.tag !== 'iframe') out.src = localFile(out.src, ctx) ?? out.src; // an embed's src is an address, not a file
    if (!/^(https?:|\/|data:image\/)/.test(out.src)) delete out.src;
  }
  if (out.poster !== undefined) out.poster = localFile(out.poster, ctx) ?? out.poster;
  // A srcset (the capture wrote it as `url descriptor, …`) is kept whole or not at all: the browser picks only among
  // what it lists, so a subset without the large sizes would show a blurry image where `src` alone shows the right one.
  if (out.srcset !== undefined) {
    const local = out.srcset.split(/,\s+/).map((c) => {
      const [url, ...descriptor] = c.trim().split(/\s+/);
      const file = ctx.assetMap.get(url) ?? (url.startsWith('data:image/') ? url : null);
      return file && [file, ...descriptor].join(' ');
    });
    if (local.every(Boolean)) out.srcset = local.join(', '); else delete out.srcset;
  }
  if (out.srcset === undefined) delete out.sizes;
  return out;
}

// shortcut: regex scrub of inline SVG (scripts, on* handlers); use a real sanitizer before this ships.
const scrubSvg = (svg: string) =>
  svg.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+\s*=\s*"[^"]*"/gi, '').replace(/\son\w+\s*=\s*'[^']*'/gi, '');

function decodeNode(ir: WpIr, i: number, ctx: DecodeContext): OutNode | null {
  const n = ir.nodes[i];
  if (!n) return null;
  if (DROP.has(n.tag)) { if (LEFT.has(n.tag)) ctx.miss?.('left', n.tag); return null; }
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
  const attrs = cleanAttrs(n, ctx, ir.url);
  // A <source> renders nothing itself; one left without a file (its srcset wasn't whole) goes.
  if (tag === 'source') return attrs.src || attrs.srcset ? { tag, attrs, classes: [], children: [] } : null;
  // An inline SVG is an element like any other (its classes, its viewBox); only its inside is raw markup.
  // shortcut: site CSS on the shapes inside (`.icon path { fill }`) is not carried; bake computed paint into the markup if sites need it.
  const children = n.raw !== undefined
    ? (n.raw ? [{ tag: '#raw', attrs: {}, classes: [], children: [], raw: scrubSvg(n.raw) }] : [])
    : n.children.flatMap<OutNode | string>((c) => (typeof c === 'string' ? c : decodeNode(ir, c, ctx) ?? []));
  // A player a script feeds (a blob: address, MediaSource): the element stays, with nothing to play.
  if ((tag === 'video' || tag === 'audio') && !attrs.src && !children.some((c) => typeof c !== 'string' && c.tag === 'source')) ctx.miss?.('left', tag);
  if (COLLAPSIBLE.has(tag) && classes.length === 0 && Object.keys(attrs).length === 0
    && children.length === 1 && typeof children[0] !== 'string') return children[0];
  return { tag, attrs, classes, children };
}

export function decodePage(ir: WpIr, ctx: DecodeContext): OutNode {
  return decodeNode(ir, 0, ctx)!;
}
