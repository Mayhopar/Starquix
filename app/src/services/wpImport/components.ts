/**
 * WordPress import: a block repeated on pages (a call to action, a feature card, a part many pages share) → one
 * component in the editor's override shape (utils/propOverrides, preview-template sq-prop-fallback): an element's text
 * `{Astro.props.<tag>Text ?? "…"}`, its inline markup `<tag>Html`, an <img>'s src / alt; each place the block stood
 * holds an instance passing what differs there (`h2Text={"…"}`, as the editor writes it). The instances have one shape
 * (tags, classes, links), so they line up node by node; anything else that differs keeps the block as it is.
 */
import { camel } from '@/utils/propOverrides';
import { markupForm, valueExpr } from '../../../../preview-template/src/plugins/sq-prop-fallback.js';
import type { OutNode } from './decode';
import { renderNode, textOut } from './emit';
import { fresh } from './names';

type Node = OutNode | string;
const MIN_SIZE = 6;
/** A component's name from the block's own words: its heading, else its first text (three words). */
const nameFromText = (s: string) => s.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 3)
  .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('');
const firstText = (n: Node, heading = true): string | undefined => (typeof n === 'string' ? (heading ? undefined : n.trim() || undefined)
  : (heading && /^h[1-6]$/.test(n.tag) ? firstText(n, false) : undefined) ?? n.children.map((c) => firstText(c, heading)).find(Boolean));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Plain HTML (an instance's `<tag>Html` value). */
const html = (nodes: Node[]): string => nodes.map((n) => {
  if (typeof n === 'string') return esc(n);
  if (n.raw) return n.raw;
  const attrs = (n.classes.length ? ` class="${esc(n.classes.join(' '))}"` : '') + Object.entries(n.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  return /^(img|br|hr|input)$/.test(n.tag) ? `<${n.tag}${attrs}>` : `<${n.tag}${attrs}>${html(n.children)}</${n.tag}>`;
}).join('');

interface Site { route: string; content: Node[] }

export function extractComponents(pages: Site[], taken: Set<string>): { files: Record<string, string>; contents: Node[][]; imports: string[][] } {
  const files: Record<string, string> = {};
  const imports = pages.map((): string[] => []);
  // Every block's shape (everything but text and an image's src/alt) as a small id, and its size: one pass from the
  // leaves up. A page's only element is the page itself, not a block.
  const ids = new Map<string, number>();
  const at = new Map<number, Array<{ page: number; node: OutNode }>>();
  const sizeOf = new Map<OutNode, number>();
  pages.forEach((p, page) => {
    const only = p.content.filter((c) => typeof c !== 'string').length === 1;
    const walk = (n: OutNode, top: boolean): string => {
      const kids = n.children.map((c) => (typeof c === 'string' ? (c.trim() ? 'T' : JSON.stringify(c)) : walk(c, false)));
      sizeOf.set(n, 1 + n.children.reduce((s, c) => s + (typeof c === 'string' ? 0 : sizeOf.get(c)!), 0));
      const key = JSON.stringify([n.tag, n.classes, Object.entries(n.attrs).filter(([a]) => n.tag !== 'img' || (a !== 'src' && a !== 'alt')),
        n.raw ?? '', n.expr ?? null, kids]);
      const id = ids.get(key) ?? ids.set(key, ids.size).size - 1;
      if (!(top && only) && sizeOf.get(n)! >= MIN_SIZE) (at.get(id) ?? at.set(id, []).get(id)!).push({ page, node: n });
      return String(id);
    };
    p.content.forEach((c) => { if (typeof c !== 'string') walk(c, true); });
  });
  // The biggest first, so a block inside a shared one goes with it.
  const replaced = new Map<OutNode, OutNode>(); // block → its instance
  const inside = new Set<OutNode>();
  for (const places of [...at.values()].sort((a, b) => sizeOf.get(b[0].node)! - sizeOf.get(a[0].node)!)) {
    const live = places.filter((p) => !inside.has(p.node));
    if (live.length < 2) continue;
    const made = component(live.map((p) => p.node), taken);
    if (!made) continue;
    taken.add(made.name);
    files[`src/components/${made.name}.astro`] = made.source;
    live.forEach((p, i) => {
      replaced.set(p.node, { tag: made.name, attrs: {}, classes: [], children: [], expr: made.props[i] });
      const mark = (n: Node) => { if (typeof n !== 'string') { inside.add(n); n.children.forEach(mark); } };
      mark(p.node);
      if (!imports[p.page].includes(made.name)) imports[p.page].push(made.name);
    });
  }
  const swap = (n: Node): Node => (typeof n === 'string' ? n : replaced.get(n) ?? { ...n, children: n.children.map(swap) });
  return { files, contents: pages.map((p) => p.content.map(swap)), imports };
}

/** The component the instances share, and each instance's props (only where it differs from the first) — or null. */
function component(nodes: OutNode[], taken: Set<string>): { name: string; source: string; props: Array<Record<string, string>> } | null {
  const props: Array<{ name: string; values: string[] }> = [];
  const prop = (base: string, values: string[]) => {
    const name = fresh(base, (n) => props.some((p) => p.name === n));
    props.push({ name, values });
    return name;
  };
  const expr = (value: string): OutNode => ({ tag: '#expr', attrs: {}, classes: [], children: [], expr: { value } });
  // The master: the first instance, with a prop wherever the instances differ.
  const master = (ns: Node[]): Node | null => {
    const [f] = ns;
    if (typeof f === 'string') return f;
    const els = ns as OutNode[];
    const attrs = { ...f.attrs };
    const exprs: Record<string, string> = { ...(f.expr ?? {}) };
    for (const a of ['src', 'alt']) {
      if (f.tag !== 'img' || els.every((e) => e.attrs[a] === f.attrs[a])) continue;
      delete attrs[a];
      exprs[a] = valueExpr(prop(`img${a[0].toUpperCase()}${a.slice(1)}`, els.map((e) => e.attrs[a] ?? '')), JSON.stringify(f.attrs[a] ?? ''));
    }
    const own = { ...f, attrs, ...(Object.keys(exprs).length ? { expr: exprs } : {}) };
    const tag = camel(f.tag.toLowerCase());
    const differs = f.children.some((c, i) => typeof c === 'string' && els.some((e) => e.children[i] !== c));
    // The element's text: its only content → `<tag>Text`; beside inline markup → `<tag>Html` (the editor's two forms).
    if (differs && f.children.length === 1) {
      return { ...own, children: [expr(valueExpr(prop(`${tag}Text`, els.map((e) => e.children[0] as string)), JSON.stringify(f.children[0])))] };
    }
    if (differs) {
      const name = prop(`${tag}Html`, els.map((e) => html(e.children)));
      const markup = f.children.map((c) => (typeof c === 'string' ? textOut(c) : renderNode(c, 0, true))).join('');
      return { ...own, children: [expr(markupForm(name, markup).slice(1, -1))] };
    }
    const children: Node[] = [];
    for (let i = 0; i < f.children.length; i++) {
      const c = master(els.map((e) => e.children[i]));
      if (c === null) return null;
      children.push(c);
    }
    return { ...own, children };
  };
  const root = master(nodes);
  if (!root || typeof root === 'string') return null;
  const base = nameFromText(firstText(nodes[0]) ?? firstText(nodes[0], false) ?? '');
  const name = fresh(/^[A-Z]/.test(base) ? base : `Block${base}`, (n) => taken.has(n));
  const decl = props.length ? `interface Props {\n${props.map((p) => `  ${p.name}?: string;`).join('\n')}\n}\n` : '';
  return {
    name,
    source: `${decl ? `---\n${decl}---\n` : ''}${renderNode(root, 0)}\n`,
    props: nodes.map((_, i) => Object.fromEntries(props.filter((p) => p.values[i] !== p.values[0]).map((p) => [p.name, JSON.stringify(p.values[i])]))),
  };
}
