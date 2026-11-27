/**
 * WordPress import: comments as data, rendered by one component (growth ledger, S29–S39). The captured samples say how a
 * comment looks: its items are found by the ids WordPress gives them, one template is inferred across them, and each
 * of its fields is learned from the comment's facts (learn.ts) — written into the component as an expression, so the
 * data stays what a comment is: who, when, what.
 */
import { toHtml, type OutNode } from './decode';
import { renderNode } from './emit';
import { toOut } from './bind';
import { learnMost, write, type Facts, type Part, type Recipe } from './learn';
import { proseCss, proseRules } from './mdx';
import { FAMILIES, dateFacts, findBody, flag, forHtml, fromHtml, remoteHtml, withForms } from './pour';
import { inferTemplate, lookFields } from './template';
import type { WpComment } from './siteContent';
import type { Starts } from './screens';

type Node = OutNode | string;
/** Where a page's comments were: the component stands there. */
export const COMMENTS: OutNode = { tag: 'Comments', attrs: {}, classes: [], children: [], expr: { of: 'post.id' } };
const HOLE: OutNode = { tag: '#hole', attrs: {}, classes: [], children: [] };
const SELF: OutNode = { tag: 'Astro.self', attrs: {}, classes: [], children: [], expr: { of: 'of', parent: 'c.id', depth: 'depth + 1' } };

export interface FoundItem { id: number; /** The comment it stands under in the page (0: none). */ under: number; depth: number;
  /** The item without its replies. */ own: OutNode; /** The element that held its replies (emptied); null: they stood among other things. */ replies?: OutNode | null }
export interface FoundComments { /** The page with COMMENTS where they were. */ content: Node[]; /** The element that held the top-level items. */ box: OutNode | null; items: FoundItem[] }

/** The holes filled: `put` where the first of them was, the others gone. An element that held nothing but holes is their
 *  box: it goes whole (`box`, emptied) and `put` stands in its place. */
function settle(nodes: Node[], put: Node[]): { nodes: Node[]; box?: OutNode | null } {
  let box: OutNode | null | undefined;
  const visit = (list: Node[]): Node[] => {
    const first = box === undefined ? list.indexOf(HOLE) : -1;
    if (first >= 0) box = null;
    return list.flatMap((n, k): Node[] => {
      if (n === HOLE) return k === first ? put : [];
      if (typeof n === 'string' || n.raw !== undefined) return [n];
      // …but for decorations (an empty element: a clearfix a theme draws with ::after), which go with it.
      if (box === undefined && n.children.includes(HOLE) && n.children.every((c) => c === HOLE || (typeof c === 'string' ? !c.trim() : c.raw === undefined && !c.children.length))) {
        box = { ...n, children: [] };
        return put;
      }
      return [{ ...n, children: visit(n.children) }];
    });
  };
  return { nodes: visit(nodes), box };
}

/** Each comment's item (the outermost element with its id) lifted out, a hole left where it was. */
function carve(nodes: Node[], self: number, depth: number, found: FoundItem[]): Node[] {
  return nodes.map((n): Node => {
    if (typeof n === 'string' || n.raw !== undefined) return n;
    const id = Number(n.attrs.id?.match(/(?:^|-)comment-(\d+)$/)?.[1] ?? 0);
    if (!id || id === self) return { ...n, children: carve(n.children, self, depth, found) };
    const item: FoundItem = { id, under: self, depth, own: n };
    found.push(item); // before its replies: the page's order
    const inner = settle(carve(n.children, id, depth + 1, found), []);
    item.own = { ...n, children: inner.nodes };
    if (inner.box !== undefined) item.replies = inner.box;
    return HOLE;
  });
}

/** The comments a captured page shows (S30): the elements whose `id` ends in `comment-<number>` — WordPress's own
 *  convention, a pingback's too (it isn't in the data: it goes with the list, S36). null: none of them is one of `ids`,
 *  the post's comments. */
export function findComments(content: Node[], ids: ReadonlySet<number>): FoundComments | null {
  const items: FoundItem[] = [];
  const carved = carve(content, 0, 1, items);
  if (!items.some((i) => ids.has(i.id))) return null;
  const { nodes, box } = settle(carved, [COMMENTS]);
  return { content: nodes, box: box ?? null, items };
}

// ── The component ───────────────────────────────────────────────────────────────────────────────────────────────────
const most = (values: string[]): string | undefined => {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
};
const MIN_ITEMS = 3;
const avatarId = (avatar: string) => avatar.split('/').pop()!.split('?')[0];
const SPLITS = ['has:url', 'has:replies', 'is:top', 'depth'];
function commentFacts(c: WpComment, at: { path: string; link: string; depth: number; replied: boolean; lang: string }): Facts {
  return { ...withForms({ author: c.author, url: c.url, avatar: c.avatar, avatarId: avatarId(c.avatar), id: String(c.id), path: at.path, link: at.link, date: c.date, day: c.date.slice(0, 10) }),
    ...dateFacts(c.date, at.lang), 'has:url': flag(c.url), 'has:replies': flag(at.replied), 'is:top': flag(at.depth === 1), depth: String(at.depth) };
}

// A fact as the component reads it from a comment `c`; a fact with no expression (a date's parts) is written per comment at import.
const READS: Record<string, string> = { author: 'c.author', url: 'c.url', avatar: 'c.avatar', avatarId: 'avatarId(c)', id: 'c.id', path: 'Astro.url.pathname', link: 'link', date: 'c.date',
  day: 'c.date.slice(0, 10)', 'has:url': 'c.url', 'has:replies': 'mine.some((x) => x.parent === c.id)', 'is:top': 'depth === 1', depth: 'depth' };
const FORMS: Record<string, (x: string) => string> = { uri: (x) => `uri(${x})`, form: (x) => `uri(${x}).replace(/%20/g, '+')`, html: (x) => `esc(${x})`, bare: (x) => `${x}.replace(/^https?:\\/\\//, '')`,
  href: (x) => `href(${x})` };
function reads(fact: string): string | null {
  const [name, form] = fact.split('|');
  const base = READS[name];
  return !base ? null : form ? FORMS[form]?.(`String(${base})`) ?? null : base;
}
function partsJs(parts: Part[] | null): string | null {
  if (!parts) return 'undefined'; // no value: the part isn't shown
  if (parts.every((p) => typeof p === 'string')) return JSON.stringify(parts.join(''));
  if (parts.length === 1) return reads((parts[0] as { fact: string }).fact);
  const out = parts.map((p) => (typeof p === 'string' ? p.replace(/[`\\]|\$\{/g, '\\$&') : reads(p.fact) === null ? null : `\${${reads(p.fact)}}`));
  return out.includes(null) ? null : `\`${out.join('')}\``;
}
/** A recipe as an expression over `c`; null when a fact of it has none. */
function recipeJs(r: Recipe): string | null {
  if (r.by === undefined) return partsJs(r.parts);
  const cases = Object.entries(r.cases!).map(([value, parts]) => [value, partsJs(parts)] as const);
  const rest = partsJs(r.parts);
  if (!READS[r.by] || rest === null || cases.some(([, js]) => js === null)) return null;
  const yes = cases.find(([v]) => v === '1')?.[1];
  const no = cases.find(([v]) => v === '')?.[1];
  if (r.by.includes(':') && yes && no) return `(${READS[r.by]} ? ${yes} : ${no})`;
  return `({ ${cases.map(([v, js]) => `${JSON.stringify(v)}: ${js}`).join(', ')} }[String(${READS[r.by]})] ?? ${rest})`;
}

export interface CommentsInput { /** The collection. */ name: string; Name: string; lang: string; /** Absolute address → the copy's route. */ links: Map<string, string>; starts?: Starts;
  /** A value the copy holds back as the site had it (a downloaded picture's address). */ remote?: (value: string) => string;
  /** The captured pages that show comments. */ samples: Array<{ found: FoundComments; comments: WpComment[]; path: string; link: string }>;
  /** Every entry of the collection with its comments. */ entries: Array<{ id: string; link: string; comments: WpComment[] }> }

/** The data file, and — when a sample showed comments — the component and its bodies' prose CSS. `unlearned`: what of an
 *  item no recipe writes. */
export function buildComments({ name, Name, lang, links, starts, remote = (v) => v, samples, entries }: CommentsInput): { files: Record<string, string>; shown: boolean; unlearned: string[] } {
  const files: Record<string, string> = {};
  const scope = `wp-prose-${name}-comments`;
  // Every found item with its comment, its body set aside (found by the comment's own words).
  const items = samples.flatMap((s) => {
    const byId = new Map(s.comments.map((c) => [c.id, c]));
    const replied = new Set(s.found.items.map((i) => i.under));
    return s.found.items.flatMap((i) => {
      const c = byId.get(i.id);
      const body = c && findBody([i.own], c.html);
      return c && body ? [{ ...body, facts: commentFacts(c, { path: s.path, link: s.link, depth: i.depth, replied: replied.has(i.id), lang }) }] : [];
    });
  });
  // One template across them: comments are one thing, so what differs between them — a reply's look, the post
  // author's — is a value (template.ts `looks`).
  const infer = (list: typeof items) => (list.length >= MIN_ITEMS ? inferTemplate(list.map((i) => ({ route: '', content: i.content, body: i.body })), { looks: 'values' }) : null);
  let usable = items;
  let t = infer(usable);
  if (t?.outliers.length) { // an item built differently (many parts of its own) is no sample
    usable = usable.filter((_, k) => !t!.outliers.includes(k));
    t = infer(usable);
  }
  const [root] = t?.root.length === 1 && t.root[0].k === 'el' ? t.root : [];
  // Each field: its recipe as an expression, or written per comment (`when`: a date as the site writes it).
  const binds = new Map<string, string>();
  const written: Array<{ key: string; recipe: Recipe; html: boolean }> = [];
  const unlearned: string[] = [];
  const looks = t && root ? lookFields(t.root) : new Set<string>();
  if (t && root) for (const f of t.fields) {
    if (f.kind === 'list') { unlearned.push(f.name); continue; }
    const html = f.kind === 'html';
    // Every item was looked at: one without a value doesn't show that part (null), which a recipe must explain.
    const values = t.entries.map((e) => { const v = e.values[f.name]; return v === undefined ? null : f.kind === 'boolean' ? flag(v) : html ? remoteHtml(toHtml(v as Node[]), remote) : remote(String(v)); });
    const recipe = learnMost(values, usable.map((i) => (html ? forHtml(i.facts) : i.facts)), SPLITS, FAMILIES);
    // A look no recipe writes is the commonest one, a part that comes and goes is there or not as on most items: a
    // comment is never left without its look or its frame.
    if (!recipe && (looks.has(f.name) || f.kind === 'boolean')) { binds.set(f.name, JSON.stringify(most(values.map((v) => v ?? '')) ?? '')); continue; }
    if (!recipe) { unlearned.push(f.name); continue; }
    const js = recipeJs(recipe);
    if (js !== null) { binds.set(f.name, js); continue; }
    const key = `when${written.length ? written.length + 1 : ''}`;
    written.push({ key, recipe, html });
    binds.set(f.name, `c.${key}`);
  }
  const plainWhen = (date: string) => { // a language Intl doesn't know (`en_US`): English
    const at = new Date(`${date}Z`);
    const how = { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' } as const;
    const text = (() => { try { return at.toLocaleString(lang, how); } catch { return at.toLocaleString('en-US', how); } })();
    return text.replace(/\s/g, ' '); // Intl's narrow space before AM is a plain one
  };

  // The data (S29): each entry's comments, a reply whose parent isn't there standing at the top.
  const tops = samples.map((s) => s.found.items.flatMap((i) => (i.under === 0 ? s.comments.find((c) => c.id === i.id)?.date ?? [] : []))).filter((dates) => dates.length > 1);
  const newestFirst = tops.length > 0 && tops.every((dates) => dates.every((d, k) => k === 0 || d <= dates[k - 1]) && dates[0] !== dates[dates.length - 1]); // S35
  const data = entries.flatMap((e) => {
    if (!e.comments.length) return [];
    const byId = new Map(e.comments.map((c) => [c.id, c]));
    const replied = new Set(e.comments.map((c) => c.parent));
    const depth = (c: WpComment, seen = 0): number => (byId.has(c.parent) && seen < 20 ? 1 + depth(byId.get(c.parent)!, seen + 1) : 1);
    const path = links.get(e.link) ?? new URL(e.link).pathname;
    const list = (newestFirst ? [...e.comments].reverse() : e.comments).map((c) => {
      const facts = written.length ? commentFacts(c, { path, link: e.link, depth: depth(c), replied: replied.has(c.id), lang }) : {};
      return { id: c.id, parent: byId.has(c.parent) ? c.parent : 0, author: c.author, url: c.url, avatar: c.avatar, date: c.date,
        ...(root ? Object.fromEntries(written.map((w) => [w.key, write(w.recipe, w.html ? forHtml(facts) : facts) ?? ''])) : { when: plainWhen(c.date) }),
        html: toHtml(fromHtml(c.html, { page: e.link, links, look: () => [] })) };
    });
    return [`${JSON.stringify(e.id)}: ${JSON.stringify(list)}`];
  });
  files[`src/data/${name}-comments.json`] = `{\n${data.join(',\n')}\n}\n`; // an entry a line: a diff shows the post that changed
  if (!samples.length) return { files, shown: false, unlearned };

  // The item: the samples' own (its fields bound, its replies after it), else a plain one (S34).
  const bodies = usable.map((i) => i.body);
  const rules = root ? proseRules(bodies) : new Map<string, string[]>();
  if (rules.size) files[`src/styles/${scope}.css`] = proseCss(scope, rules, starts);
  const data$ = (n: Node): Node => (typeof n === 'string' ? n : n.tag === 'Content' ? { tag: 'Fragment', attrs: {}, classes: [], children: [], expr: { 'set:html': 'c.html' } }
    : { ...n, children: n.children.map(data$) });
  const el = (tag: string, children: Node[], expr?: Record<string, string>, classes: string[] = []): OutNode => ({ tag, attrs: {}, classes, children, ...(expr ? { expr } : {}) });
  const item = root ? data$(toOut(root, (f) => binds.get(f) ?? 'undefined', () => 'null', scope)) as OutNode
    : el('li', [el('p', [el('strong', [el('#expr', [], { value: 'c.author' })]), ' · ', el('#expr', [], { value: 'c.when' })]), el('div', [data$(el('Content', [])) as OutNode])], { id: '`comment-${c.id}`' });
  const markup = renderNode({ ...item, children: [...item.children, SELF] }, 3);
  // The list at the top and the list of replies, each as the samples have it (the most common); none: a box that isn't one.
  const boxOf = (b: OutNode) => JSON.stringify({ tag: b.tag, class: b.classes.join(' ') });
  const top = most(samples.flatMap((s) => (s.found.box ? [boxOf(s.found.box)] : []))) ?? JSON.stringify({ tag: 'div', class: 'contents' });
  const nested = most(samples.flatMap((s) => s.found.items.flatMap((i) => (i.replies ? [boxOf(i.replies)] : [])))) ?? top;
  const uses = (helper: string) => markup.includes(`${helper}(`);
  files[`src/components/${Name}/Comments.astro`] = `---
import all from '../../data/${name}-comments.json';
${rules.size ? `import '../../styles/${scope}.css';\n` : ''}interface Props { of: string; parent?: number; depth?: number }
const { of, parent = 0, depth = 1 } = Astro.props;
const mine: any[] = (all as Record<string, any[]>)[of] ?? [];
const list = mine.filter((c) => c.parent === parent);
const box = depth === 1 ? ${top} : ${nested};
const Box = box.tag;
${uses('esc') ? 'const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);\n' : ''}${uses('uri') ? 'const uri = (s: string) => encodeURIComponent(s).replace(/[!\'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);\n' : ''}${uses('avatarId') ? "const avatarId = (c: { avatar: string }) => c.avatar.split('/').pop()!.split('?')[0];\n" : ''}${uses('href') ? 'const href = (u: string) => { try { return new URL(u).href; } catch { return u; } };\n' : ''}${/\blink\b/.test(markup.replace(/"[^"]*"/g, '')) ? 'const link = new URL(Astro.url.pathname, Astro.site ?? Astro.url).href;\n' : ''}---
{list.length > 0 && (
  <Box class={box.class}>
    {list.map((c) => (
${markup}
    ))}
  </Box>
)}
`;
  return { files, shown: true, unlearned };
}
