/**
 * WordPress import: a block repeated on pages (a call to action, a feature card, a part many pages share) → one
 * component in the editor's override shape (utils/propOverrides): an element's text, an <img>'s src / alt read
 * `Astro.props.<tag><Kind> ?? <master value>`; each place the block stood holds an instance passing what differs there
 * (`h2Text={"…"}`, as the editor writes it). The instances have one shape (tags, classes, links), so they line up node
 * by node; a block whose differences the editor can't override (text beside other content, a link) stays as it is.
 */
import type { OutNode } from './decode';
import { renderNode } from './emit';

type Node = OutNode | string;
const MIN_SIZE = 6;
const size = (n: Node): number => (typeof n === 'string' ? 0 : 1 + n.children.reduce((s, c) => s + size(c), 0));
/** Everything but text and an image's src/alt. */
const shape = (n: Node): string => (typeof n === 'string' ? (n.trim() ? 'T' : JSON.stringify(n))
  : JSON.stringify([n.tag, n.classes, Object.entries(n.attrs).filter(([a]) => n.tag !== 'img' || (a !== 'src' && a !== 'alt')), n.raw ?? '',
    n.expr ?? null]) + `(${n.children.map(shape).join(',')})`);
const pascal = (s: string) => s.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 3)
  .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('');
const firstText = (n: Node, heading = true): string | undefined => (typeof n === 'string' ? (heading ? undefined : n.trim() || undefined)
  : (heading && /^h[1-6]$/.test(n.tag) ? firstText(n, false) : undefined) ?? n.children.map((c) => firstText(c, heading)).find(Boolean));

interface Site { route: string; content: Node[] }

export function extractComponents(pages: Site[], taken: Set<string>): { files: Record<string, string>; contents: Node[][]; imports: string[][] } {
  const files: Record<string, string> = {};
  const contents = pages.map((p) => p.content);
  const imports = pages.map((): string[] => []);
  // Every block big enough, by shape (not a page's own top-level content: that is the page); the biggest first, so a
  // block inside a shared one goes with it.
  const at = new Map<string, Array<{ page: number; node: OutNode }>>();
  pages.forEach((p, page) => {
    const walk = (n: Node, top: boolean) => {
      if (typeof n === 'string') return;
      if (!top && size(n) >= MIN_SIZE) at.set(shape(n), [...(at.get(shape(n)) ?? []), { page, node: n }]);
      n.children.forEach((c) => walk(c, false));
    };
    p.content.forEach((c) => walk(c, true));
  });
  const replaced = new Map<OutNode, OutNode>(); // block → its instance
  const inside = new Set<OutNode>();
  for (const [, places] of [...at].sort((a, b) => size(b[1][0].node) - size(a[1][0].node))) {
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
  return { files, contents: contents.map((c) => c.map(swap)), imports };
}

/** The component the instances share, and each instance's props (only where it differs from the first) — or null. */
function component(nodes: OutNode[], taken: Set<string>): { name: string; source: string; props: Array<Record<string, string>> } | null {
  const names = new Set<string>();
  const fresh = (base: string) => { let n = base; for (let i = 2; names.has(n); i++) n = `${base}${i}`; names.add(n); return n; };
  const props: Array<{ name: string; values: string[] }> = [];
  const prop = (base: string, values: string[]) => { const name = fresh(base); props.push({ name, values }); return name; };
  // The master: the first instance, with a prop wherever the instances differ.
  const master = (ns: Node[]): Node | null => {
    const [f] = ns;
    if (typeof f === 'string') return f;
    const els = ns as OutNode[];
    const attrs = { ...f.attrs };
    const expr: Record<string, string> = { ...(f.expr ?? {}) };
    for (const a of ['src', 'alt']) {
      if (f.tag !== 'img' || els.every((e) => e.attrs[a] === f.attrs[a])) continue;
      delete attrs[a];
      expr[a] = `Astro.props.${prop(`img${a[0].toUpperCase()}${a.slice(1)}`, els.map((e) => e.attrs[a] ?? ''))} ?? ${JSON.stringify(f.attrs[a] ?? '')}`;
    }
    const texts = f.children.map((c, i) => typeof c === 'string' && els.some((e) => e.children[i] !== c));
    if (texts.some(Boolean)) {
      // The editor overrides an element's text when it is the element's only content.
      if (f.children.length !== 1) return null;
      const name = prop(`${f.tag.replace(/[^a-z0-9]/gi, '')}Text`, els.map((e) => e.children[0] as string));
      return { ...f, attrs, ...(Object.keys(expr).length ? { expr } : {}), children: [{ tag: '#expr', attrs: {}, classes: [], children: [],
        expr: { value: `Astro.props.${name} ?? ${JSON.stringify(f.children[0])}` } }] };
    }
    const children: Node[] = [];
    for (let i = 0; i < f.children.length; i++) {
      const c = master(els.map((e) => e.children[i]));
      if (c === null) return null;
      children.push(c);
    }
    return { ...f, attrs, ...(Object.keys(expr).length ? { expr } : {}), children };
  };
  const root = master(nodes);
  if (!root || typeof root === 'string') return null;
  const base = pascal(firstText(nodes[0]) ?? firstText(nodes[0], false) ?? '') || 'Block';
  let name = /^[A-Z]/.test(base) ? base : `Block${base}`;
  for (let i = 2; taken.has(name); i++) name = `${/^[A-Z]/.test(base) ? base : `Block${base}`}${i}`;
  const decl = props.length ? `interface Props {\n${props.map((p) => `  ${p.name}?: string;`).join('\n')}\n}\n` : '';
  return {
    name,
    source: `${decl ? `---\n${decl}---\n` : ''}${renderNode(root, 0)}\n`,
    props: nodes.map((_, i) => Object.fromEntries(props.filter((p) => p.values[i] !== p.values[0]).map((p) => [p.name, JSON.stringify(p.values[i])]))),
  };
}
