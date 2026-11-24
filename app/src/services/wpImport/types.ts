/**
 * WordPress import IR: what desktop/src/wp-import/capture.mjs returns for one page. It crosses a trust boundary
 * (a remote page's DOM), so parseIr checks every shape before anything is generated from it.
 */
import { BREAKPOINT_ORDER, type Breakpoint } from '@/store/types';

export interface IrRange { bp: Breakpoint; samples: [number, number] }
export interface IrNode {
  tag: string;
  /** Defaults key when the UA styles this element apart from its bare tag: `a[href]`, `input[type=checkbox]`. */
  ua?: string;
  parent: number;
  attrs: Record<string, string>;
  raw?: string;
  children: Array<number | string>;
  /** prop → one value per sample (ranges × 2), only props that differ from the UA default / parent somewhere. */
  style: Record<string, string[]>;
  box: Array<[number, number]>;
  /** Parent content-box width per sample. */
  pcw: number[];
}
export interface WpIr {
  url: string;
  head: { title: string; description: string; lang: string; meta: Array<{ property: string; content: string }> };
  ranges: IrRange[];
  defaults: Record<string, Record<string, string>>;
  /** Per defaults key: the inherited props the UA sets on the element itself (a[href] colour, h1 font-size). */
  uaSets?: Record<string, string[]>;
  nodes: Array<IrNode | null>;
  assets: string[];
  fontSources: { pageUrl: string; sheets: string[]; inlineCss: string; families: string[] };
}

// Keep in sync with INHERITED in desktop/src/wp-import/extract.mjs.
export const INHERITED = new Set(['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
  'letter-spacing', 'text-align', 'text-transform', 'white-space', 'visibility', 'list-style-type']);

const BPS = new Set<unknown>(BREAKPOINT_ORDER);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isStrings = (v: unknown) => !!v && typeof v === 'object' && Object.values(v).every(isStr);
function fail(what: string): never { throw new Error(`Bad capture: ${what}`); }

export function parseIr(value: unknown): WpIr {
  const ir = value as WpIr;
  if (!ir || typeof ir !== 'object' || !isStr(ir.url)) fail('url');
  const h = ir.head;
  if (!h || !isStr(h.title) || !isStr(h.description) || !isStr(h.lang) || !Array.isArray(h.meta)
    || !h.meta.every((m) => isStr(m?.property) && isStr(m?.content))) fail('head');
  if (!Array.isArray(ir.ranges) || ir.ranges.length === 0 || !ir.ranges.every((r) =>
    BPS.has(r?.bp) && Array.isArray(r.samples) && r.samples.length === 2 && r.samples.every(Number.isFinite))) fail('ranges');
  const samples = ir.ranges.length * 2;
  if (!ir.defaults || typeof ir.defaults !== 'object' || !Object.values(ir.defaults).every(isStrings)) fail('defaults');
  if (ir.uaSets !== undefined && (!ir.uaSets || typeof ir.uaSets !== 'object'
    || !Object.values(ir.uaSets).every((v) => Array.isArray(v) && v.every(isStr)))) fail('uaSets');
  if (!Array.isArray(ir.nodes) || ir.nodes[0]?.tag !== 'body') fail('nodes');
  ir.nodes.forEach((n, i) => {
    if (n === null) return;
    if (!isStr(n.tag) || !/^[a-z][a-z0-9-]*$/.test(n.tag) || !Number.isInteger(n.parent) || n.parent >= i || !isStrings(n.attrs)) fail(`node ${i}`);
    if (!Array.isArray(n.children) || !n.children.every((c) => isStr(c) || (Number.isInteger(c) && c > i && c < ir.nodes.length))) fail(`node ${i} children`);
    if (!n.style || typeof n.style !== 'object'
      || !Object.values(n.style).every((v) => Array.isArray(v) && v.length === samples && v.every(isStr))) fail(`node ${i} style`);
    if (!Array.isArray(n.box) || n.box.length !== samples || !Array.isArray(n.pcw) || n.pcw.length !== samples) fail(`node ${i} box`);
    if (n.raw !== undefined && !isStr(n.raw)) fail(`node ${i} raw`);
    if (n.ua !== undefined && !isStr(n.ua)) fail(`node ${i} ua`);
  });
  if (!Array.isArray(ir.assets) || !ir.assets.every(isStr)) fail('assets');
  const f = ir.fontSources;
  if (!f || !isStr(f.pageUrl) || !Array.isArray(f.sheets) || !isStr(f.inlineCss) || !Array.isArray(f.families)) fail('fontSources');
  return ir;
}

/** The UA defaults the emitted element gets (`a[href]`, not a bare `a`). */
export const defaultsOf = (defaults: WpIr['defaults'], n: IrNode): Record<string, string> => defaults[n.ua ?? n.tag] ?? {};

/** `prop` of node i at range r. shortcut: the range's widest sample wins; use both samples per prop if % paddings drift. */
export function valueAt(ir: WpIr, i: number, prop: string, r: number): string {
  for (let n = ir.nodes[i]; n; n = n.parent >= 0 ? ir.nodes[n.parent] : null) {
    const vals = n.style[prop];
    if (vals) return vals[r * 2 + 1];
    if (!INHERITED.has(prop)) return defaultsOf(ir.defaults, n)[prop] ?? '';
  }
  return ir.defaults.body?.[prop] ?? '';
}
