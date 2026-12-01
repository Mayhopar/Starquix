/**
 * WordPress import IR: what desktop/src/wp-import/capture.mjs returns for one page. It crosses a trust boundary
 * (a remote page's DOM), so parseIr checks every shape before anything is generated from it.
 */
import { BREAKPOINT_ORDER, type Breakpoint } from '@/store/types';

/** One sample: the width the page was looked at (growth ledger, O) — the first a phone's, each further one a width
 *  where the page's layout starts anew. `bp`: captures from before named the editor's breakpoint it stood for. */
export interface IrRange { bp?: string; width: number }
export interface IrNode {
  tag: string;
  /** Defaults key when the UA styles this element apart from its bare tag: `a[href]`, `input[type=checkbox]`. */
  ua?: string;
  parent: number;
  attrs: Record<string, string>;
  raw?: string;
  children: Array<number | string>;
  /** prop → one value per range, only props that differ from the UA default / parent somewhere. */
  style: Record<string, string[]>;
  /** Rendered [width, height] per range (inline SVG is sized from it). */
  box: Array<[number, number]>;
  /** Its look while the pointer is over node `by` — itself or an ancestor (growth ledger, J): prop → the value per range,
   *  null where hover changes nothing. */
  hover?: Array<{ by: number; style: Record<string, Array<string | null>> }>;
  /** Its look while control `by` is open (growth ledger, L) — any node of the page; values as in `hover`. */
  open?: Array<{ by: number; style: Record<string, Array<string | null>> }>;
  /** A control whose click the copy replays: what waits for it (`open`) shows. `pick`: a second click doesn't close it
   *  (a tab); `back` is the control that does. */
  control?: { pick: boolean; back?: number };
  /** Its computed `transition`, when a look of its own is animated. */
  transition?: string;
  /** A slider's row (growth ledger, R), at rest in the copy: the layout's script turns it. `loop`: endlessly; `auto`:
   *  by itself, every so many ms. */
  track?: { loop: boolean; auto?: number };
  /** A control that turns the track nearest to it: by so many slides (`+1`, `-1`) or to a slide (`2`). */
  turns?: string;
}
/** What the copy won't do, as observed on the live page (desktop behavior.mjs; docs/plans/2026-11-25-…-needs-ai-ledger.md). */
export const FINDING_KINDS = ['motion', 'scroll', 'click', 'popup', 'form'] as const;
export type FindingKind = typeof FINDING_KINDS[number];
export interface IrFinding {
  kind: FindingKind;
  /** The element in this IR, when the copy has it. */
  node?: number;
  /** popup: what it says, or the consent tool's name ('' when only autoconsent's heuristics found the banner). */
  what?: string;
  /** motion, scroll: what changed — an attribute (`class`, `style`, `aria-expanded`…), `content` or `text`. */
  changes?: string[];
  /** motion: an animation that loops forever, by name ('' unnamed). */
  loop?: string;
  /** scroll: a scroll pin the capture let go. */
  pin?: boolean;
  /** popup: an overlay the capture removed, or a cookie banner it answered. */
  source?: 'overlay' | 'consent';
  /** form: where it sends what. */
  form?: { method: string; action: string; fields: string[] };
  /** click: the element's signature (the same on every page that has it); clicked here (true) or on another page; how
   *  many elements the click changed; the text and links of what it showed. */
  sig?: string;
  probed?: boolean;
  changed?: number;
  content?: string;
}
export interface WpIr {
  url: string;
  head: { title: string; description: string; lang: string;
    /** `property` metas (og:*, article:*) and `twitter:*` names, as written. */
    meta: Array<{ property?: string; name?: string; content: string }>;
    /** `meta[name=robots]`, `link[rel=canonical]` (absolute), icon links (absolute), JSON-LD scripts. */
    robots?: string; canonical?: string; icons?: Array<{ rel: string; href: string; sizes?: string; type?: string }>; jsonLd?: string[];
    /** The hosts its scripts came from; the languages its hreflang links name (for the report: neither is copied). */
    scripts?: string[]; alternates?: string[];
    /** When the page says it was published, every way it says it, in order (article:published_time, JSON-LD
     *  datePublished, <time datetime>), as written. */
    published?: string[] };
  ranges: IrRange[];
  defaults: Record<string, Record<string, string>>;
  /** Per defaults key: props whose UA value depends on the context — inherited ones the UA sets on the element itself
   *  (a[href] colour, h1 font-size) and font-relative ones (p margin 1em). Always emitted. */
  uaSets?: Record<string, string[]>;
  /** The inherited CSS properties (desktop extract.mjs INHERITED). */
  inherited?: string[];
  /** Props whose UA value is the text colour (currentcolor), as the capture measured them. */
  followsColor?: string[];
  nodes: Array<IrNode | null>;
  /** Absent in captures that predate the report. */
  findings?: IrFinding[];
  /** One file per image (the one the capture showed), videos, audio, posters. */
  assets: string[];
  /** The other sizes a `srcset` lists: wanted after every page's `assets` (the importer's cap cuts these first). */
  assetSizes?: string[];
  fontSources: { pageUrl: string; sheets: string[]; inlineCss: string; families: string[] };
}

// For captures that predate `inherited` in the IR.
export const INHERITED = new Set(['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
  'letter-spacing', 'text-align', 'text-transform', 'white-space', 'visibility', 'list-style-type', 'font-variant-numeric',
  'font-feature-settings', 'font-stretch', 'word-spacing', 'text-indent', 'text-shadow', 'text-rendering', '-webkit-font-smoothing',
  'overflow-wrap', 'word-break', 'hyphens', 'list-style-position', 'text-underline-offset']);

const BPS = new Set<unknown>(BREAKPOINT_ORDER);
const KINDS = new Set<unknown>(FINDING_KINDS);
const MAX_FINDINGS = 500;
const short = (v: unknown, max: number) => v === undefined || (typeof v === 'string' && v.length <= max);
const shorts = (v: unknown, count: number, max: number) => Array.isArray(v) && v.length <= count && v.every((x) => short(x, max) && x !== undefined);
const finding = (f: IrFinding, nodes: number) => KINDS.has(f?.kind)
  && (f.node === undefined || (Number.isInteger(f.node) && f.node >= 0 && f.node < nodes))
  && short(f.what, 200) && (f.changes === undefined || shorts(f.changes, 20, 40)) && short(f.loop, 100)
  && (f.pin === undefined || typeof f.pin === 'boolean') && (f.source === undefined || f.source === 'overlay' || f.source === 'consent')
  && (f.form === undefined || (short(f.form?.method, 10) && short(f.form.action, 300) && shorts(f.form.fields, 20, 40)))
  && short(f.sig, 300) && (f.probed === undefined || typeof f.probed === 'boolean')
  && (f.changed === undefined || (Number.isInteger(f.changed) && f.changed >= 0)) && short(f.content, 2000);
export const isStr = (v: unknown): v is string => typeof v === 'string';
const isStrings = (v: unknown) => !!v && typeof v === 'object' && Object.values(v).every(isStr);
function fail(what: string): never { throw new Error(`Bad capture: ${what}`); }

export function parseIr(value: unknown): WpIr {
  const ir = value as WpIr;
  if (!ir || typeof ir !== 'object' || !isStr(ir.url)) fail('url');
  const h = ir.head;
  const strs = (v: unknown) => v === undefined || (Array.isArray(v) && v.every(isStr));
  if (!h || !isStr(h.title) || !isStr(h.description) || !isStr(h.lang) || !Array.isArray(h.meta)
    || !h.meta.every((m) => isStr(m?.content) && (isStr(m.property) || isStr(m.name)) && short(m.property, 200) && short(m.name, 200))
    || !short(h.robots, 500) || !short(h.canonical, 2048) || !strs(h.published) || !strs(h.jsonLd) || !strs(h.scripts) || !strs(h.alternates)
    || (h.icons !== undefined && !(Array.isArray(h.icons) && h.icons.every((i) => isStr(i?.rel) && isStr(i.href) && short(i.sizes, 100) && short(i.type, 100))))) fail('head');
  if (!Array.isArray(ir.ranges) || ir.ranges.length === 0 || ir.ranges.length > 24 || !ir.ranges.every((r, k) => Number.isFinite(r?.width) && r.width > 0
    && (r.bp === undefined || BPS.has(r.bp)) && (k === 0 || r.width > ir.ranges[k - 1].width))) fail('ranges');
  const samples = ir.ranges.length;
  if (!ir.defaults || typeof ir.defaults !== 'object' || !Object.values(ir.defaults).every(isStrings)) fail('defaults');
  if (ir.inherited !== undefined && (!Array.isArray(ir.inherited) || !ir.inherited.every(isStr))) fail('inherited');
  if (ir.followsColor !== undefined && (!Array.isArray(ir.followsColor) || !ir.followsColor.every(isStr))) fail('followsColor');
  if (ir.uaSets !== undefined && (!ir.uaSets || typeof ir.uaSets !== 'object'
    || !Object.values(ir.uaSets).every((v) => Array.isArray(v) && v.every(isStr)))) fail('uaSets');
  if (!Array.isArray(ir.nodes) || ir.nodes[0]?.tag !== 'body') fail('nodes');
  ir.nodes.forEach((n, i) => {
    if (n === null) return;
    if (!isStr(n.tag) || !/^[a-z][a-z0-9-]*$/.test(n.tag) || !Number.isInteger(n.parent) || n.parent >= i || !isStrings(n.attrs)) fail(`node ${i}`);
    if (!Array.isArray(n.children) || !n.children.every((c) => isStr(c) || (Number.isInteger(c) && c > i && c < ir.nodes.length))) fail(`node ${i} children`);
    if (!n.style || typeof n.style !== 'object'
      || !Object.values(n.style).every((v) => Array.isArray(v) && v.length === samples && v.every(isStr))) fail(`node ${i} style`);
    if (!Array.isArray(n.box) || n.box.length !== samples) fail(`node ${i} box`);
    if (n.raw !== undefined && !isStr(n.raw)) fail(`node ${i} raw`);
    if (n.ua !== undefined && !isStr(n.ua)) fail(`node ${i} ua`);
    // Looks: a hover waits for the node or an ancestor, an open look for any node of the page.
    const looks = (v: IrNode['hover'], last: number) => v === undefined || (Array.isArray(v) && v.every((h) => Number.isInteger(h?.by) && h.by >= 0 && h.by <= last
      && h.style && typeof h.style === 'object'
      && Object.values(h.style).every((x) => Array.isArray(x) && x.length === samples && x.every((y) => y === null || isStr(y)))));
    if (!looks(n.hover, i)) fail(`node ${i} hover`);
    if (!looks(n.open, ir.nodes.length - 1)) fail(`node ${i} open`);
    const c = n.control;
    if (c !== undefined && !(c && typeof c.pick === 'boolean'
      && (c.back === undefined || (Number.isInteger(c.back) && c.back >= 0 && c.back < ir.nodes.length)))) fail(`node ${i} control`);
    if (!short(n.transition, 2000)) fail(`node ${i} transition`);
    const t = n.track;
    if (t !== undefined && !(t && typeof t.loop === 'boolean' && (t.auto === undefined || (Number.isInteger(t.auto) && t.auto >= 500 && t.auto <= 600_000)))) fail(`node ${i} track`);
    if (n.turns !== undefined && !(isStr(n.turns) && /^[+-]?\d{1,3}$/.test(n.turns))) fail(`node ${i} turns`);
  });
  if (ir.findings !== undefined && (!Array.isArray(ir.findings) || ir.findings.length > MAX_FINDINGS
    || !ir.findings.every((f) => finding(f, ir.nodes.length)))) fail('findings');
  if (!Array.isArray(ir.assets) || !ir.assets.every(isStr)) fail('assets');
  if (!strs(ir.assetSizes)) fail('assetSizes');
  const f = ir.fontSources;
  if (!f || !isStr(f.pageUrl) || !Array.isArray(f.sheets) || !isStr(f.inlineCss) || !Array.isArray(f.families)) fail('fontSources');
  return ir;
}

const inheritedSets = new WeakMap<WpIr, Set<string>>();
/** The props that inherit, as the capture listed them. */
export function inheritedOf(ir: WpIr): Set<string> {
  let s = inheritedSets.get(ir);
  if (!s) { s = ir.inherited ? new Set(ir.inherited) : INHERITED; inheritedSets.set(ir, s); }
  return s;
}

/** The UA defaults the emitted element gets (`a[href]`, not a bare `a`). */
export const defaultsOf = (defaults: WpIr['defaults'], n: IrNode): Record<string, string> => defaults[n.ua ?? n.tag] ?? {};

/** `prop` of node i at range r. */
export function valueAt(ir: WpIr, i: number, prop: string, r: number): string {
  for (let n = ir.nodes[i]; n; n = n.parent >= 0 ? ir.nodes[n.parent] : null) {
    const vals = n.style[prop];
    if (vals) return vals[r];
    if (!inheritedOf(ir).has(prop)) return defaultsOf(ir.defaults, n)[prop] ?? '';
  }
  return ir.defaults.body?.[prop] ?? '';
}
