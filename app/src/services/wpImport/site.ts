/**
 * WordPress import: what every page shares → one layout with header and footer components.
 * The page column is the wrapper chain under <body> (a single element child, no text, the same tag/classes/attrs on every
 * page). A child whose tag/classes/attrs some page lacks (an infinite-scroll bar on the home page) is that page's own
 * part beside the wrapper: it goes to a named slot there (`before-<level>`, `after-<level>`). The column's leading and
 * trailing children rendered alike on every page are the header and the footer. A part that
 * differs only by which link carries a second class list ("you are here") is one component with an `active` prop. A
 * link's active look is the one it has on its own target page (else the rarer one): a section can be most of the site.
 */
import type { OutNode } from './decode';

export interface Site {
  /** The wrapper chain under <body>, outermost first (children not used). */
  frame: OutNode[];
  header: OutNode[];
  footer: OutNode[];
  /** slots: each page's own parts beside the wrappers, by slot name. */
  pages: Array<{ content: Array<OutNode | string>; active: string; slots: Record<string, OutNode[]> }>;
}

const MIN_PAGES = 3; // two pages alike is no evidence of chrome
const key = (n: OutNode | string): string => (typeof n === 'string' ? JSON.stringify(n) : JSON.stringify([n.tag, n.attrs, n.classes, n.raw ?? '', n.children.map(key)]));
const shell = (n: OutNode) => JSON.stringify([n.tag, n.attrs, n.classes]);

/** Parts that are equal except for the class list of links: one template whose links switch on `active`. */
function activeVariant(parts: OutNode[], routes: string[]): { node: OutNode; actives: string[] } | null {
  const actives = parts.map(() => '');
  const walk = (nodes: Array<OutNode | string>): OutNode | string | null => {
    const [first] = nodes;
    if (typeof first === 'string') return nodes.every((n) => n === first) ? first : null;
    const els = nodes as OutNode[];
    if (!els.every((n) => typeof n !== 'string' && n.tag === first.tag && JSON.stringify(n.attrs) === JSON.stringify(first.attrs)
      && n.children.length === first.children.length && (n.raw ?? '') === (first.raw ?? ''))) return null;
    const children: Array<OutNode | string> = [];
    for (let k = 0; k < first.children.length; k++) {
      const child = walk(els.map((n) => n.children[k]));
      if (child === null) return null;
      children.push(child);
    }
    const lists = els.map((n) => n.classes.join(' '));
    const kinds = [...new Set(lists)];
    if (kinds.length === 1) return { ...first, children };
    const href = first.attrs.href;
    if (first.tag !== 'a' || href === undefined || kinds.length > 2) return null;
    const home = routes.indexOf(href);
    const count = (c: string) => lists.filter((l) => l === c).length;
    if (home < 0 && count(kinds[0]) === count(kinds[1])) return null;
    const on = home >= 0 ? lists[home] : count(kinds[0]) < count(kinds[1]) ? kinds[0] : kinds[1];
    const normal = kinds.find((k) => k !== on)!;
    for (const [p, l] of lists.entries()) {
      if (l !== on) continue;
      if (actives[p] && actives[p] !== href) return null; // one place a page is "at"
      actives[p] = href;
    }
    return { ...first, children, expr: { class: `active === ${JSON.stringify(href)} ? ${JSON.stringify(on)} : ${JSON.stringify(normal)}` } };
  };
  const node = walk(parts);
  return node && typeof node !== 'string' ? { node, actives } : null;
}

export function splitSite(input: Array<{ route: string; body: OutNode }>): Site {
  const bodies = input.map((p) => p.body);
  const routes = input.map((p) => p.route);
  const frame: OutNode[] = [];
  const slots = bodies.map((): Record<string, OutNode[]> => ({}));
  let column = bodies;
  for (;;) {
    const kids = column.map((n) => (n.raw ? [] : n.children.filter((c) => typeof c !== 'string' || c.trim() !== '')));
    const shells = kids.map((k) => new Set(k.map((c) => (typeof c === 'string' ? '' : shell(c)))));
    const next = kids.map((k) => k.filter((c) => typeof c === 'string' || shells.every((s) => s.has(shell(c)))));
    if (!next.every(([n, ...more]) => !more.length && typeof n !== 'string' && n && shell(n) === shell(next[0][0] as OutNode))) break;
    kids.forEach((k, p) => {
      const at = k.indexOf(next[p][0]);
      const own = { before: k.slice(0, at), after: k.slice(at + 1) } as Record<string, OutNode[]>;
      for (const side in own) if (own[side].length) slots[p][`${side}-${frame.length}`] = own[side];
    });
    column = next.map(([n]) => n as OutNode);
    frame.push(column[0]);
  }
  const kids = column.map((n) => n.children);
  const actives = bodies.map(() => '');
  const shared = (i: (p: number) => number): OutNode | null => {
    const parts = kids.map((k, p) => k[i(p)]);
    if (parts.some((n) => n === undefined || typeof n === 'string')) return null;
    if (parts.every((n) => key(n) === key(parts[0]))) return parts[0] as OutNode;
    const variant = activeVariant(parts as OutNode[], routes);
    if (!variant || variant.actives.some((a, p) => actives[p] && a && actives[p] !== a)) return null;
    variant.actives.forEach((a, p) => { if (a) actives[p] = a; });
    return variant.node;
  };
  const header: OutNode[] = [];
  const footer: OutNode[] = [];
  if (bodies.length >= MIN_PAGES) {
    const shortest = Math.min(...kids.map((k) => k.length));
    for (let n; header.length < shortest && (n = shared(() => header.length)); ) header.push(n);
    for (let n; header.length + footer.length < shortest && (n = shared((p) => kids[p].length - 1 - footer.length)); ) footer.unshift(n);
  }
  return {
    frame, header, footer,
    pages: kids.map((k, p) => ({ content: k.slice(header.length, k.length - footer.length), active: actives[p], slots: slots[p] })),
  };
}
