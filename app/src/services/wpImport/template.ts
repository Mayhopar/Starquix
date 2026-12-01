/**
 * WordPress import: one template for a post type, from its pages' decoded content. Pages are aligned node by node:
 * the same tag + classes is template; differing text, href or src is a field; a part only some pages have is optional;
 * a list of alike items is an item template whose fields become list fields; any other varying part is a region. The
 * varying part with the most text (alike items or not) is the entry body; other regions stay per-entry HTML.
 */
import type { OutNode } from './decode';

export type Kind = 'text' | 'date' | 'url' | 'image' | 'boolean' | 'list' | 'html';
export interface FieldDef { name: string; kind: Kind; optional: boolean; /** A list's element kind. */ of?: Kind }
export interface DateFormat { locale: string; options: Intl.DateTimeFormatOptions }
export type TChild =
  | { k: 'lit'; s: string }
  | { k: 'text'; field: string; date?: DateFormat; /** Whitespace every value had around it, kept in the template. */ pre?: string; post?: string }
  | { k: 'el'; node: OutNode; attrFields: Record<string, string>; children: TChild[]; active?: { on: string; normal: string };
      /** A look only the first or last item of a list has. */ edge?: { at: 'first' | 'last'; on: string; normal: string } }
  | { k: 'opt'; field: string; child: TChild }
  | { k: 'items'; field: string; item: TChild; /** Whitespace between the items (inline-block chips), when they have it. */ sep?: string }
  | { k: 'body' }
  | { k: 'html'; field: string };
export interface Entry { values: Record<string, unknown>; body: Array<OutNode | string> }
export interface Template { root: TChild[]; fields: FieldDef[]; entries: Entry[]; /** Pages designed differently (many parts of their own). */ outliers: number[] }

type Node = OutNode | string;
type Raw = { k: 'region'; id: number } | { k: 'rawItems'; ctx: Ctx; owner: number[]; item: Raw | TChild; region: number; sep?: string };
interface RawField { id: string; kind: Kind; values: unknown[]; hint: string }

class Ctx {
  fields: RawField[] = [];
  regions: Array<{ id: number; rows: Array<Node[] | undefined>; text: number; prose: boolean }> = [];
  /** Pages designed differently (many parts of their own): they stay standalone pages. */
  outliers = new Set<number>();
  /** The page each row belongs to (an item's page, for item rows); an item row's [index, count] in its list; where an
   *  item row's page is (for outliers). */
  constructor(readonly n: number, readonly routes: string[], readonly pos?: Array<[number, number]>,
    readonly page: (row: number) => { ctx: Ctx; row: number } = (row) => ({ ctx: this, row }),
    /** A part is told by its place (its tag, the shape of its id): its look is a value, not what it is (inferTemplate `looks`). */
    readonly byPlace = false) {}
  outlier(row: number) { const p = this.page(row); if (p.ctx === this) this.outliers.add(row); else p.ctx.outlier(p.row); }
  add(kind: Kind, rows: number[], values: unknown[], hint: string): string {
    const all = new Array(this.n).fill(undefined);
    rows.forEach((r, i) => { all[r] = values[i]; });
    const id = `\u0000${this.fields.length}`;
    this.fields.push({ id, kind, values: all, hint });
    return id;
  }
}

const isWs = (c: Node) => typeof c === 'string' && c.trim() === '';
const keyOf = (c: Node) => (typeof c === 'string' ? (isWs(c) ? 'ws' : 'txt') : `${c.tag}.${c.classes.join(' ')}`);
const textOf = (c: Node | undefined): number => (c === undefined ? 0 : typeof c === 'string' ? c.trim().length : c.children.reduce((s: number, x) => s + textOf(x), 0));

function alignSlot(ctx: Ctx, nodes: Node[], rows: number[], hint: string): TChild | Raw | null {
  if (nodes.every((n) => typeof n === 'string')) {
    if (nodes.every((n) => n === nodes[0])) return { k: 'lit', s: nodes[0] as string };
    return { k: 'text', field: ctx.add('text', rows, nodes, hint) };
  }
  if (nodes.some((n) => typeof n === 'string')) return null;
  const els = nodes as OutNode[];
  const [f] = els;
  const keys = Object.keys(f.attrs).sort().join();
  // On a page, an attribute only some of them have (a picture's `loading` hint) is a field that may have no value — not
  // another element. Inside a list's items every item has the same ones (an item holds '' where it shows nothing).
  if (!els.every((e) => e.tag === f.tag && (e.raw ?? '') === (f.raw ?? '') && JSON.stringify(e.expr) === JSON.stringify(f.expr)
    && (!ctx.pos || Object.keys(e.attrs).sort().join() === keys))) return null;
  const attrs = Object.assign({}, ...els.map((e) => e.attrs)) as Record<string, string>;
  const attrFields: Record<string, string> = {};
  let classes = f.classes;
  let active: { on: string; normal: string } | undefined;
  let edge: { at: 'first' | 'last'; on: string; normal: string } | undefined;
  const lists = els.map((e) => e.classes.join(' '));
  const kinds = [...new Set(lists)];
  if (kinds.length > 1) {
    // A link that looks different exactly where it points to the page itself: switches on the page address.
    const here = els.map((e, i) => e.attrs.href !== undefined && e.attrs.href === ctx.routes[rows[i]]);
    const on = lists[here.indexOf(true)];
    // A look only the first or last item of a list has (last:border-0): a position rule.
    const edgeAt = (at: 'first' | 'last') => {
      if (!ctx.pos || kinds.length !== 2) return undefined;
      const is = els.map((_, i) => { const [j, n] = ctx.pos![rows[i]]; return at === 'first' ? j === 0 : j === n - 1; });
      const look = lists[is.indexOf(true)];
      return look !== undefined && lists.every((l, i) => (l === look) === is[i]) ? { at, on: look, normal: kinds.find((k) => k !== look)! } : undefined;
    };
    if (kinds.length === 2 && on !== undefined && lists.every((l, i) => (l === on) === here[i])) active = { on, normal: kinds.find((k) => k !== on)! };
    else if ((edge = edgeAt('last') ?? edgeAt('first'))) { /* position rule */ }
    else attrFields.class = ctx.add('text', rows, lists, 'class');
    classes = [];
  }
  for (const a of Object.keys(attrs)) {
    if (els.every((e) => e.attrs[a] === f.attrs[a])) continue;
    attrFields[a] = ctx.add(a === 'src' ? 'image' : a === 'href' ? 'url' : 'text', rows, els.map((e) => e.attrs[a]), a);
    delete attrs[a];
  }
  const children = alignChildren(ctx, els.map((e) => e.children), rows, f.tag);
  return { k: 'el', node: { ...f, attrs, classes, children: [] }, attrFields, children: children as TChild[], ...(active ? { active } : {}), ...(edge ? { edge } : {}) };
}

const PROSE = new Set(['p', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'pre', 'figure', 'table', 'hr']);

/** A varying part. `prose`: it may be the body — anything but a list of alike non-prose items (cards, chips). */
function region(ctx: Ctx, lists: Node[][], rows: number[], prose = true): Raw {
  const all: Array<Node[] | undefined> = new Array(ctx.n).fill(undefined);
  rows.forEach((r, i) => { all[r] = lists[i]; });
  const id = ctx.regions.length;
  ctx.regions.push({ id, rows: all, text: lists.reduce((s, l) => s + l.reduce((t: number, c) => t + textOf(c), 0), 0), prose });
  return { k: 'region', id };
}

/** Longest-common-subsequence match of `list` into `master` (indices into master, or -1). */
function lcsMap(master: string[], list: string[]): number[] {
  const m = master.length, n = list.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--)
    dp[i][j] = master[i] === list[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = new Array(n).fill(-1);
  for (let i = 0, j = 0; i < m && j < n;) {
    if (master[i] === list[j]) { out[j] = i; i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  return out;
}

/** Slots shared by the lists in one order; null when the lists are too unlike (a text body, not a layout). A short
 *  layout may have parts only one list has: each is that page's own optional HTML, on ≤ 25% of the lists. A list with
 *  three or more parts of its own is designed differently: an outlier (its page stays a page). */
export const OWN_PARTS = 2;
function mergeSlots(keys: string[][]): { maps: Array<number[]>; outliers: number[] } | null {
  let master = [...keys.reduce((a, b) => (b.length > a.length ? b : a))];
  for (const list of keys) {
    const map = lcsMap(master, list);
    const merged: string[] = [];
    let i = 0;
    list.forEach((k, j) => {
      if (map[j] < 0) { merged.push(k); return; }
      while (i <= map[j]) merged.push(master[i++]);
    });
    master = [...merged, ...master.slice(i)];
  }
  const maxLen = Math.max(...keys.map((k) => k.length));
  if (master.length > maxLen + 3) return null;
  const maps = keys.map((list) => lcsMap(master, list));
  if (maps.some((m) => m.includes(-1))) return null;
  const present = master.map((_, s) => maps.filter((m) => m.includes(s)).length);
  // A part on one page only is not shared (it is that page's own). A long sequence with parts a few pages share is
  // prose, not a layout; a short one may have rare optional parts.
  const rare = master.flatMap((_, s) => (present[s] < 2 ? [s] : []));
  if (master.length - rare.length > 6 && present.some((p) => p >= 2 && p < keys.length * 0.3)) return null;
  if (!rare.length) return { maps, outliers: [] };
  const own = maps.map((m) => m.filter((s) => rare.includes(s)).length);
  const outliers = own.flatMap((n, i) => (n > OWN_PARTS ? [i] : []));
  const odd = own.filter((n) => n > 0 && n <= OWN_PARTS).length;
  return keys.length - outliers.length >= 3 && odd <= Math.max(1, keys.length * 0.25) ? { maps, outliers } : null;
}

function alignChildren(ctx: Ctx, lists: Node[][], rows: number[], hint: string): Array<TChild | Raw> {
  const keys = lists.map((l) => l.map(keyOf));
  // Alike siblings are a list of items, whatever their counts: exactly alike (tag + classes) and two or more somewhere;
  // or one tag with one class list for at least half of them (an active chip, a different last card) and two or more on
  // most pages. A header of unlike divs is not a list.
  const elsOf = (l: Node[]) => l.filter((c): c is OutNode => typeof c !== 'string');
  const items = lists.flatMap(elsOf);
  const kinds = items.reduce((m, c) => m.set(keyOf(c), (m.get(keyOf(c)) ?? 0) + 1), new Map<string, number>());
  const counts = lists.map((l) => elsOf(l).length);
  const alike = kinds.size === 1 ? counts.some((n) => n > 1)
    : Math.max(...kinds.values()) * 2 >= items.length && counts.filter((n) => n > 1).length * 2 >= counts.length;
  // Text between the items — whitespace that renders (decode keeps only that) or a ", " — the same between every two of
  // them, is kept between them (their separator); text anywhere else makes it no plain list.
  const texts = lists.flatMap((l) => l.filter((c): c is string => typeof c === 'string'));
  const between = lists.every((l) => l.length % 2 === 1 && l.every((c, i) => (i % 2 === 1) === (typeof c === 'string')));
  const sep = texts.length && between && texts.every((g) => g === texts[0]) ? texts[0] : undefined;
  if (items.length > 0 && new Set(items.map((c) => c.tag)).size === 1 && alike && (!texts.length || sep !== undefined)) {
    const owner = lists.flatMap((l, i) => elsOf(l).map(() => rows[i]));
    const pos = lists.flatMap((l) => { const n = elsOf(l).length; return Array.from({ length: n }, (_, j): [number, number] => [j, n]); });
    const ictx = new Ctx(items.length, owner.map((r) => ctx.routes[r]), pos, (row) => ({ ctx, row: owner[row] }));
    const item = alignSlot(ictx, items, items.map((_, j) => j), hint);
    // Also a region: an all-<p> article is "alike items" too, and the list with the most text is the body.
    const prose = PROSE.has(items[0].tag);
    // Items built differently inside (their template needs per-item HTML) whose places are a stable layout — the same
    // order, every place on two pages or more, no page left out (entry meta: date, categories, tags) — aren't a list
    // but parts: aligned by place below (on a page; inside list items, parts stay per-item HTML). A real list of varying
    // length (comments) isn't a stable layout: it stays one.
    const stable = () => {
      if (keys.every((k) => k.join('\n') === keys[0].join('\n'))) return true;
      const merge = mergeSlots(keys);
      if (!merge || merge.outliers.length) return false;
      const slots = Math.max(...merge.maps.flat()) + 1;
      return Array.from({ length: slots }, (_, s) => merge.maps.filter((m) => m.includes(s)).length).every((n) => n >= 2);
    };
    if (item && !(!ctx.pos && ictx.regions.length > 0 && stable()))
      return [{ k: 'rawItems', ctx: ictx, owner, item, region: (region(ctx, lists, rows, prose) as { id: number }).id, ...(sep ? { sep } : {}) }];
  }
  // The same elements in the same order: aligned by place. On a page (not inside list items), also when one element's
  // look differs on every page (a script-set offset: a value per page, a class field) — never two recurring looks,
  // which are two kinds of part.
  const tags = lists.map((l) => l.map((c) => (typeof c === 'string' ? keyOf(c) : c.tag)).join('\n'));
  const perPage = !ctx.pos && lists.length > 2 && tags.every((t) => t === tags[0])
    && keys[0].every((_, i) => { const n = new Set(keys.map((k) => k[i])).size; return n === 1 || n === keys.length; });
  // Where looks are values (on a page, never inside a list's items): the same tags and ids in the same order are the
  // same parts, however each looks — its classes become a field, as any attribute that differs.
  const places = ctx.byPlace && !ctx.pos ? lists.map((l) => l.map((c) => (typeof c === 'string' ? keyOf(c) : `${c.tag}#${(c.attrs.id ?? '').replace(/\d+/g, '')}`))) : keys;
  if (places.every((k) => k.join('\n') === places[0].join('\n')) || perPage) {
    const out: Array<TChild | Raw> = [];
    for (let i = 0; i < keys[0].length; i++) {
      const c = alignSlot(ctx, lists.map((l) => l[i]), rows, hint);
      if (!c) return [region(ctx, lists, rows)];
      out.push(c);
    }
    return out;
  }
  const merge = mergeSlots(places);
  if (!merge) return [region(ctx, lists, rows)];
  if (merge.outliers.length) {
    merge.outliers.forEach((i) => ctx.outlier(rows[i]));
    const keep = lists.flatMap((_, i) => (merge.outliers.includes(i) ? [] : [i]));
    return alignChildren(ctx, keep.map((i) => lists[i]), keep.map((i) => rows[i]), hint);
  }
  const { maps } = merge;
  const slots = Math.max(...maps.flat()) + 1;
  const out: Array<TChild | Raw> = [];
  for (let s = 0; s < slots; s++) {
    const have = lists.flatMap((l, i) => (maps[i].includes(s) ? [i] : []));
    const nodes = have.map((i) => lists[i][maps[i].indexOf(s)]);
    // A part one page alone has is not template: it is that page's own HTML (absent on the others).
    if (have.length === 1) { out.push(region(ctx, [[nodes[0]]], [rows[have[0]]], false)); continue; }
    const c = alignSlot(ctx, nodes, have.map((i) => rows[i]), hint);
    if (!c) return [region(ctx, lists, rows)];
    if (have.length === lists.length) { out.push(c); continue; }
    const field = ctx.add('boolean', rows, lists.map((_, i) => have.includes(i)), 'show');
    out.push({ k: 'opt', field, child: c as TChild });
  }
  return out;
}

const DATE_OPTIONS = [
  { month: 'long', day: 'numeric', year: 'numeric' }, { month: 'short', day: '2-digit', year: 'numeric' },
  { month: 'short', day: 'numeric', year: 'numeric' }, { month: 'long', day: '2-digit', year: 'numeric' },
  { year: 'numeric', month: '2-digit', day: '2-digit' },
].map((o) => ({ ...o, timeZone: 'UTC' } as Intl.DateTimeFormatOptions));
/** The languages a date may be written in: English, then the page's own (when it is one Intl knows). */
function dateLocales(lang?: string): string[] {
  let own: string[] = [];
  try { own = lang ? Intl.DateTimeFormat.supportedLocalesOf([lang]) : []; } catch { /* not a language tag */ }
  return [...new Set(['en-US', 'en-GB', ...own])];
}
/** A text field whose every value is a day one Intl format writes exactly so → ISO dates + that format. The day is the
 *  text read as a date (English), or one the page says of itself (`days`: its publish day, each way the page says it) —
 *  so `3. Oktober 2026` is a date too. A text no format reproduces stays text: never a date that renders differently. */
function asDate(values: unknown[], days: string[][] = [], lang?: string): { iso: Array<string | undefined>; format: DateFormat } | null {
  const present = values.filter((v): v is string => typeof v === 'string');
  if (!present.length || !present.every((v) => /\d{4}/.test(v) && /\p{L}{3}|\d{1,2}[./-]\d{1,2}/u.test(v))) return null;
  const candidates = values.map((v, i) => {
    if (typeof v !== 'string') return [];
    const d = new Date(Date.parse(v.trim()));
    const read = Number.isNaN(d.getTime()) ? [] : [`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`];
    return [...read, ...(days[i] ?? [])];
  });
  for (const locale of dateLocales(lang)) for (const options of DATE_OPTIONS) {
    const format = new Intl.DateTimeFormat(locale, options); // what toLocaleDateString(locale, options) writes
    const iso: Array<string | undefined> = [];
    const all = values.every((v, i) => {
      const written = (d: string) => { const at = new Date(`${d}T00:00:00Z`); return Number.isNaN(at.getTime()) ? null : format.format(at); };
      const day = typeof v === 'string' ? candidates[i].find((d) => written(d) === v.trim()) : undefined;
      iso.push(day);
      return typeof v !== 'string' || day !== undefined;
    });
    if (all) return { iso, format: { locale, options } };
  }
  return null;
}

const camel = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+(.)/g, (_m, c: string) => c.toUpperCase()).replace(/[^a-zA-Z0-9]/g, '')
  .replace(/^[0-9]+/, '');
const SUFFIX: Record<Kind, string> = { text: 'Text', date: 'Date', url: 'Link', image: 'Image', boolean: 'Show', list: 'List', html: 'Html' };

/** A list's name from its items: the section their links point into (/topics/… → topics), or an id prefix (comment_1). */
function itemsName(c: Ctx): string {
  const values = (kind: Kind, hint: string) => c.fields.find((f) => f.kind === kind && f.hint === hint)?.values.filter((v): v is string => typeof v === 'string') ?? [];
  const sections = values('url', 'href').map((v) => v.match(/^\/([\w-]+)\/[^/]/)?.[1]);
  const top = sections.reduce((m, s) => (s ? m.set(s, (m.get(s) ?? 0) + 1) : m), new Map<string, number>());
  const [best] = [...top].sort((a, b) => b[1] - a[1]);
  if (best && best[1] >= sections.length * 0.8) return camel(best[0]); // most links: one may point outside the sitemap
  const ids = new Set(values('text', 'id').map((v) => v.match(/^([a-z]+)[-_]\d/i)?.[1]));
  if (ids.size === 1 && [...ids][0]) return `${camel([...ids][0]!)}s`;
  return '';
}

/** Where a page's body was, when it is known (pour.ts findBody found it by the record's own words): this element. */
export const BODY = 'wp-body';

/** `head`: what each page says of itself — its language and when it was published (for dates in that language).
 *  `body`: the page's body, set aside — its content has the BODY element there. Without it, the body is the varying
 *  part with the most text.
 *  `looks: 'values'`: the pages are known to be one thing (records of one type, comments), so a part is told by its place
 *  and its look is a value — a field the record's facts may write (growth ledger, S28). Without it a look is part of
 *  what an element is: two recurring looks at one place are two kinds of part. */
export function inferTemplate(input: Array<{ route: string; content: Node[]; head?: { lang?: string; published?: string[] }; body?: Node[] }>,
  { looks }: { looks?: 'values' } = {}): Template | null {
  const pages = input.map((p) => p.content);
  const days = input.map((p) => [...new Set((p.head?.published ?? []).flatMap((at) => at.match(/^\d{4}-\d\d-\d\d/)?.[0] ?? []))]);
  const lang = input[0]?.head?.lang;
  const ctx = new Ctx(pages.length, input.map((p) => p.route), undefined, undefined, looks === 'values');
  const raw = alignChildren(ctx, pages, pages.map((_, i) => i), 'root');
  if (raw.length === 1 && raw[0].k === 'region') return null;
  const known = input.length > 0 && input.every((p) => p.body);
  const body = known ? null : ctx.regions.reduce<(typeof ctx.regions)[number] | null>((b, r) => (r.prose && r.text > (b?.text ?? 0) ? r : b), null);
  const fields: FieldDef[] = [];
  const entries: Entry[] = pages.map((_, i) => ({ values: {}, body: input[i].body ?? body?.rows[i] ?? [] }));
  const names = new Set<string>();
  const unique = (wanted: string) => {
    const base = /^[a-z]/.test(wanted) ? wanted : 'field';
    let n = base;
    for (let k = 2; names.has(n); k++) n = `${base}${k}`;
    names.add(n);
    return n;
  };
  const setField = (name: string, kind: Kind, values: unknown[], of?: Kind) => {
    fields.push({ name, kind, optional: values.some((v) => v === undefined), ...(of ? { of } : {}) });
    values.forEach((v, i) => { if (v !== undefined) entries[i].values[name] = v; });
  };
  let lastLit = '';
  const lits: string[] = [];
  const lists: string[] = [];
  const titled = new Set<string>();
  const finish = (t: TChild | Raw, c: Ctx, top: boolean, prefix: string, owned?: (f: RawField) => unknown[]): TChild => {
    const field = (id: string, hint: string, opt: { values?: unknown[]; name?: string; kind?: Kind } = {}): string => {
      const f = c.fields.find((x) => x.id === id)!;
      const kind = opt.kind ?? f.kind;
      const raw = opt.values ?? f.values;
      const values = owned ? owned({ ...f, kind, values: raw }) : raw;
      const name = unique(opt.name ?? (prefix ? `${prefix}${SUFFIX[kind]}` : hint));
      setField(name, owned ? 'list' : kind, values, owned ? kind : undefined);
      return name;
    };
    switch (t.k) {
      case 'lit': if (t.s.trim()) { lastLit = t.s.trim(); lits.push(lastLit); } return t;
      case 'text': {
        const f = c.fields.find((x) => x.id === t.field)!;
        const present = f.values.filter((v): v is string => typeof v === 'string');
        const pre = present.reduce((p, v) => (v.startsWith(p) ? p : v.match(/^\s*/)![0].length < p.length ? v.match(/^\s*/)![0] : p), present[0]?.match(/^\s*/)![0] ?? '');
        const post = present.reduce((p, v) => (v.endsWith(p) ? p : v.match(/\s*$/)![0].length < p.length ? v.match(/\s*$/)![0] : p), present[0]?.match(/\s*$/)![0] ?? '');
        const trimmed = f.values.map((v) => (typeof v === 'string' ? v.slice(pre.length, v.length - post.length) : v));
        const around = { ...(pre ? { pre } : {}), ...(post ? { post } : {}) };
        const date = !owned ? asDate(trimmed, days, lang) : !trimmed.includes(undefined) ? asDate(trimmed) : null; // an item has no page of its own to ask
        if (date) return { k: 'text', field: field(t.field, 'date', { values: date.iso, kind: 'date', name: prefix ? `${prefix}Date` : 'date' }), date: date.format, ...around };
        const title = (f.hint === 'h1' && !prefix) || (prefix && !titled.has(prefix));
        if (prefix) titled.add(prefix);
        return { k: 'text', field: field(t.field, title && !prefix ? 'title' : 'text', { values: trimmed, ...(title && prefix ? { name: `${prefix}Title` } : {}) }), ...around };
      }
      case 'el': {
        if (t.node.tag === BODY) return { k: 'body' };
        const attrFields = Object.fromEntries(Object.entries(t.attrFields).map(([a, id]) => [a, field(id, a === 'href' ? 'link' : a === 'src' ? 'image' : a)]));
        const children = t.children.map((ch) => finish(ch, c, top, prefix, owned));
        return { ...t, attrFields, children };
      }
      case 'opt': {
        const [litMark, listMark] = [lits.length, lists.length];
        const child = finish(t.child, c, top, prefix, owned);
        const inner = lists[listMark] ?? lits.slice(litMark).find((l) => l.length <= 24) ?? '';
        return { k: 'opt', field: field(t.field, `show${camel(inner).replace(/^./, (x) => x.toUpperCase())}`), child };
      }
      case 'region':
        if (top && body && t.id === body.id && c === ctx) return { k: 'body' };
        return { k: 'html', field: (() => {
          const r = c.regions[t.id];
          const name = unique(prefix ? `${prefix}Html` : 'html');
          const vals = owned ? owned({ id: '', kind: 'html', values: r.rows, hint: '' }) : r.rows;
          setField(name, owned ? 'list' : 'html', vals, owned ? 'html' : undefined);
          return name;
        })() };
      case 'rawItems': {
        if (top && body && t.region === body.id && c === ctx) return { k: 'body' };
        if (owned) return finish({ k: 'region', id: t.region }, c, top, prefix, owned); // a list inside an item: per-item HTML
        const base = (lastLit.length <= 24 && camel(lastLit)) || itemsName(t.ctx) || 'items';
        const items = unique(base);
        lists.push(items);
        // An item without a value (inside its optional part) holds '' / false: lists stay flat strings or booleans.
        const per = (f: RawField) => pages.map((_, r) => f.values.filter((_v, j) => t.owner[j] === r)
          .map((v) => (v === undefined ? (f.kind === 'boolean' ? false : '') : v)));
        const item = finish(t.item, t.ctx, false, items, per);
        return { k: 'items', field: items, item, ...(t.sep ? { sep: t.sep } : {}) };
      }
      default: return t;
    }
  };
  const root = raw.map((t) => finish(t, ctx, true, ''));
  return { root, fields, entries, outliers: [...ctx.outliers].sort((a, b) => a - b) };
}

/** Markup that is the same for every entry, as template nodes. */
const literal = (n: Node): TChild => (typeof n === 'string' ? { k: 'lit', s: n }
  : { k: 'el', node: { ...n, children: [] }, attrFields: {}, children: n.children.map(literal) });
/** The template with the list `node` (directly under the root or an element) replaced by `markup`; null when it sits elsewhere. */
export function withMarkup(root: TChild[], node: TChild, markup: Node[]): TChild[] | null {
  let found = false;
  const swap = (ts: TChild[]): TChild[] => ts.flatMap((t) => {
    if (t === node) { found = true; return markup.map(literal); }
    return t.k === 'el' ? [{ ...t, children: swap(t.children) }] : [t];
  });
  const out = swap(root);
  return found ? out : null;
}

/** Page k rebuilt from the template and its entry (what the route renders): the check that a page belongs. */
export function instantiate(t: Template, k: number, route: string): Node[] {
  const { values, body } = t.entries[k];
  const out = (c: TChild, get: (f: string) => unknown, pos: [number, number]): Node[] => {
    switch (c.k) {
      case 'lit': return [c.s];
      case 'text': {
        const v = get(c.field);
        if (v === undefined || v === '') return [];
        const s = c.date ? new Date(`${v}T00:00:00Z`).toLocaleDateString(c.date.locale, c.date.options) : String(v);
        return [`${c.pre ?? ''}${s}${c.post ?? ''}`];
      }
      case 'el': {
        const attrs = { ...c.node.attrs };
        for (const [a, f] of Object.entries(c.attrFields)) if (a !== 'class') { const v = get(f); if (v !== undefined) attrs[a] = String(v); } // no value: the page's element doesn't have the attribute
        const look = c.active ? ((attrs.href ?? '') === route ? c.active.on : c.active.normal)
          : c.edge ? ((c.edge.at === 'first' ? pos[0] === 0 : pos[0] === pos[1] - 1) ? c.edge.on : c.edge.normal)
          : c.attrFields.class ? String(get(c.attrFields.class) ?? '') : null;
        const classes = look === null ? c.node.classes : look.split(' ').filter(Boolean);
        return [{ ...c.node, attrs, classes, children: c.children.flatMap((ch) => out(ch, get, pos)) }];
      }
      case 'opt': return get(c.field) ? out(c.child, get, pos) : [];
      case 'items': {
        const own = (x: TChild): string[] => (x.k === 'text' || x.k === 'html' ? [x.field] : x.k === 'opt' ? [x.field, ...own(x.child)]
          : x.k === 'el' ? [...Object.values(x.attrFields), ...x.children.flatMap(own)] : []);
        const lists = own(c.item);
        const n = lists.length ? (values[lists[0]] as unknown[] | undefined)?.length ?? 0 : 0;
        return Array.from({ length: n }, (_, i) => [...(i > 0 && c.sep ? [c.sep] : []), ...out(c.item, (f) => (values[f] as unknown[] | undefined)?.[i], [i, n])]).flat();
      }
      case 'body': return body;
      case 'html': { const v = get(c.field); return Array.isArray(v) ? (v as Node[]) : []; }
    }
  };
  return t.root.flatMap((c) => out(c, (f) => values[f], [0, 1]));
}

const canonical = (nodes: Node[]): unknown[] => nodes.reduce<Node[]>((a, n) => {
  if (typeof n === 'string' && typeof a[a.length - 1] === 'string') a[a.length - 1] += n; else a.push(n);
  return a;
}, []).map((n) => (typeof n === 'string' ? n
  : [n.tag, n.classes.join(' '), Object.entries(n.attrs).sort(), n.raw ?? '', JSON.stringify(n.expr ?? null), canonical(n.children)]));
/** Does page k rebuild exactly from the template? */
export const fits = (t: Template, k: number, route: string, content: Node[]) =>
  JSON.stringify(canonical(instantiate(t, k, route))) === JSON.stringify(canonical(content));

/** The fields that are an element's look (its classes, where the pages differ in them) — not inside a list's items. */
export function lookFields(root: TChild[]): Set<string> {
  const looks = (t: TChild): string[] => (t.k === 'el' ? [...(t.attrFields.class ? [t.attrFields.class] : []), ...t.children.flatMap(looks)] : t.k === 'opt' ? looks(t.child) : []);
  return new Set(root.flatMap(looks));
}
