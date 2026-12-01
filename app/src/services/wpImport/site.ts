/**
 * WordPress import: what most pages share → one layout with header and footer components
 * (docs/plans/2026-11-26-wordpress-import-growth-ledger.md, E).
 * The page column is the wrapper chain under <body>: at each level, the element the largest group of pages has as the
 * only child they all share (no text beside it). A child some of them lack (an infinite-scroll bar on the home page) is
 * that page's own part beside the wrapper: it goes to a named slot there (`before-<level>`, `after-<level>`). A page
 * outside the chain (a landing page on a blank template) is `bare`: the layout renders only its content.
 * The column's leading and trailing children shared by the largest group are the header and the footer; a page outside
 * that group has none (`noHeader` / `noFooter`) and keeps whatever it has as its own content. "Shared" is rendered
 * alike — or alike but for links: which one carries a second class list ("you are here": the one a link has on its own
 * target page, else the rarer one — a section can be most of the site), or a link built from the page's own address (a
 * language switcher, "share this page").
 */
import type { OutNode } from './decode';

type Node = OutNode | string;
export interface Site {
  /** The wrapper chain under <body>, outermost first (children not used). */
  frame: OutNode[];
  header: OutNode[];
  footer: OutNode[];
  /** slots: each page's own parts beside the wrappers, by slot name. */
  pages: Array<{ content: Node[]; active: string; slots: Record<string, OutNode[]>;
    /** Outside the wrappers most pages share: the layout renders only this page's content. */ bare?: true;
    /** It doesn't have the shared header / footer (it has none, or another one in its content). */ noHeader?: true; noFooter?: true }>;
}
interface Page { route: string; /** Its live address. */ url: string }

const MIN_PAGES = 3; // two pages alike is no evidence of chrome
/** A group's part is the site's when the group is at least 3 pages and half of the pages it could be. */
const enough = (group: number, of: number) => group >= MIN_PAGES && group * 2 >= of;
/** Are two parts rendered alike? `loose`: but for links' looks and targets — what `variant` may still make one template
 *  of. Stops at the first difference. (Never a string of the whole subtree: nested JSON escapes every quote once more per
 *  level, 2^depth bytes — a deep page-builder page took the renderer down.) */
function alike(a: Node, b: Node, loose: boolean): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  const link = loose && a.tag === 'a';
  const own = (n: OutNode) => JSON.stringify(link ? { ...n.attrs, href: '' } : [n.attrs, n.classes]);
  return a.tag === b.tag && (a.raw ?? '') === (b.raw ?? '') && a.children.length === b.children.length && own(a) === own(b)
    && a.children.every((c, i) => alike(c, b.children[i], loose));
}
/** A part's size, in nodes and letters: parts of different sizes are not alike. Pages' own content — compared where the
 *  shared header ends — nearly always differs in it, so it is told apart by one walk, with nothing kept. */
const weight = (n: Node): number => (typeof n === 'string' ? n.length : n.children.reduce((w, c) => w + weight(c), 1009 + (n.raw?.length ?? 0)));
const shell = (n: OutNode) => JSON.stringify([n.tag, n.attrs, n.classes]);

/** Every page's link as one expression of the page's own address — `pre + address + post` — or null when the links
 *  aren't that. The address is the live page's, as the live site writes it (its slugs percent-encoded), without its last
 *  slash: whether the site ends addresses with one is its habit, kept as written after the address (the home link may
 *  differ). Widest form first — the whole address (also percent-encoded, as in a share link), then the path alone — so
 *  the old origin is never frozen into the constant where the copy can write its own. */
function ownAddress(hrefs: string[], pages: Page[]): string | null {
  const bare = (x: string) => x.replace(/\/$/, '');
  const path = "Astro.url.pathname.replace(/\\/$/, '')";
  const full = "new URL(Astro.url.pathname, Astro.site ?? Astro.url).href.replace(/\\/$/, '')";
  const forms: Array<[(p: Page) => string, string]> = [[(p) => encodeURIComponent(bare(p.url)), `encodeURIComponent(${full})`], [(p) => bare(p.url), full],
    [(p) => bare(new URL(p.url, 'http://x').pathname), path]];
  const long = pages.reduce((best, p, i) => (p.route.length > pages[best].route.length ? i : best), 0); // the home page's address is in every other
  const slash = hrefs[long].endsWith('/') ? '/' : '';
  const links = hrefs.map(bare);
  for (const [address, expr] of forms) {
    const at = links[long].lastIndexOf(address(pages[long]));
    if (at < 0) continue;
    const pre = links[long].slice(0, at);
    const post = links[long].slice(at + address(pages[long]).length);
    if (links.every((h, i) => h === pre + address(pages[i]) + post)) return [pre, expr, post + slash].map((x, i) => (i === 1 ? x : x && JSON.stringify(x))).filter(Boolean).join(' + ');
  }
  return null;
}

/** Parts that are equal except for links → one template: a link's class list switches on `active`; a link that is a
 *  constant plus the page's own address is that expression. */
function variant(parts: OutNode[], pages: Page[]): { node: OutNode; actives: string[] } | null {
  const actives = parts.map(() => '');
  const routes = pages.map((p) => p.route);
  // The parts are alike but for links (`alike`, loose): only a link's classes and target are left to decide.
  const walk = (nodes: Node[]): Node | null => {
    const [first] = nodes;
    if (typeof first === 'string') return first;
    const els = nodes as OutNode[];
    const children: Node[] = [];
    for (let k = 0; k < first.children.length; k++) {
      const child = walk(els.map((n) => n.children[k]));
      if (child === null) return null;
      children.push(child);
    }
    const lists = els.map((n) => n.classes.join(' '));
    const kinds = [...new Set(lists)];
    const hrefs = els.map((n) => n.attrs.href);
    if (hrefs.some((h) => h !== hrefs[0])) { // a link per page: only one built from the page's own address is one template
      const own = kinds.length === 1 && hrefs.every((h) => h !== undefined) ? ownAddress(hrefs, pages) : null;
      const { href: _href, ...attrs } = first.attrs;
      return own ? { ...first, attrs, children, expr: { href: own } } : null;
    }
    if (kinds.length === 1) return { ...first, children };
    const href = first.attrs.href;
    if (href === undefined || kinds.length > 2) return null;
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

/** The wrapper one level down: the element the largest group of pages (all of them, or at least 3 and half of `of`) has
 *  as the only child they all share. → those pages (indices into `kids`) and where it sits in each; else null. */
function wrapperOf(kids: Node[][], of: number): { members: number[]; at: number[] } | null {
  const shells = kids.map((k) => k.map((c) => (typeof c === 'string' ? null : shell(c)))); // null: text
  const having = new Map<string, Set<number>>(); // shell → the pages with such a child
  shells.forEach((k, p) => k.forEach((x) => { if (x !== null) having.set(x, (having.get(x) ?? new Set()).add(p)); }));
  const tried = new Set<string>();
  for (const group of [...having.values()].sort((a, b) => b.size - a.size)) {
    if (group.size !== kids.length && !enough(group.size, of)) break;
    const members = [...group];
    if (tried.has(members.join())) continue;
    tried.add(members.join());
    const everywhere = new Set([...having].flatMap(([x, pages]) => (members.every((p) => pages.has(p)) ? [x] : [])));
    const own = members.map((p) => kids[p].filter((_, i) => shells[p][i] === null || everywhere.has(shells[p][i]!)));
    if (own.every(([w, ...more]) => !more.length && typeof w !== 'string' && w && shell(w) === shell(own[0][0] as OutNode))) {
      return { members, at: members.map((p, i) => kids[p].indexOf(own[i][0])) };
    }
  }
  return null;
}

export function splitSite(input: Array<{ route: string; url?: string; body: OutNode }>): Site {
  const pages = input.map((p): Page => ({ route: p.route, url: p.url ? new URL(p.url).href : p.route }));
  const frame: OutNode[] = [];
  const slots = input.map((): Record<string, OutNode[]> => ({}));
  let framed = input.map((_, p) => p); // the pages inside the wrappers found so far
  const column = input.map((p) => p.body); // each framed page's innermost wrapper
  for (;;) {
    const kids = framed.map((p) => (column[p].raw ? [] : column[p].children.filter((c) => typeof c !== 'string' || c.trim() !== '')));
    const level = wrapperOf(kids, input.length);
    if (!level) break;
    level.members.forEach((m, i) => {
      const [p, k, at] = [framed[m], kids[m], level.at[i]];
      const own = { before: k.slice(0, at), after: k.slice(at + 1) } as Record<string, OutNode[]>;
      for (const side in own) if (own[side].length) slots[p][`${side}-${frame.length}`] = own[side];
      column[p] = k[at] as OutNode;
    });
    framed = level.members.map((m) => framed[m]);
    frame.push(column[framed[0]]);
  }
  const kidsOf = (p: number) => column[p].children;
  const actives = input.map(() => '');
  /** The part at `index` of each page shared by the largest group of `members`; a page with no part there (or one
   *  under `floor`: its header's) is not in it. */
  const shared = (members: number[], index: (p: number) => number, floor: (p: number) => number = () => 0): { node: OutNode; members: number[] } | null => {
    const parts = members.flatMap((p) => {
      const node = index(p) >= floor(p) ? kidsOf(p)[index(p)] : undefined;
      return node !== undefined && typeof node !== 'string' ? [{ p, node, weight: weight(node) }] : [];
    });
    const largest = (loose: boolean) => {
      const groups: Array<typeof parts> = []; // first seen first
      const sized = new Map<number, Array<typeof parts>>();
      for (const part of parts) {
        const near = sized.get(part.weight) ?? sized.set(part.weight, []).get(part.weight)!;
        let group = near.find((g) => alike(g[0].node, part.node, loose));
        if (!group) { group = []; near.push(group); groups.push(group); }
        group.push(part);
      }
      return groups.reduce<typeof parts>((best, g) => (g.length > best.length ? g : best), []);
    };
    const same = largest(false);
    if (enough(same.length, framed.length)) return { node: same[0].node, members: same.map((x) => x.p) };
    const loose = largest(true);
    if (!enough(loose.length, framed.length)) return null;
    const made = variant(loose.map((x) => x.node), loose.map((x) => pages[x.p]));
    if (!made || made.actives.some((a, i) => actives[loose[i].p] && a && actives[loose[i].p] !== a)) return null;
    made.actives.forEach((a, i) => { if (a) actives[loose[i].p] = a; });
    return { node: made.node, members: loose.map((x) => x.p) };
  };
  const header: OutNode[] = [];
  const footer: OutNode[] = [];
  let withHeader = framed;
  let withFooter = framed;
  for (let part; (part = shared(withHeader, () => header.length)); withHeader = part.members) header.push(part.node);
  const top = new Set(withHeader); // the pages under the header (every use is times header.length: no header, no effect)
  for (let part; (part = shared(withFooter, (p) => kidsOf(p).length - 1 - footer.length, (p) => (top.has(p) ? header.length : 0))); withFooter = part.members) footer.unshift(part.node);
  const [inFrame, bottom] = [new Set(framed), new Set(withFooter)];
  return {
    frame, header, footer,
    pages: input.map(({ body }, p) => {
      if (!inFrame.has(p)) return { content: body.children, active: '', slots: {}, bare: true as const };
      const k = kidsOf(p);
      return {
        content: k.slice(top.has(p) ? header.length : 0, k.length - (bottom.has(p) ? footer.length : 0)), active: actives[p], slots: slots[p],
        ...(header.length && !top.has(p) ? { noHeader: true as const } : {}), ...(footer.length && !bottom.has(p) ? { noFooter: true as const } : {}),
      };
    }),
  };
}
