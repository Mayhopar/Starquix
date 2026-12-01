/**
 * WordPress import: post types → content collections, in the editor's own shapes (core/collections, utils/blogBinding):
 * `src/content.config.ts` (glob loader, flat zod schema), `src/content/<c>/<id>.mdx` entries, one
 * `src/pages/<c>/[slug].astro` route (getStaticPaths + render + <Content />, `post.data.*` bindings), one component per
 * list item (`src/components/<C>/…Item.astro`), and the bodies' prose CSS.
 */
import type { OutNode } from './decode';
import type { Starts } from './screens';
import { toHtml } from './decode';
import { renderNode } from './emit';
import { proseCss, proseRules, ruleOf, toMdx } from './mdx';
import { buildComments, findComments, type FoundComments } from './comments';
import { learn, learnMost, write, type Facts, type Recipe } from './learn';
import { FAMILIES, findBody, forHtml, fromHtml, learnLooks, recordFacts, remoteHtml, splitsOf, termFacts, type Neighbour } from './pour';
import type { Term, WpComment, WpRecord } from './siteContent';
import { OWN_PARTS, fits, inferTemplate, instantiate, lookFields, withMarkup, type FieldDef, type Kind, type TChild, type Template } from './template';
import { itemFields, toOut } from './bind';
import { POST_KEYS } from '@/store/seo/headSeo';
import { emitBlogBinding, importStatementRe, insertAfterLastImport, replaceFrontmatter, UNBOUND, type BlogSort } from '@/utils/blogBinding';
import { cardEmitOptions } from '@/utils/cardAssignment';
import { CARD_FILE, DEFAULT_CARD, cardNameFor } from '@/utils/cardFields';
import { importSpecifierFor } from '@/utils/localStructural';
import { fresh } from './names';
import BLOG_SLOT from '../../../../preview-template/src/components/library/BlogSlot.astro?raw';
import type { PageSeo } from './head';
import type { WpIr } from './types';

type Node = OutNode | string;
export interface SitePage { route: string; /** Its sitemap type (post, page, product…), when the sitemap said. */ type?: string | null;
  head: WpIr['head']; /** Its SEO beyond title and description (head.ts). */ seo?: PageSeo;
  /** What the layout takes from this page besides its SEO (language, body classes, the active link), as attributes. */ attrs?: string;
  content: Node[];
  /** It has parts of its own beside the site's wrappers (layout slots): a page, not an entry. */
  beside?: boolean }
/** A Blog list on a page: its query (blogBinding's canonical shapes) and the card it renders. */
export interface Slot { collection: string; sort: BlogSort | null; limit: number | null; filter: { field: string; not?: boolean } | null; card: string }

/** The site's own data (growth ledger, S): what a collection's entries beyond the captured ones are poured from. */
export interface Poured {
  /** The records of each collection type (the API's name for it: `post`), newest first. */ records: Map<string, WpRecord[]>;
  /** By post id, oldest first. */ comments: Map<number, WpComment[]>;
  /** A record's route in the copy. */ routeOf: (link: string) => string;
  /** Absolute address → the copy's route: every captured page and every record. */ links: Map<string, string>;
  /** A value the copy holds, back as the site had it (a downloaded picture's address). */ remote: (value: string) => string;
  lang: string;
}
/** What pouring did and didn't, for the Import tab (report.ts NOTE). `poured`: collection, entries, captured, comments. */
export interface PourNote { what: 'poured' | 'unfilled' | 'pictures' | 'comments-hidden' | 'twins'; why: string }

const MIN_ENTRIES = 3;
const pascal = (s: string) => s.replace(/(^|[^a-zA-Z0-9])([a-zA-Z0-9])/g, (_m, _s, c: string) => c.toUpperCase());
const camelId = (s: string) => pascal(s).replace(/^./, (c) => c.toLowerCase()).replace(/^[^a-z]+/, '') || 'items';
const ZOD: Record<Kind, string> = { text: 'z.string()', url: 'z.string()', image: 'z.string()', html: 'z.string()', date: 'z.coerce.date()',
  boolean: 'z.boolean()', list: 'z.array(z.string())' };
const zod = (f: FieldDef) => `${f.kind === 'list' ? `z.array(${ZOD[f.of ?? 'text']})` : ZOD[f.kind]}${f.optional ? '.optional()' : ''}`;
// Dates (also inside lists) are written as ISO dates for z.coerce.date().
const value = (v: unknown, f: FieldDef): unknown => (f.kind === 'html' ? (typeof v === 'string' ? v : toHtml(v as Node[])) // a poured one is written as HTML already
  : f.kind === 'list' && f.of === 'html' ? (v as Array<Node[] | string>).map((x) => (Array.isArray(x) ? toHtml(x) : typeof x === 'string' ? x : '')) : v);
const yaml = (v: unknown, f: FieldDef) => (f.kind === 'date' ? String(v) : f.of === 'date' ? `[${(v as string[]).join(', ')}]` : JSON.stringify(value(v, f)));
/** Same prefix and suffix around the title on every entry → a template string instead of a field. */
function titleTemplate(t: Template, heads: string[]): string | null {
  const titles = t.entries.map((e) => e.values.title);
  if (!titles.every((v): v is string => typeof v === 'string' && v !== '')) return null;
  const at = heads.map((h, i) => h.indexOf(titles[i]));
  if (at.some((a) => a < 0)) return null;
  const pre = heads[0].slice(0, at[0]);
  const post = heads[0].slice(at[0] + titles[0].length);
  if (!heads.every((h, i) => h.slice(0, at[i]) === pre && h.slice(at[i] + titles[i].length) === post)) return null;
  const lit = (s: string) => s.replace(/[`\\$]/g, '\\$&');
  return `\`${lit(pre)}\${post.data.title}${lit(post)}\``;
}

/** Every items node of a template (lists inside optional parts and elements too). */
const itemsOf = (ts: TChild[]): Array<Extract<TChild, { k: 'items' }>> => ts.flatMap((t) =>
  t.k === 'items' ? [t] : t.k === 'el' ? itemsOf(t.children) : t.k === 'opt' ? itemsOf([t.child]) : []);
/** The field of an item's first link (its identity). */
const firstHref = (t: TChild): string | undefined => (t.k === 'el' ? t.attrFields.href ?? t.children.map(firstHref).find(Boolean)
  : t.k === 'opt' ? firstHref(t.child) : undefined);
/** An item holds '' / false where it shows nothing: the same as no value. */
const norm = (v: unknown) => (v === '' || v === false ? undefined : v);
/** A collection's card (utils/cardFields shape). */
const cardSource = (collection: string, markup: string) => `---
import type { CollectionEntry } from 'astro:content';
type Props = { post: CollectionEntry<'${collection}'> };
const { post } = Astro.props;
---
${markup}
`;

interface Built {
  segment: string; name: string; Name: string; t: Template; fields: FieldDef[]; values: Array<Record<string, unknown>>;
  ids: string[]; /** id → its index in ids / values. */ index: Map<string, number>; layoutProps: string;
  /** The live entries had structured data: the route gets the editor's own (emit.ts). */ structured: boolean;
  /** Each entry's route. */ routes: string[];
  /** Each entry's page head (its published time). */ heads: Array<WpIr['head']>;
  /** Lists (by name) that show other entries: whose, and the card that renders one. */
  links: Map<string, { target: Built; card: string }>;
  /** With the site's data (S): each entry's record — the captured ones first, as many as the template has entries —
   *  each captured entry's comments as its page showed them, and the fields no recipe writes. */
  records?: WpRecord[]; found?: Array<FoundComments | null>; unfilled: Set<string>; /** The look of each kind of element in a record's content (pour.ts learnLooks). */ looks?: Map<string, string[]>;
  /** …the fields a recipe was already looked for, and the fields the route writes by an expression of its own (a look)
   *  instead of the entry's value alone. */
  tried: Set<string>; bound: Map<string, string>;
}

/** A route's URL group: the pages under one first segment (/posts/…); date permalinks (/2002/06/…) are one group whatever
 *  the year ('' segment). null: a top-level page, a group of its own. */
function urlGroup(route: string): string | null {
  const segs = route.split('/').filter(Boolean);
  if (segs.length < 2) return null;
  return /^\d+$/.test(segs[0]) ? '' : segs[0];
}

/** The pages that may share one template: those of a sitemap type other than `page` (posts, products — whatever their
 *  URLs: /hello-world/, /news/a/), else those under one first URL segment. null: a page on its own. */
export function groupOf(route: string, type?: string | null): string | null {
  if (type && type !== 'page') return `type:${type}`;
  const url = urlGroup(route);
  return url === null ? null : `url:${url}`;
}

/** Per page, in order: true for a page on its own and for the first n pages of each group (one template). */
export function firstOfGroups(groups: Array<string | null>, n: number): boolean[] {
  const seen = new Map<string, number>();
  return groups.map((g) => {
    if (g === null) return true;
    seen.set(g, (seen.get(g) ?? 0) + 1);
    return seen.get(g)! <= n;
  });
}

/** Where a group's route lives: the first URL segment all its pages share (a name: /blog/…), else the site root (''). */
function folderOf(routes: string[]): string {
  const firsts = routes.map(urlGroup);
  return firsts.every((f) => f === firsts[0]) ? firsts[0] ?? '' : '';
}

export function buildCollections(pages: SitePage[], starts?: Starts, poured?: Poured): { files: Record<string, string>; entries: Set<number>;
  /** Route files whose entries had structured data. */ structured: string[];
  /** Pages with Blog lists: their content (a BlogSlot where each list was) and the slots' queries. */
  pages: Map<number, { content: Node[]; slots: Slot[] }>;
  notes: PourNote[]; /** Types the site's data has that couldn't be poured (S15): only their captured pages came in. */ unpoured: string[] } {
  const files: Record<string, string> = {};
  const entries = new Set<number>();
  const notes: PourNote[] = [];
  const unpoured: string[] = [];
  // The pages that may share one template — a hint: the fit check decides.
  const groups = new Map<string, { type?: string | null; all: number[] }>();
  pages.forEach((p, i) => {
    const key = groupOf(p.route, p.type);
    // shortcut: a route can't fill a layout slot per entry; slot parts in entry data when a site needs it.
    if (key !== null && !p.beside) groups.set(key, { type: p.type, all: [...(groups.get(key)?.all ?? []), i] });
  });
  // 1. Each group's template and the pages that rebuild from it exactly; the rest stay pages (the template is inferred
  //    again from the pages that fit).
  const fitted = [...groups.values()].flatMap(({ type, all }) => {
    const records = (type && poured?.records.get(type)) || undefined;
    const byRoute = new Map(records?.map((r) => [poured!.routeOf(r.link), r]));
    // With the site's data, a sample is a page whose record is known and whose body is found in it by the record's own
    // words (S13); the comments it shows are the component's (S30), so the page is told without them.
    const told = all.map((i) => {
      const record = byRoute.get(pages[i].route);
      const found = record ? findComments(pages[i].content, new Set((poured!.comments.get(record.id) ?? []).map((c) => c.id))) : null;
      const shown = found?.content ?? pages[i].content;
      const body = record ? findBody(shown, record.content) : null;
      return { i, record, found, shown, marked: body?.content, body: body?.body };
    });
    const located = told.filter((s) => s.body);
    const pour = located.length >= MIN_ENTRIES;
    type Sample = { i: number; record?: WpRecord; found?: FoundComments | null; shown: Node[]; marked?: Node[]; body?: Node[] };
    /** The template of the pages among `set` that rebuild from it exactly (inferred again from the ones that fit). */
    const shared = (set: Sample[]): { t: Template; samples: Sample[] } | null => {
      let samples = set;
      for (let round = 0; round < 3 && samples.length >= MIN_ENTRIES; round++) {
        const t = inferTemplate(samples.map((s) => ({ route: pages[s.i].route, content: s.marked ?? s.shown, head: pages[s.i].head, ...(s.body ? { body: s.body } : {}) })),
          pour ? { looks: 'values' } : {}); // records of one type are one thing: what differs between them is a value
        if (!t) return null;
        // An entry with more than OWN_PARTS parts of its own (HTML only it has) is a page designed differently.
        const own = (k: number) => t.fields.filter((f) => f.kind === 'html' && t.entries.every((e, j) => (j === k) === (e.values[f.name] !== undefined))).length;
        const keep = samples.filter((s, k) => !t.outliers.includes(k) && own(k) <= OWN_PARTS && fits(t, k, pages[s.i].route, s.shown));
        if (keep.length === samples.length) return { t, samples };
        samples = keep;
      }
      return null;
    };
    // With the site's data the template is the commonest design's: what a WordPress theme lays a post out by — its
    // format, a featured picture or none — is known, and the samples of that design alone give a template whose parts
    // are told apart (a row of date, categories and tags stays three parts, not a list of unlike items). The others
    // still say how content looks (below); where the commonest design's samples share no template, all of them are tried.
    const designOf = (s: Sample) => `${s.record!.format} ${s.record!.featured ? 1 : 0}`;
    const designs = new Map<string, Sample[]>();
    for (const s of pour ? located : []) designs.set(designOf(s), [...(designs.get(designOf(s)) ?? []), s]);
    const [commonest] = [...designs.values()].sort((a, b) => b.length - a.length);
    const made = pour ? (commonest.length >= MIN_ENTRIES && commonest.length < located.length ? shared(commonest) : null) ?? shared(located)
      : shared(all.map((i): Sample => ({ i, shown: pages[i].content })));
    if (records && !(pour && made)) unpoured.push(type!);
    return made ? [{ type, samples: made.samples, t: made.t, segment: folderOf(made.samples.map((s) => pages[s.i].route)), all, byRoute, records: pour ? records : undefined,
      // every sample whose body was found says how content looks, whichever design its page has
      looks: pour ? learnLooks(located.map((s) => ({ html: s.record!.content, body: s.body! }))) : undefined }] : [];
  });
  // A type of the site's data none of whose pages was captured has no look to pour into.
  for (const type of poured?.records.keys() ?? []) if (![...groups.values()].some((g) => g.type === type)) unpoured.push(type);
  // The caller builds again without the types that can't be poured (emit.ts): nothing of this build is kept.
  if (unpoured.length) return { files, entries, structured: [], pages: new Map(), notes, unpoured };
  const taken = new Set<string>(); // collection names
  const built: Built[] = [];
  const size = (f: (typeof fitted)[number]) => f.records?.length ?? f.samples.length;
  for (const one of fitted) {
    const { type, samples, t, segment, records, looks } = one;
    // One dynamic route per folder (date permalinks and flat post names sit at the site's root, their ids the paths): of
    // the collections that would share one, the one with the most entries keeps it; the others' pages stay pages.
    if (fitted.some((o, at) => o.segment === segment && (size(o) > size(one) || (size(o) === size(one) && at < fitted.indexOf(one))))) {
      if (records) unpoured.push(type!);
      continue;
    }
    const name = fresh(segment ? camelId(segment) : !type || type === 'post' ? 'posts' : camelId(type), (n) => taken.has(n));
    taken.add(name);
    const group = samples.map((s) => pages[s.i]);
    samples.forEach((s) => entries.add(s.i));

    // Head: the title as a template string when the pages wrap it alike; else seoTitle. Description per entry.
    const fields = [...t.fields];
    const values = t.entries.map((e) => ({ ...e.values }));
    const names = new Set(fields.map((f) => f.name));
    const addField = (wanted: string, kind: Kind, vals: unknown[]) => {
      let n = wanted;
      for (let k = 2; names.has(n); k++) n = `${wanted}${k}`;
      names.add(n);
      fields.push({ name: n, kind, optional: vals.some((v) => v === undefined || v === '') });
      vals.forEach((v, i) => { if (v !== undefined && v !== '') values[i][n] = v; });
      return n;
    };
    const titleExpr = titleTemplate(t, group.map((p) => p.head.title)) ?? `post.data.${addField('seoTitle', 'text', group.map((p) => p.head.title))}`;
    const description = `post.data.${addField('description', 'text', group.map((p) => p.head.description))}`;
    // Each entry's own SEO under the editor's post keys (headSeo.ts POST_KEYS); the route feeds the layout from them. Share
    // texts fall back to the title and description, so an entry carries them only where the site wrote other words.
    const seo = group.map((p) => p.seo ?? { rest: [] });
    const has = (key: keyof PageSeo) => seo.some((x) => x[key] !== undefined);
    const field = (key: 'image' | 'imageAlt' | 'noindex' | 'canonical' | 'shareTitle' | 'shareDescription', kind: Kind, vals: unknown[] = seo.map((x) => x[key])) =>
      `post.data.${addField(POST_KEYS[key], kind, vals)}`;
    const other = (key: 'shareTitle' | 'shareDescription', same: (p: SitePage) => string) => seo.map((x, i) => (x[key] !== same(group[i]) ? x[key] : undefined));
    const metas = seo.map((x) => new Set(x.rest.map((m) => JSON.stringify(m))));
    const everywhere = seo[0].rest.filter((m) => metas.every((set) => set.has(JSON.stringify(m))));
    // shortcut: language, body classes and the active link come from the first entry; per-entry values if they differ.
    const layoutProps = `title={${titleExpr}} description={${description}}`
      + ([['image', 'image'], ['imageAlt', 'text'], ['noindex', 'boolean'], ['canonical', 'url']] as const).map(([key, kind]) => (has(key) ? ` ${key}={${field(key, kind)}}` : '')).join('')
      + (has('shareTitle') ? ` shareTitle={${field('shareTitle', 'text', other('shareTitle', (p) => p.head.title))} ?? ${titleExpr}}` : '')
      + (has('shareDescription') ? ` shareDescription={${field('shareDescription', 'text', other('shareDescription', (p) => p.head.description))} ?? ${description}}` : '')
      + (everywhere.length ? ` meta={${JSON.stringify(everywhere)}}` : '') + (group[0].attrs ?? '');
    const ids = group.map((p) => p.route.split('/').filter(Boolean).slice(segment ? 1 : 0).join('/'));
    const b: Built = { segment, name, Name: pascal(name), t, fields, values, layoutProps, links: new Map(), ids, structured: has('jsonLd'), routes: group.map((p) => p.route),
      index: new Map(ids.map((id, k) => [id, k])), heads: group.map((p) => p.head), unfilled: new Set(), tried: new Set(), bound: new Map() };
    built.push(b);
    if (!records || !poured) continue;
    // Every other record of the type is an entry too (S): its values are written below, by the recipes the samples teach.
    b.records = samples.map((s) => s.record!);
    b.looks = looks;
    b.found = samples.map((s) => s.found ?? null);
    b.heads = b.heads.map((h, k) => ({ ...h, published: [b.records![k].date, ...(h.published ?? [])] })); // one clock for the whole collection: the record's
    const lower = (route: string) => route.normalize('NFC').toLowerCase();
    const mine = new Set(one.all.map((i) => pages[i].route));
    const held = new Set([...b.routes, ...pages.flatMap((p) => (mine.has(p.route) ? [] : [p.route]))].map(lower)); // S27: the first at an address keeps it
    let twins = 0;
    const sampled = new Set(b.routes);
    for (const r of records) {
      const route = poured.routeOf(r.link);
      if (sampled.has(route)) continue;
      const id = route.split('/').filter(Boolean).slice(segment ? 1 : 0).join('/');
      if (!id || held.has(lower(route)) || (segment && !route.startsWith(`/${segment}/`))) { twins++; continue; }
      held.add(lower(route));
      b.index.set(id, ids.length);
      ids.push(id);
      values.push({});
      b.routes.push(route);
      b.records.push(r);
      b.heads.push({ title: r.title, description: '', lang: poured.lang, meta: [], published: [r.date] });
    }
    if (twins) notes.push({ what: 'twins', why: String(twins) });
    // A captured page of the type that is no sample (its body wasn't found; it didn't fit) is an entry like the rest.
    for (const i of one.all) if (one.byRoute.has(pages[i].route)) entries.add(i);
    fill(b, poured);
    // Every entry has a title and a date, whatever the template shows: what a collection is sorted and listed by.
    for (const [field, kind, of] of [['title', 'text', (r: WpRecord) => r.title], ['date', 'date', (r: WpRecord) => r.date.slice(0, 10)], ['format', 'text', (r: WpRecord) => r.format]] as const) {
      const known = b.fields.find((f) => f.name === field);
      if ((known && known.kind !== kind) || (field === 'format' && ![...b.bound.values()].some((js) => js.includes('post.data.format')))) continue; // the format: where a look goes by it
      if (!known) b.fields.unshift({ name: field, kind, optional: false });
      b.values.forEach((v, k) => { if (v[field] === undefined && of(b.records![k])) v[field] = of(b.records![k]); });
    }
    // …and its WordPress categories and tags, by name: what the editor's list of a blog's posts is grouped by (growth
    // ledger, T4). A taxonomy no record uses has no field; nor does one whose name the template took.
    for (const [taxonomy, field] of [['category', 'categories'], ['post_tag', 'tags']] as const) {
      if (b.fields.some((f) => f.name === field) || !b.records.some((r) => r.terms[taxonomy]?.length)) continue;
      b.fields.push({ name: field, kind: 'list', optional: false });
      b.tried.add(field);
      b.values.forEach((v, k) => { v[field] = (b.records![k].terms[taxonomy] ?? []).map((t) => t.name); });
    }
  }

  // 2. A list whose items link to another collection's entries holds their slugs: what it shows of an entry (the same in
  //    every list) is that entry's own field, and one card renders it. Kept only when every link is an entry and every
  //    entry shows alike everywhere — so each list renders exactly what was captured.
  const cardMarkup = new Map<string, string>(); // card name → markup
  const base = (b: Built) => (b.segment ? `/${b.segment}/` : '/');
  const idOf = (b: Built, href: string) => href.startsWith(base(b)) && href.endsWith('/') ? href.slice(base(b).length, -1) : '';
  /** `records`: each owner's values (an entry's, or the one page's). The list's target, its ids per owner, and apply():
   *  write what it shows into the target's fields and its card (named after `variant` unless it is the first). Nothing
   *  is written before apply(), so a list not kept leaves no trace. */
  const linkList = (node: Extract<TChild, { k: 'items' }>, records: Array<Record<string, unknown>>, kinds: FieldDef[], wrapped: boolean,
    variant = node.field) => {
    const link = firstHref(node.item);
    if (!link) return null;
    const own = itemFields(node.item);
    const hrefs = records.flatMap((v) => (v[link] as string[] | undefined) ?? []);
    const target = built.find((b) => hrefs.length > 0 && hrefs.every((h) => b.index.has(idOf(b, h))));
    if (!target) return null;
    const shown = new Map<number, Record<string, unknown>>(); // entry index → field → what the list shows
    let alike = true;
    for (const v of records) ((v[link] as string[] | undefined) ?? []).forEach((h, i) => {
      const k = target.index.get(idOf(target, h))!;
      const rec = shown.get(k) ?? {};
      shown.set(k, rec);
      for (const f of own) {
        const x = norm((v[f] as unknown[] | undefined)?.[i]);
        if (f in rec && JSON.stringify(rec[f]) !== JSON.stringify(x)) alike = false;
        rec[f] = x;
      }
    });
    if (!alike) return null;
    const bind = new Map<string, string>([[link, `\`${base(target)}\${post.id}/\``]]);
    const writes: Array<{ f: string; g: string; def?: FieldDef }> = [];
    const has = (n: string) => target.fields.some((x) => x.name === n) || writes.some((w) => w.g === n);
    for (const f of own) {
      if (f === link) continue;
      // An entry's field fits when it agrees wherever both have a value (another list may have filled only some entries).
      const at = (k: number, g: string) => JSON.stringify(norm(target.values[k][g]));
      const fitsField = (g: string) => [...shown].every(([k, rec]) => target.values[k][g] === undefined || at(k, g) === JSON.stringify(rec[f]))
        && [...shown].some(([k, rec]) => rec[f] !== undefined && at(k, g) === JSON.stringify(rec[f]));
      const prop = camelId(f.slice(node.field.length)) || 'value';
      const g = [prop, ...target.fields.map((x) => x.name)].find((n) => target.fields.some((x) => x.name === n) && fitsField(n));
      const made = g ?? fresh(has(prop) ? `card${pascal(prop)}` : prop, has);
      writes.push({ f, g: made, ...(g ? {} : { def: { name: made, kind: kinds.find((x) => x.name === f)?.of ?? 'text', optional: true } }) });
      bind.set(f, `post.data.${made}`);
    }
    const markup = renderNode(toOut(node.item, (f) => bind.get(f)!, () => '', undefined, wrapped) as OutNode, 0);
    /** What the list shows of each entry, written into `values` (the target's, or a copy to try a query on). */
    const put = (values: Array<Record<string, unknown>>) => {
      for (const { f, g } of writes) for (const [k, rec] of shown) if (rec[f] !== undefined) values[k][g] = rec[f];
    };
    const apply = () => {
      for (const { def } of writes) if (def) target.fields.push(def);
      put(target.values);
      for (const { g } of writes) target.fields.find((x) => x.name === g)!.optional = target.values.some((v) => v[g] === undefined);
      const first = cardNameFor(target.name);
      let card = [...cardMarkup].find(([c, m]) => m === markup && c.startsWith(target.Name))?.[0];
      if (!card) {
        card = cardMarkup.has(first) ? `${first.replace(/Card$/, '')}${pascal(variant)}Card` : first;
        cardMarkup.set(card, markup);
        files[`src/components/${card}.astro`] = cardSource(target.name, markup);
      }
      return card;
    };
    return { target, put, apply, own, ids: records.map((v) => ((v[link] as string[] | undefined) ?? []).map((h) => idOf(target, h))) };
  };
  for (const a of built) for (const node of itemsOf(a.t.root)) {
    const linked = linkList(node, a.values, a.fields, false);
    if (!linked) continue;
    // The list's own fields become one slug list where the first of them was.
    const at = a.fields.findIndex((x) => linked.own.includes(x.name));
    a.fields = a.fields.filter((x) => !linked.own.includes(x.name));
    a.fields.splice(at, 0, { name: node.field, kind: 'list', optional: false });
    a.values.forEach((v, k) => {
      v[node.field] = linked.ids[k];
      linked.own.forEach((f) => delete v[f]);
    });
    a.links.set(node.field, { target: linked.target, card: linked.apply() });
  }
  // A list that links to no collection and renders the same on every entry (a menu, share links) is template markup:
  // nothing to copy into each entry.
  for (const a of built) for (const node of itemsOf(a.t.root)) {
    if (a.links.has(node.field)) continue;
    const rendered = (k: number) => instantiate({ ...a.t, root: [node] }, k, a.routes[k]);
    const first = JSON.stringify(rendered(0));
    const root = a.t.entries.every((_, k) => JSON.stringify(rendered(k)) === first) ? withMarkup(a.t.root, node, rendered(0)) : null;
    if (!root) continue;
    const own = new Set(itemFields(node.item));
    a.t = { ...a.t, root };
    a.fields = a.fields.filter((f) => !own.has(f.name));
    a.values.forEach((v) => own.forEach((f) => delete v[f]));
  }
  for (const b of built) timed(b, b.values);

  // 2b. On a page, a list of one collection's entries in an order the editor can query (blogBinding: a yes/no filter, one
  //     of four sorts, a limit) is that collection's Blog list: a BlogSlot whose cards render the entries. Only a plain
  //     <div> of one kind of item (the BlogSlot's own posts box is a div); anything else stays as it is.
  const slotted = new Map<number, { content: Node[]; slots: Slot[] }>();
  if (built.length) pages.forEach((page, k) => {
    if (entries.has(k)) return;
    const slots: Slot[] = [];
    const visit = (n: Node): Node => {
      if (typeof n === 'string') return n;
      const slot = n.tag === 'div' && !Object.keys(n.attrs).length && !n.expr ? blogList(n) : null;
      if (slot) { slots.push(slot); return slotNode(n); }
      return { ...n, children: n.children.map(visit) };
    };
    const blogList = (box: OutNode): Slot | null => {
      const kids = box.children.filter((c) => typeof c !== 'string' || c.trim());
      if (kids.length < 2 || kids.some((c) => typeof c === 'string' || c.tag !== (kids[0] as OutNode).tag)) return null;
      const t = inferTemplate([{ route: page.route, content: [box] }]);
      const [root] = t?.root.filter((c) => c.k !== 'lit' || c.s.trim()) ?? [];
      const node = root?.k === 'el' && root.children.filter((c) => c.k !== 'lit' || c.s.trim()).length === 1 ? root.children.find((c) => c.k === 'items') : undefined;
      if (!t || node?.k !== 'items' || itemsOf([node.item]).length) return null;
      const linked = linkList(node, [t.entries[0].values], t.fields, true, page.route.split('/').filter(Boolean).join('-') || 'home');
      if (!linked) return null;
      // The query is matched on the entries as they'd be with this list's facts in (a date only it shows, say).
      const values = linked.target.values.map((v) => ({ ...v }));
      linked.put(values);
      timed(linked.target, values);
      const query = queryOf(linked.target.ids, values, linked.target.fields, linked.ids[0]);
      if (!query) return null;
      const { times, ...binding } = query;
      const name = linked.apply();
      timed(linked.target, linked.target.values);
      for (const [id, at] of times) linked.target.values[linked.target.index.get(id)!].date = at;
      return { collection: linked.target.name, ...binding, card: name };
    };
    const content = page.content.map(visit);
    if (slots.length) slotted.set(k, { content, slots });
  });
  // What the lists added to an entry (a card's fields) is written for the other entries by the same rule; what no recipe
  // writes, a poured entry doesn't have (S21) — a list empty.
  for (const b of built) if (b.records && poured) {
    fill(b, poured);
    for (const f of b.fields) {
      if (f.kind === 'list') b.values.forEach((v) => { v[f.name] ??= []; });
      f.optional = b.values.some((v) => v[f.name] === undefined);
    }
    if (b.unfilled.size) notes.push({ what: 'unfilled', why: [...b.unfilled].join(', ') });
  }
  if (slotted.size) {
    files['src/components/BlogSlot.astro'] = BLOG_SLOT;
    files[CARD_FILE] = DEFAULT_CARD; // BlogSlot's own fallback card
  }

  // 3. Files: entries, prose CSS, item components, the route, content.config.ts.
  const config: string[] = [];
  const withData: string[] = [];
  for (const { segment, name, Name, t, fields, values, ids, layoutProps, links, structured, records, found, routes, unfilled, bound, looks } of built) {
    const rules = proseRules(t.entries.map((e) => e.body));
    const scope = `wp-prose-${name}`;
    // A poured body (S16): the record's HTML, each element with the look its kind has in the samples, else its tag's.
    const pouredBody = (r: WpRecord) => fromHtml(r.content, { page: r.link, links: poured!.links, look: (kind, tag, parent) => looks!.get(kind) ?? ruleOf(rules, tag, parent) });
    let pictures = 0;
    ids.forEach((id, k) => {
      const front = fields.filter((f) => values[k][f.name] !== undefined).map((f) => `${f.name}: ${yaml(values[k][f.name], f)}`);
      if (k >= t.entries.length) pictures += records![k].content.match(/<img\b/gi)?.length ?? 0;
      files[`src/content/${name}/${id}.mdx`] = `---\n${front.join('\n')}\n---\n\n${toMdx(k < t.entries.length ? t.entries[k].body : pouredBody(records![k]), rules)}`;
    });
    if (rules.size) files[`src/styles/${scope}.css`] = proseCss(scope, rules, starts);
    // Comments (S29): data under every entry, one component where the samples show them.
    const said = (k: number) => poured?.comments.get(records![k].id) ?? [];
    const commented = records !== undefined && ids.some((_, k) => said(k).length > 0);
    const shown = commented && found!.some(Boolean);
    if (commented) {
      const made = buildComments({ name, Name, lang: poured!.lang, links: poured!.links, starts, remote: poured!.remote,
        samples: found!.flatMap((f, k) => (f ? [{ found: f, comments: said(k), path: routes[k], link: records![k].link }] : [])),
        entries: ids.map((id, k) => ({ id, link: records![k].link, comments: said(k) })) });
      Object.assign(files, made.files);
      if (!shown) notes.push({ what: 'comments-hidden', why: name });
      if (made.unlearned.length) notes.push({ what: 'unfilled', why: `a comment’s ${made.unlearned.join(', ')}` });
    }
    if (records) {
      notes.push({ what: 'poured', why: `${name} ${ids.length} ${t.entries.length} ${ids.reduce((n, _, k) => n + said(k).length, 0)}` });
      if (pictures) notes.push({ what: 'pictures', why: String(pictures) });
    }

    // One component per list item; the route maps the entry's list fields onto it. A list of other entries: their cards.
    const components: string[] = [];
    const items = (node: Extract<TChild, { k: 'items' }>) => {
      const linked = links.get(node.field);
      // Whitespace between the items (inline-block chips) goes between them.
      const each = (jsx: string) => (node.sep ? `<>{i > 0 && ${JSON.stringify(node.sep)}}${jsx}</>` : jsx);
      if (linked) return `post.data.${node.field}.map((id${node.sep ? ', i' : ''}) => ${each(`<${linked.card} post={${linked.target.name}ById.get(id)} />`)})`;
      const Comp = `${Name}${pascal(node.field)}Item`;
      const own = itemFields(node.item);
      const prop = (f: string) => camelId(f.slice(node.field.length)) || 'value';
      const kinds = new Map(fields.map((f) => [f.name, f.of ?? 'text']));
      const TYPE: Partial<Record<Kind, string>> = { boolean: 'boolean', date: 'Date' };
      const names = own.map(prop);
      const props = own.map((f) => `${prop(f)}?: ${TYPE[kinds.get(f)!] ?? 'string'}`).join('; ');
      const markup = renderNode(toOut(node.item, prop, items) as OutNode, 0);
      files[`src/components/${Name}/${Comp}.astro`] = names.length
        ? `---\ninterface Props { ${props} }\nconst { ${names.join(', ')} } = Astro.props;\n---\n${markup}\n`
        : `${markup}\n`;
      components.push(Comp);
      return own.length
        ? `post.data.${own[0]}.map((_, i) => ${each(`<${Comp} ${own.map((f) => `${prop(f)}={post.data.${f}[i]}`).join(' ')} />`)})`
        : `<${Comp} />`;
    };
    // A part none of whose fields a recipe writes shows where an entry has it (the captured ones), not as a hollow frame (S21).
    const fieldsIn = (c: TChild): string[] => (c.k === 'text' || c.k === 'html' ? [c.field] : c.k === 'opt' ? [c.field, ...fieldsIn(c.child)] : c.k === 'body' ? ['#body']
      : c.k === 'items' ? (links.has(c.field) ? [c.field] : itemFields(c.item)) : c.k === 'el' ? [...(c.node.tag === 'Comments' ? ['#comments'] : []), ...Object.values(c.attrFields), ...c.children.flatMap(fieldsIn)] : []);
    // What an element holds: its fields but for its looks and for what only says whether a part shows.
    const holds = (c: TChild) => fieldsIn(c).filter((f) => !bound.has(f) && fields.find((x) => x.name === f)?.kind !== 'boolean');
    const whole = (c: TChild): TChild => {
      if (c.k !== 'el') return c.k === 'opt' ? { ...c, child: whole(c.child) } : c;
      const inside = holds(c);
      // …nor a sentence with a hole in it: an element whose own text is partly a field no recipe writes.
      const hole = c.children.flatMap((x) => (x.k === 'text' && unfilled.has(x.field) ? [x.field] : []))[0];
      const gone = inside.length && inside.every((f) => unfilled.has(f)) ? inside[0] : hole;
      return gone ? { k: 'opt', field: `?${gone}`, child: c } : { ...c, children: c.children.map(whole) };
    };
    const has = (f: string) => { const kind = fields.find((x) => x.name === f)?.kind; return kind === 'boolean' ? `post.data.${f}` : kind === 'list' ? `post.data.${f}?.length > 0` : `post.data.${f} !== undefined`; };
    const body = (records ? t.root.map(whole) : t.root).map((c) => toOut(c, (f) => (f.startsWith('?') ? has(f.slice(1)) : bound.get(f) ?? `post.data.${f}`), items, scope));
    const up = segment ? '../../' : '../';
    const cards = [...new Set([...links.values()].map((l) => l.card))];
    const lookups = [...new Set([...links.values()].map((l) => l.target.name))];
    const route = `src/pages/${segment ? `${segment}/` : ''}${ids.some((id) => id.includes('/')) ? '[...slug]' : '[slug]'}.astro`;
    if (structured) withData.push(route);
    files[route] = `---
import { getCollection, render } from 'astro:content';
import SiteLayout from '${up}layouts/SiteLayout.astro';
${components.map((c) => `import ${c} from '${up}components/${Name}/${c}.astro';\n`).join('')}${shown ? `import Comments from '${up}components/${Name}/Comments.astro';\n` : ''}${cards.map((c) => `import ${c} from '${up}components/${c}.astro';\n`).join('')}${rules.size ? `import '${up}styles/${scope}.css';\n` : ''}export async function getStaticPaths() {
  const ${name} = await getCollection('${name}');
  return ${name}.map((post) => ({ params: { slug: post.id }, props: { post } }));
}
const { post } = Astro.props;
const { Content } = await render(post);
${lookups.map((c) => `const ${c}ById = new Map((await getCollection('${c}')).map((entry) => [entry.id, entry]));\n`).join('')}---
<SiteLayout ${layoutProps}>
${body.map((c) => (typeof c === 'string' ? `  ${c}` : renderNode(c, 1))).join('\n')}
</SiteLayout>
`;
    config.push(`const ${name} = defineCollection({
  loader: glob({ pattern: '**/[^_]*.{md,mdx}', base: './src/content/${name}' }),
  schema: z.object({
${fields.map((f) => `    ${f.name}: ${zod(f)},`).join('\n')}
  }),
});`);
  }
  if (config.length) {
    files['src/content.config.ts'] = `import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

${config.join('\n\n')}

export const collections = { ${config.map((c) => c.match(/^const (\w+)/)![1]).join(', ')} };
`;
  }
  return { files, entries, structured: withData, pages: slotted, notes, unpoured };
}

/** A field's value as the text a recipe writes (learn.ts), and back. */
const asText = (v: unknown, kind: Kind, remote: (value: string) => string): string => (kind === 'boolean' ? (v ? '1' : '')
  : kind === 'html' ? remoteHtml(typeof v === 'string' ? v : toHtml(v as Node[]), remote) : kind === 'image' ? remote(String(v)) : String(v));
const ofText = (s: string, kind: Kind): unknown => (kind === 'boolean' ? s === '1' : s);
// As many samples teach a recipe: all the captured entries, and the first of the ones a list shows.
const MOST_SAMPLES = 24;
const mostOf = (values: string[]) => { const n = new Map<string, number>(); for (const v of values) n.set(v, (n.get(v) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''; };

/** The values the entries lack, written by the recipes the samples teach (S20–S22) — each field once: fixed text and
 *  the record's facts; a list of terms: the record's own terms; a look: by the post's format, else the commonest (the
 *  route writes it, so no entry carries classes). A field no recipe writes is `unfilled`.
 *  The first time, every field was looked at on every captured page: one that has no value there doesn't show it — which
 *  a recipe must explain. Later (what the lists added) only the entries a list showed are samples. */
function fill(b: Built, poured: Poured) {
  const records = b.records!;
  const first = b.tried.size === 0;
  const todo = b.fields.filter((f) => !b.tried.has(f.name));
  todo.forEach((f) => b.tried.add(f.name));
  if (!todo.length) return;
  const captured = b.t.entries.map((_, k) => k);
  // Each record's neighbours by date: where "previous" and "next" lead.
  const order = records.map((_, k) => k).sort((x, y) => (records[x].date < records[y].date ? 1 : records[x].date > records[y].date ? -1 : 0));
  const at = new Map(order.map((k, p) => [k, p]));
  const beside = (k: number | undefined): Neighbour | undefined => (k === undefined ? undefined : { title: records[k].title, link: records[k].link, path: b.routes[k] });
  const facts = (k: number) => recordFacts(records[k], { path: b.routes[k], lang: poured.lang, comments: poured.comments.get(records[k].id)?.length ?? 0,
    prev: beside(order[at.get(k)! + 1]), next: beside(order[at.get(k)! - 1]) });
  const known = new Map<number, Facts>();
  const sample = (k: number) => known.get(k) ?? known.set(k, facts(k)).get(k)!;
  const having = (name: string) => { const out: number[] = []; for (let k = 0; k < b.values.length && out.length < MOST_SAMPLES; k++) if (b.values[k][name] !== undefined) out.push(k); return out; };
  const samplesOf = (name: string) => (first ? captured : having(name));
  const looks = first ? lookFields(b.t.root) : new Set<string>();
  const plain: Array<{ f: FieldDef; recipe: Recipe }> = [];
  for (const f of todo) {
    if (f.kind === 'list') continue;
    const of = samplesOf(f.name);
    const values = of.map((k) => { const v = b.values[k][f.name]; return v === undefined ? (first ? null : undefined) : asText(v, f.kind, poured.remote); });
    if (looks.has(f.name)) {
      // A look: one per format where the samples say so (two of each), else the commonest — written by the route.
      const given = values.map((v) => v ?? '');
      const recipe = learn(given, of.map(sample), ['format']);
      const text = (parts: Recipe['parts']) => JSON.stringify((parts ?? []).map((p) => (typeof p === 'string' ? p : '')).join(''));
      const js = recipe?.cases ? `({ ${Object.entries(recipe.cases).map(([format, parts]) => `${JSON.stringify(format)}: ${text(parts)}`).join(', ')} }[post.data.format] ?? ${text(recipe.parts)})` : JSON.stringify(mostOf(given));
      b.bound.set(f.name, `post.data.${f.name} ?? ${js}`);
      const look = (k: number) => (recipe ? write(recipe, sample(k)) ?? '' : mostOf(given));
      of.forEach((k, n) => { if (given[n] === look(k)) delete b.values[k][f.name]; }); // an entry carries a look only where it has one of its own
      continue;
    }
    const recipe = learnMost(values, of.map((k) => (f.kind === 'html' ? forHtml(sample(k)) : sample(k))), of.length ? splitsOf(sample(of[0])) : [], FAMILIES)
      // A part that comes and goes with nothing to say when is there or not as on most samples (as a look is the commonest);
      // where it is, what it holds is its own fields' matter.
      ?? (f.kind === 'boolean' && first ? { parts: [mostOf(values.map((v) => v ?? ''))] } : null);
    if (recipe) plain.push({ f, recipe }); else b.unfilled.add(f.name);
  }
  const ordered = (terms: Term[] = [], byName: boolean) => (byName ? [...terms].sort((x, y) => x.name.localeCompare(y.name)) : terms);
  type Listed = { taxonomy: string; byName: boolean; own: Array<{ f: FieldDef; recipe: Recipe }> };
  const lists: Listed[] = [];
  for (const node of itemsOf(b.t.root)) {
    const own = itemFields(node.item).flatMap((name) => todo.find((f) => f.name === name && f.kind === 'list') ?? []);
    if (b.links.has(node.field) || !own.length) continue;
    const of = having(own[0].name);
    const count = (k: number) => (b.values[k][own[0].name] as unknown[]).length;
    // The list whose length on every sample is the record's number of terms of one taxonomy is that taxonomy's (S22).
    const learned = ((): Listed | null => {
      for (const taxonomy of of.length ? Object.keys(records[of[0]].terms) : []) {
        if (!of.every((k) => count(k) === (records[k].terms[taxonomy]?.length ?? 0)) || !of.some(count)) continue;
        for (const byName of [false, true]) {
          const terms = of.flatMap((k) => ordered(records[k].terms[taxonomy], byName).map(termFacts));
          const each = own.map((f) => ({ f, recipe: learnMost(of.flatMap((k) => (b.values[k][f.name] as unknown[]).map((v) => asText(v, f.of ?? 'text', poured.remote))), f.of === 'html' ? terms.map(forHtml) : terms, ['is:first', 'is:last']) }));
          if (each.every((e) => e.recipe)) return { taxonomy, byName, own: each as Listed['own'] };
        }
      }
      return null;
    })();
    if (learned) lists.push(learned); else own.forEach((f) => b.unfilled.add(f.name));
  }
  if (!plain.length && !lists.length) return;
  b.values.forEach((v, k) => {
    const texts = plain.filter(({ f }) => v[f.name] === undefined);
    const terms = lists.filter((l) => v[l.own[0].f.name] === undefined);
    if (!texts.length && !terms.length) return;
    const own = sample(k);
    const html = texts.some(({ f }) => f.kind === 'html') ? forHtml(own) : own;
    for (const { f, recipe } of texts) {
      const text = write(recipe, f.kind === 'html' ? html : own);
      if (text !== null && (text !== '' || f.kind === 'boolean')) v[f.name] = ofText(text, f.kind);
    }
    for (const l of terms) {
      const each = ordered(records[k].terms[l.taxonomy], l.byName).map(termFacts);
      for (const { f, recipe } of l.own) v[f.name] = each.map((t) => ofText(write(recipe, f.of === 'html' ? forHtml(t) : t) ?? '', f.of ?? 'text'));
    }
    if (k >= captured.length) known.delete(k); // only the samples' facts are kept
  });
}

/** A post's `date` (a day) at the time its page says it was published — the first of the page's ways (Open Graph,
 *  JSON-LD, <time datetime>) on its own clock on the day shown, so a UTC time of another day is passed over — written as
 *  that wall clock (`23:30` of `-07:00` stays the 10th): the day shown never moves, same-day posts sort as published. */
function timed(b: Built, values: Array<Record<string, unknown>>) {
  if (!b.fields.some((f) => f.name === 'date' && f.kind === 'date')) return;
  values.forEach((v, k) => {
    if (typeof v.date !== 'string' || v.date.length !== 10) return;
    const clock = (b.heads[k]?.published ?? []).map((p) => p.match(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(:\d\d)?/)).find((m) => m?.[1] === v.date);
    if (clock) v.date = `${clock[1]}T${clock[2]}${clock[3] ?? ':00'}Z`;
  });
}

const SORTS: Array<[BlogSort, 'date' | 'title', 1 | -1]> = [['date-desc', 'date', -1], ['date-asc', 'date', 1], ['title-asc', 'title', 1], ['title-desc', 'title', -1]];
const clock = (s: number) => [s / 3600, (s / 60) % 60, s % 60].map((x) => String(Math.floor(x)).padStart(2, '0')).join(':');
/** The query (blogBinding's canonical shapes) whose result is exactly `ids`, in order — or null. Entries of one day
 *  whose pages say no time (timed() found none) are in the site's order all the same: their dates get times in the
 *  list's order (`times`), so the date sort reproduces it — an order, not a time anyone published. Any other tie
 *  (getCollection's own order would decide) is no answer. */
function queryOf(entryIds: string[], values: Array<Record<string, unknown>>, fields: FieldDef[], ids: string[]):
  (Omit<Slot, 'collection' | 'card'> & { times: Map<string, string> }) | null {
  const all = entryIds.map((id, k) => ({ id, data: values[k] }));
  const pos = new Map(ids.map((id, i) => [id, i]));
  const filters = [null, ...fields.filter((f) => f.kind === 'boolean').flatMap((f) => [{ field: f.name }, { field: f.name, not: true }])];
  for (const filter of filters) {
    const kept = filter ? all.filter((e) => !!e.data[filter.field] !== !!filter.not) : all;
    for (const [sort, field, dir] of SORTS) {
      if (!kept.every((e) => typeof e.data[field] === 'string')) continue;
      const times = new Map<string, string>();
      if (field === 'date') {
        const days = new Map<string, typeof kept>();
        for (const e of kept) {
          const day = (e.data.date as string).slice(0, 10);
          days.set(day, days.get(day)?.concat(e) ?? [e]);
        }
        // Only a day no list has timed yet: another Blog list's order stands (one that disagrees is no answer).
        for (const [day, group] of days) if (group.length > 1 && group.some((e) => pos.has(e.id)) && group.every((e) => !(e.data.date as string).includes('T'))) {
          const order = [...group].sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity) || (a.id < b.id ? -1 : 1));
          order.forEach((e, i) => times.set(e.id, `${day}T${clock(dir < 0 ? order.length - i : i + 1)}Z`));
        }
      }
      const key = (e: (typeof all)[number]) => times.get(e.id) ?? (e.data[field] as string);
      const cmp = (a: (typeof all)[number], b: (typeof all)[number]) => dir * (field === 'title' ? key(a).localeCompare(key(b)) : key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
      const sorted = [...kept].sort(cmp);
      const n = ids.length;
      if (sorted.slice(0, n).some((e, i) => e.id !== ids[i])) continue;
      if (sorted.slice(0, n + 1).some((e, i, l) => i > 0 && cmp(l[i - 1], e) === 0)) continue;
      return { sort, limit: n < sorted.length ? n : null, filter, times };
    }
  }
  return null;
}

/** The bare BlogSlot standing where the list was: its posts box keeps the list's classes; the section and the
 *  pagination box have none (`contents`), so the cards lay out exactly as the list's items did. */
function slotNode(box: OutNode): OutNode {
  return { tag: 'BlogSlot', attrs: { sectionClass: 'contents', paginationClass: 'contents' }, classes: [], children: [],
    expr: { postsClass: JSON.stringify(box.classes.join(' ')) } };
}

/** The page's BlogSlots bound to their queries by the editor's own writer (utils/blogBinding), so the page is the
 *  canonical binding the editor reads back. `up`: the page's way back to src/. */
export function bindSlots(source: string, slots: Slot[], pageFile: string, read: (file: string) => string | null): string {
  const slotImport = `import BlogSlot from '${importSpecifierFor(pageFile, 'src/components/BlogSlot.astro')}';`;
  const withSlot = slots.length && !importStatementRe('BlogSlot').test(source)
    ? replaceFrontmatter(source, (body) => insertAfterLastImport(body, slotImport)) : source;
  return slots.reduce((src, slot, i) => {
    const card = `src/components/${slot.card}.astro`;
    return emitBlogBinding(src, { ...UNBOUND, collection: slot.collection, sort: slot.sort, limit: slot.limit, filter: slot.filter,
      pagination: { kind: 'none' }, href: null }, { ...cardEmitOptions(pageFile, card, read(card)), contentLayer: true }, i) ?? src;
  }, withSlot);
}
