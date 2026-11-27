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
  miss?: (kind: 'file' | 'link' | 'left', what: string, why?: string) => void;
  /** The project's name for the breakpoint that starts at a sampled width (screens.ts). Without it: the name the
   *  capture gave the sample, else the width's own (`w600`). */
  screens?: Map<number, string> }
interface Decl { cls: string; isDefault: boolean }

export const KEEP = new Set(('a abbr address article aside b blockquote br button caption cite code dd del details dfn div dl dt em figcaption '
  + 'figure footer form h1 h2 h3 h4 h5 h6 header hr i iframe img input ins kbd label legend li main mark nav ol p picture pre q s '
  + 'section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul video svg body '
  + 'audio source option optgroup fieldset colgroup col').split(' '));
// shortcut: <track> (subtitles) is dropped; keep it with its file when a site's videos need captions.
// The dropped ones a visitor would miss (a track is captions; an area belongs to its map).
const LEFT = new Set(['map', 'object', 'embed', 'canvas']);
export const DROP = new Set([...LEFT, 'track', 'area']);
const FILE = /\.(pdf|zip|docx?|xlsx?|pptx?|jpe?g|png|gif|webp|avif|svg|mp4|webm|mp3)$/i;
const COLLAPSIBLE = new Set(['div', 'span', 'picture']);
export const ATTRS = new Set(['href', 'src', 'alt', 'id', 'title', 'target', 'rel', 'type', 'name', 'placeholder', 'value', 'for',
  'aria-label', 'role', 'allow', 'allowfullscreen', 'loading', 'colspan', 'rowspan', 'rows', 'cols',
  'srcset', 'sizes', 'media', 'poster', 'autoplay', 'muted', 'loop', 'playsinline', 'controls',
  'checked', 'selected', 'disabled', 'required', 'multiple', 'readonly', 'min', 'max', 'step', 'viewBox', 'preserveAspectRatio']);
const CHILD_OF_FLEX = ['flex-grow', 'flex-shrink', 'flex-basis', 'order', 'align-self',
  'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end'];
const OFFSETS = ['top', 'right', 'bottom', 'left'];
// Initial value currentcolor: computed styles resolve it, so a value equal to the element's colour is the default. The
// capture measures which props do (followsColor); older captures: these.
const CURRENT_COLOR = ['text-decoration-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color'];
const SIDES = ['top', 'right', 'bottom', 'left'];

/** The node's declarations at range r: each prop's class, and whether it says anything (`isDefault`: it doesn't).
 *  `over`: its look under the pointer — these values instead of the ones at rest (growth ledger, J). */
function decls(ir: WpIr, i: number, r: number, ctx: DecodeContext, over: Record<string, string> = {}): Map<string, Decl> {
  const n = ir.nodes[i]!;
  const read = (prop: string) => over[prop] ?? valueAt(ir, i, prop, r);
  // The box it is laid out in: past wrappers that make no box of their own (`display: contents`).
  let box = n.parent;
  while (box >= 0 && valueAt(ir, box, 'display', r) === 'contents') box = ir.nodes[box]!.parent;
  const parentDisplay = box >= 0 ? valueAt(ir, box, 'display', r) : 'block';
  const inFlexOrGrid = /flex|grid/.test(parentDisplay);
  const position = read('position');
  const out = new Map<string, Decl>();
  for (const prop of new Set([...Object.keys(n.style), ...Object.keys(over)])) {
    let value = read(prop);
    // A prop whose UA value depends on the context (uaSets: a[href] colour, p margin 1em) is always emitted.
    let isDefault = !ir.uaSets?.[n.ua ?? n.tag]?.includes(prop) && (inheritedOf(ir).has(prop) && n.parent >= 0
      ? value === valueAt(ir, n.parent, prop, r)
      : value === (defaultsOf(ctx.defaults, n)[prop] ?? ''));
    if ((ir.followsColor ?? CURRENT_COLOR).includes(prop) && value === read('color')) isDefault = true; // follows the text colour
    const side = SIDES.find((s) => prop === `border-${s}-color` || prop === `border-${s}-style`);
    if (side && read(`border-${side}-width`) === '0px') isDefault = true;
    if (/^outline-(color|width|offset)$/.test(prop) && read('outline-style') === 'none') isDefault = true; // no outline is drawn
    if (OFFSETS.includes(prop) && position === 'static') isDefault = true;
    // z-index also orders a flex or grid item that isn't positioned (themeisle.com: cards over their row's backdrop).
    if (prop === 'z-index' && position === 'static' && !inFlexOrGrid) isDefault = true;
    if (CHILD_OF_FLEX.includes(prop) && !inFlexOrGrid) isDefault = true;
    if (prop === 'background-image') value = localUrls(value, ctx);
    // `content` is a pseudo-element's: it arrives on the span that stands for one. A string says nothing there (it is
    // the span's text); a picture (`content: url(…)`: an image of its own size inside the pseudo-element's box) is the
    // span's own ::before. One the class can't carry (an address Tailwind can't read back) is left out.
    const picture = prop === 'content' ? `before:${classFor(prop, localUrls(value, ctx))}` : undefined;
    if (picture !== undefined && !picture.startsWith('before:[content:url(')) isDefault = true;
    out.set(prop, { cls: picture ?? classFor(prop, value), isDefault });
  }
  return out;
}

/** A file the page shows: the copy's own; one that stays on the old site is said so. */
function localFile(url: string, ctx: DecodeContext): string | undefined {
  const local = ctx.assetMap.get(url);
  if (!local && /^https?:/.test(url)) ctx.miss?.('file', url);
  return local;
}

const localUrls = (value: string, ctx: DecodeContext) => value.replace(/url\("?([^")]+)"?\)/g, (m, u: string) => { const local = localFile(u, ctx); return local ? `url("${local}")` : m; });

// Hover looks (growth ledger, J). A node others wait for is a named group: named by its depth — the same on every page
// (a node number would differ, and split a header the pages share), and unique among any part's ancestors.
const waitedFor = new WeakMap<WpIr, Set<number>>();
function isGroup(ir: WpIr, i: number): boolean {
  let set = waitedFor.get(ir);
  if (!set) waitedFor.set(ir, (set = new Set([...ir.nodes.flatMap((n, k) => (n?.hover ?? []).flatMap((h) => (h.by === k ? [] : [h.by]))), ...openingOf(ir).scope.values()])));
  return set.has(i);
}
function groupName(ir: WpIr, i: number): string {
  let depth = 0;
  for (let p = ir.nodes[i]?.parent ?? -1; p >= 0; p = ir.nodes[p]?.parent ?? -1) depth++;
  return `d${depth}`;
}

// Open looks (growth ledger, L): what a click on a control changes. The state lives on the control's scope — the smallest
// part holding the control, everything that waits for it and its way back — as `data-sq-open="<the control's id>"`,
// flipped by the layout's script (emit.ts). The scope is a named group like a hovered ancestor; a control's id is its
// order among its scope's controls: the same on every page, and on every one of a list's items.
interface Opening { scope: Map<number, number>; id: Map<number, string>; backs: Map<number, number> }
const openings = new WeakMap<WpIr, Opening>();
function openingOf(ir: WpIr): Opening {
  let o = openings.get(ir);
  if (o) return o;
  const path = (i: number) => { const p: number[] = []; for (let k = i; k >= 0; k = ir.nodes[k]?.parent ?? -1) p.unshift(k); return p; };
  const shared = (a: number[], b: number[]) => { let k = 0; while (k < a.length && a[k] === b[k]) k++; return a.slice(0, k); };
  const paths = new Map<number, number[]>(); // control → the path to its scope
  const hold = (control: number, i: number) => paths.set(control, shared(paths.get(control) ?? path(control), path(i)));
  ir.nodes.forEach((n, i) => { for (const look of n?.open ?? []) if (ir.nodes[look.by]?.control) hold(look.by, i); });
  o = { scope: new Map(), id: new Map(), backs: new Map() };
  const count = new Map<number, number>();
  for (const control of [...paths.keys()].sort((a, b) => a - b)) {
    const back = ir.nodes[control]!.control!.back;
    const leadsBack = back !== undefined && !!ir.nodes[back];
    if (leadsBack) hold(control, back);
    const held = paths.get(control)!;
    const scope = held[held.length - 1];
    count.set(scope, (count.get(scope) ?? 0) + 1);
    o.scope.set(control, scope);
    o.id.set(control, `c${count.get(scope)}`);
    if (leadsBack && !paths.has(back) && !o.backs.has(back)) o.backs.set(back, scope);
  }
  openings.set(ir, o);
  return o;
}

/** `page`: the page the link is on — a link to its own site that isn't an imported page still points at the old site. */
export function localHref(href: string, ctx: Pick<DecodeContext, 'linkMap' | 'miss'>, page: string): string | null {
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
export const scrubSvg = (svg: string) =>
  svg.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+\s*=\s*"[^"]*"/gi, '').replace(/\son\w+\s*=\s*'[^']*'/gi, '');

function decodeNode(ir: WpIr, i: number, ctx: DecodeContext): OutNode | null {
  const n = ir.nodes[i];
  if (!n) return null;
  if (DROP.has(n.tag)) { if (LEFT.has(n.tag)) ctx.miss?.('left', n.tag); return null; }
  const classes: string[] = [];
  const said = new Map<string, string>(); // prop → its class in force from the samples so far
  const rest: Array<Map<string, Decl>> = [];
  // The breakpoint a sample starts: none for the first (the phone's look is the base), else its name in the project.
  const screen = (r: number) => (r === 0 ? '' : ctx.screens?.get(ir.ranges[r].width) ?? ir.ranges[r].bp ?? `w${ir.ranges[r].width}`);
  ir.ranges.forEach((_, r) => {
    const prefix = screen(r) && `${screen(r)}:`;
    for (const [slot, d] of rest[r] = decls(ir, i, r, ctx)) {
      // Said where it differs from what is in force: a value that says nothing here (a flex item's `align-self` while
      // its row isn't flex yet) waits until it does, and only takes back what an earlier sample said.
      if (said.get(slot) === d.cls || (d.isDefault && !said.has(slot))) continue;
      said.set(slot, d.cls);
      // A raw class (wpx-…) is not Tailwind: its breakpoint is a suffix that rawCss turns into a media query.
      classes.push(d.cls.startsWith('wpx-') ? (prefix ? `${d.cls}-${screen(r)}` : d.cls) : prefix + d.cls);
    }
  });
  if (isGroup(ir, i)) classes.push(`group/${groupName(ir, i)}`);
  // A look (under the pointer; while a control is open): what the node says then, by the same rules as at rest — a value
  // that shows nothing (it only follows the text colour, its outline isn't drawn) is no class. Where the look stops
  // changing a prop further up, the rest look is said again under the variant.
  let looks = false;
  const layer = (style: Record<string, Array<string | null>>, variant: string) => {
    const says = (d?: Decl) => (d && !d.isDefault ? d.cls : null);
    const on = new Map<string, string>(); // prop → the class in force under the variant
    ir.ranges.forEach((_, r) => {
      // Every prop of the look, also where it leaves it as at rest: its rest value there (a class to take a narrower look back with).
      const under = decls(ir, i, r, ctx, Object.fromEntries(Object.entries(style).map(([prop, values]) => [prop, values[r] ?? valueAt(ir, i, prop, r)])));
      for (const prop of Object.keys(style)) {
        const d = under.get(prop)!;
        if (says(d) === says(rest[r].get(prop)) ? !on.has(prop) : false) continue; // as at rest, and nothing to take back
        if (on.get(prop) === d.cls) continue;
        on.set(prop, d.cls);
        if (d.cls.startsWith('wpx-')) continue; // a raw class can't take a variant: left out
        classes.push(`${screen(r) && `${screen(r)}:`}${variant}${d.cls}`);
        looks = true;
      }
    });
  };
  for (const look of n.hover ?? []) layer(look.style, look.by === i ? 'hover:' : `group-hover/${groupName(ir, look.by)}:`);
  const opening = openingOf(ir);
  for (const look of n.open ?? []) {
    const scope = opening.scope.get(look.by);
    if (scope === undefined) continue; // waits for something that is no control
    const state = `data-[sq-open=${opening.id.get(look.by)}]`;
    layer(look.style, scope === i ? `${state}:` : `group-${state}/${groupName(ir, scope)}:`);
  }
  if (n.transition && looks) classes.push(classFor('transition', n.transition));
  const tag = KEEP.has(n.tag) ? n.tag : 'div';
  const attrs = cleanAttrs(n, ctx, ir.url);
  // A control says its scope and its id; the control that leads a pick back says the scope alone.
  const mine = opening.scope.get(i);
  if (mine !== undefined) attrs[n.control!.pick ? 'data-sq-pick' : 'data-sq-toggle'] = `${groupName(ir, mine)} ${opening.id.get(i)}`;
  else if (opening.backs.has(i)) attrs['data-sq-pick'] = groupName(ir, opening.backs.get(i)!);
  // …and keeps the state it told assistive tech on the live page: the layout's script keeps it true.
  if (attrs['data-sq-toggle'] ?? attrs['data-sq-pick']) for (const state of ['aria-expanded', 'aria-selected']) if (n.attrs[state] !== undefined) attrs[state] = n.attrs[state];
  // A slider's row and what turns it (growth ledger, R): the layout's other script reads these.
  if (n.track) { attrs['data-sq-track'] = n.track.loop ? 'loop' : ''; if (n.track.auto) attrs['data-sq-auto'] = String(n.track.auto); }
  if (n.turns) attrs['data-sq-slide'] = n.turns;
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
