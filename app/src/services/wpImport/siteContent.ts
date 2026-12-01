/**
 * WordPress import: what the site says it holds (growth ledger, S) — its posts, pages, terms and comments, read from the
 * data API every WordPress site has unless it is closed (`/wp-json/wp/v2/`). No login: only what the public may read.
 */
export interface JsonAnswer { status: number; body: unknown; /** X-WP-Total, X-WP-TotalPages. */ total?: number; pages?: number }
/** One GET by the capture session; rejects when the site can't be reached. */
export type ReadJson = (url: string) => Promise<JsonAnswer>;

export interface Term { id: number; taxonomy: string; name: string; slug: string; link: string }
export interface WpRecord { id: number; type: string; link: string; slug: string; /** On the site's clock: `2026-11-26T05:10:24`. */ date: string; modified: string;
  /** Text. */ title: string; /** HTML. */ content: string; excerpt: string; format: string;
  author?: { name: string; link: string }; featured?: { url: string; alt: string }; /** By taxonomy, in the API's order. */ terms: Record<string, Term[]> }
export interface WpComment { id: number; post: number; /** 0: no parent. */ parent: number; author: string; url: string; avatar: string; date: string; html: string }
export interface SiteRecords { /** The collections' records by type, newest first. */ types: Map<string, WpRecord[]>; pages: WpRecord[];
  /** Records the site has that couldn't be read; records past the limit. */ missed: number; more: number }

interface Options { signal?: AbortSignal; /** Between two tries of a request. */ wait?: (ms: number) => Promise<void>; onProgress?: (done: number, total: number) => void }

/** As many records a request asks for (WordPress's most). */
export const PER = 100;
const AT_ONCE = 4;
const MOST_PAGES = 100;          // S6: the newest 10,000 records of a type
const MOST_COMMENT_PAGES = 2000; // …and 200,000 comments
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const rendered = (v: unknown) => str((v as { rendered?: unknown } | undefined)?.rendered);
/** HTML as the text it shows (a title's `&#8217;`). */
export const textOf = (html: string): string => (/[&<]/.test(html) ? new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '' : html);

/** An address under the API's root: `<root>wp/v2/posts?…`, or `?rest_route=/wp/v2/posts&…` where the site has plain permalinks. */
function address(root: string, path: string, params: Record<string, string | number> = {}): string {
  const url = new URL(root);
  if (url.searchParams.has('rest_route')) url.searchParams.set('rest_route', `/${path}`); else url.pathname += path;
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  return url.href;
}

/** The API's root, or null: the site has none the public may read (S1, S2). */
export async function openApi(home: string, json: ReadJson): Promise<string | null> {
  for (const root of [new URL('wp-json/', home).href, new URL('?rest_route=/', home).href]) {
    const answer = await json(root).catch(() => null);
    const namespaces = (answer?.body as { namespaces?: unknown } | null)?.namespaces;
    if (answer?.status === 200 && Array.isArray(namespaces) && namespaces.includes('wp/v2')) return root;
  }
  return null;
}

/** One request, asked up to three times (S4): a busy server answers 429 or 5xx, a connection drops. */
async function ask(json: ReadJson, url: string, { signal, wait = pause }: Options): Promise<JsonAnswer | null> {
  for (const delay of [0, 1000, 3000]) {
    signal?.throwIfAborted();
    if (delay) await wait(delay);
    const answer = await json(url).catch(() => null);
    if (answer && answer.status !== 429 && answer.status < 500) return answer.status === 200 ? answer : null;
  }
  return null;
}

async function pool<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < items.length) await run(items[next++]); }));
}

/** A whole list (S4), from page `from` on: at once where the site says how many pages it has (X-WP-TotalPages) — else one
 *  after another until a page comes short (a proxy that strips the header; the way Sanity's migration course reads
 *  WordPress). `first`: page `from`'s answer, when it was already asked. → the items in order; `pages` and `total` as
 *  the site says them; `missed`: items on pages that never answered. */
async function listAll(root: string, json: ReadJson, path: string, params: Record<string, string | number>, options: Options,
  { from = 1, to = Infinity, first, tick = () => {} }: { from?: number; to?: number; first?: JsonAnswer | null; tick?: (done: number, total: number) => void } = {}) {
  const page = async (n: number) => { const answer = await ask(json, address(root, path, { ...params, page: n }), options); return Array.isArray(answer?.body) ? answer! : null; };
  const head = first === undefined ? await page(from) : first;
  const items = [...((head?.body as unknown[] | undefined) ?? [])];
  let missed = 0;
  if (head?.pages !== undefined) {
    const numbers = Array.from({ length: Math.max(0, Math.min(head.pages, to) - from) }, (_, i) => from + 1 + i);
    const rest: Array<unknown[] | null> = numbers.map(() => null);
    let done = 0;
    await pool(numbers.map((n, k) => ({ n, k })), async ({ n, k }) => { rest[k] = (await page(n))?.body as unknown[] ?? null; tick(++done, numbers.length); });
    rest.forEach((r, k) => { if (r) items.push(...r); else missed += Math.min(PER, (head.total ?? Infinity) - (numbers[k] - 1) * PER) || PER; });
  } else {
    for (let n = from + 1, last = items.length; last === PER && n <= to; n++) {
      const next = (await page(n))?.body as unknown[] | undefined;
      last = next?.length ?? 0;
      items.push(...(next ?? []));
    }
  }
  return { items, pages: head?.pages, total: head?.total ?? items.length, missed };
}

/** The site's records (S3–S6), or null when the API doesn't say what types it has. */
export async function readRecords(root: string, json: ReadJson, options: Options = {}): Promise<SiteRecords | null> {
  const types = (await ask(json, address(root, 'wp/v2/types'), options))?.body as Record<string, { rest_base?: unknown; taxonomies?: unknown }> | undefined;
  if (!types || typeof types !== 'object') return null;
  const taxonomies = ((await ask(json, address(root, 'wp/v2/taxonomies'), options))?.body ?? {}) as Record<string, { rest_base?: unknown }>;
  const baseOf = (taxonomy: string) => str(taxonomies[taxonomy]?.rest_base);
  // Which types are content is told by their answer (a `link` and a `content`), not by their names.
  const found: Array<{ type: string; base: string; taxonomies: string[]; first: JsonAnswer; params: Record<string, string | number> }> = [];
  await pool(Object.entries(types), async ([type, t]) => {
    const base = str(t?.rest_base);
    if (!/^[\w-]+$/.test(base) || type.startsWith('wp_')) return; // `wp_`: the prefix WordPress keeps for its own machinery (a navigation answers like a post)
    const own = (Array.isArray(t.taxonomies) ? t.taxonomies.filter((x): x is string => typeof x === 'string') : []).filter(baseOf);
    const params = { per_page: PER, _fields: ['id', 'link', 'slug', 'date', 'modified', 'title', 'content', 'excerpt', 'format', 'author', 'featured_media', ...own.map(baseOf)].join() };
    const first = await ask(json, address(root, `wp/v2/${base}`, { ...params, page: 1 }), options);
    const [one] = Array.isArray(first?.body) ? first!.body as Array<{ link?: unknown; content?: unknown }> : [];
    if (typeof one?.link !== 'string' || typeof (one.content as { rendered?: unknown } | undefined)?.rendered !== 'string') return;
    found.push({ type, base, taxonomies: own, first: first!, params });
  });
  const pagesLeft = found.reduce((n, f) => n + Math.min(f.first.pages ?? 1, MOST_PAGES) - 1, 0);
  let done = 0;
  let missed = 0;
  let more = 0;
  const raw = new Map<string, Array<Record<string, unknown>>>();
  for (const f of found) {
    const list = await listAll(root, json, `wp/v2/${f.base}`, f.params, options, { first: f.first, to: MOST_PAGES, tick: () => options.onProgress?.(++done, pagesLeft) });
    missed += list.missed;
    more += Math.max(0, list.total - MOST_PAGES * PER);
    raw.set(f.type, list.items as Array<Record<string, unknown>>);
  }
  // Terms, authors and featured pictures, by id.
  const terms = new Map<string, Map<number, Term>>();
  await pool([...new Set(found.flatMap((f) => f.taxonomies))], async (taxonomy) => {
    const { items } = await listAll(root, json, `wp/v2/${baseOf(taxonomy)}`, { per_page: PER, _fields: 'id,name,slug,link' }, options, { to: 50 });
    terms.set(taxonomy, new Map((items as Array<Record<string, unknown>>).map((t) => [Number(t.id), { id: Number(t.id), taxonomy, name: textOf(str(t.name)), slug: str(t.slug), link: str(t.link) }])));
  });
  const users = (await ask(json, address(root, 'wp/v2/users', { per_page: PER, _fields: 'id,name,link' }), options))?.body;
  const authors = new Map((Array.isArray(users) ? users as Array<Record<string, unknown>> : []).map((u) => [Number(u.id), { name: textOf(str(u.name)), link: str(u.link) }]));
  const wanted = [...new Set([...raw.values()].flat().map((r) => Number(r.featured_media)).filter((id) => id > 0))];
  const media = new Map<number, { url: string; alt: string }>();
  await pool(Array.from({ length: Math.ceil(wanted.length / PER) }, (_, i) => wanted.slice(i * PER, (i + 1) * PER)), async (ids) => {
    const answer = await ask(json, address(root, 'wp/v2/media', { include: ids.join(), per_page: PER, _fields: 'id,source_url,alt_text' }), options);
    for (const m of (Array.isArray(answer?.body) ? answer!.body as Array<Record<string, unknown>> : [])) if (str(m.source_url)) media.set(Number(m.id), { url: str(m.source_url), alt: str(m.alt_text) });
  });
  const out: SiteRecords = { types: new Map(), pages: [], missed, more };
  for (const f of found) {
    const records = raw.get(f.type)!.flatMap((r): WpRecord[] => {
      if ((r.content as { protected?: unknown } | undefined)?.protected === true || !str(r.link)) return []; // S5
      return [{ id: Number(r.id), type: f.type, link: str(r.link), slug: str(r.slug), date: str(r.date), modified: str(r.modified), title: textOf(rendered(r.title)),
        content: rendered(r.content), excerpt: rendered(r.excerpt), format: str(r.format) || 'standard',
        ...(authors.has(Number(r.author)) ? { author: authors.get(Number(r.author))! } : {}), ...(media.has(Number(r.featured_media)) ? { featured: media.get(Number(r.featured_media))! } : {}),
        terms: Object.fromEntries(f.taxonomies.map((t) => [t, (Array.isArray(r[baseOf(t)]) ? r[baseOf(t)] as unknown[] : []).flatMap((id) => terms.get(t)?.get(Number(id)) ?? [])])) }];
    });
    if (f.type === 'page') out.pages = records; else if (records.length) out.types.set(f.type, records);
  }
  return out;
}

/** The site's comments (S29, S36), pages `from`…`to` of them (newest first, as the API lists), each post's oldest first.
 *  `pages`: how many the site says it has (unknown: every page was read). */
export async function readComments(root: string, json: ReadJson, { from = 1, to = Infinity, ...options }: Options & { from?: number; to?: number } = {}):
  Promise<{ comments: WpComment[]; pages: number | undefined; missed: number; more: number }> {
  const list = await listAll(root, json, 'wp/v2/comments', { per_page: PER, _fields: 'id,post,parent,author_name,author_url,date,content,author_avatar_urls' }, options,
    { from, to: Math.min(to, MOST_COMMENT_PAGES), tick: options.onProgress });
  const comments = (list.items as Array<Record<string, unknown>>).map((c): WpComment => {
    const avatars = Object.entries((c.author_avatar_urls ?? {}) as Record<string, unknown>).sort((a, b) => Number(b[0]) - Number(a[0]));
    return { id: Number(c.id), post: Number(c.post), parent: Number(c.parent) || 0, author: textOf(str(c.author_name)), url: str(c.author_url), avatar: str(avatars[0]?.[1]),
      date: str(c.date), html: rendered(c.content) };
  }).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
  return { comments, pages: list.pages, missed: list.missed, more: to === Infinity ? Math.max(0, list.total - MOST_COMMENT_PAGES * PER) : 0 };
}

/** A kind of element: its tag and its classes — without the ones that name one thing (`wp-image-1234`, `columns-3`). */
export const kindOf = (tag: string, classes: string) => [tag, ...classes.split(/\s+/).filter((c) => c && !/\d/.test(c)).sort()].join('.');
/** How many letters and digits an HTML's text has. */
const letters = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&[#\w]+;/g, '').replace(/[^\p{L}\p{N}]+/gu, '').length;
/** A sample's body must be findable in its page by its own words (S13); a page with many comments is heavy to capture. */
export const FINDABLE = 120;
const HEAVY = 40;

/** The records captured for the look (S9): all of a small type; else `n` that together show the most of what the type's
 *  records are made of — the newest first. `comments`: how many each post is known to have; `replied`: those with replies. */
export function chooseSamples(records: WpRecord[], comments: Map<number, number>, replied: Set<number>, n: number): WpRecord[] {
  if (records.length <= n) return records;
  const count = (k: number) => (k === 0 ? '0' : k === 1 ? '1' : '2+');
  const factsOf = (r: WpRecord) => new Set([`format:${r.format}`, `featured:${r.featured ? 'yes' : 'no'}`,
    `comments:${replied.has(r.id) ? 'replies' : comments.get(r.id) ? 'some' : '0'}`,
    ...Object.entries(r.terms).map(([taxonomy, terms]) => `${taxonomy}:${count(terms.length)}`),
    ...[...r.content.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)].map(([, tag, attrs]) => `el:${kindOf(tag.toLowerCase(), attrs.match(/\sclass\s*=\s*["']([^"']*)["']/i)?.[1] ?? '')}`)]);
  const facts = records.map(factsOf);
  const weight = new Map<string, number>();
  for (const set of facts) for (const f of set) weight.set(f, (weight.get(f) ?? 0) + 1);
  const words = records.map((r) => letters(r.content));
  // A page heavy to capture is no sample: more than 40 known comments, or content ten times the usual (a gallery of a
  // hundred photos — measured on ma.tt: two such posts were most of an import's 490 MB of files).
  const usual = [...records.map((r) => r.content.length)].sort((a, b) => a - b)[records.length >> 1];
  const light = records.flatMap((r, k) => ((comments.get(r.id) ?? 0) <= HEAVY && r.content.length <= 10 * Math.max(usual, 1000) ? [k] : []));
  const wordy = light.filter((k) => words[k] >= FINDABLE);
  // Too few with enough words (a photo blog): the ones that say the most.
  const open = wordy.length >= n ? wordy : [...wordy, ...light.filter((k) => words[k] < FINDABLE).sort((a, b) => words[b] - words[a])].slice(0, n);
  // Two thirds of them of the commonest design — what a WordPress theme lays a post out by: its format, a featured
  // picture or none — and as unlike each other as that design's posts get: each thing the data says of them (comments,
  // replies or none; no, one or several terms) seen twice where it can be, since a part that comes and goes is only
  // learned from two samples each way (learn.ts). The newest first.
  const design = (k: number) => [...facts[k]].filter((f) => f.startsWith('format:') || f.startsWith('featured:')).sort().join(' ');
  const designs = new Map<string, number>();
  for (const k of open) designs.set(design(k), (designs.get(design(k)) ?? 0) + 1);
  const [commonest] = [...designs].sort((a, b) => b[1] - a[1])[0] ?? [''];
  const says = (k: number) => [...facts[k]].filter((f) => !f.startsWith('el:') && !f.startsWith('format:') && !f.startsWith('featured:'));
  // …and none of them odd: a post that is what under one in twenty are (no category at all) isn't what the design is made
  // for — its page would be told apart from the others' by what it lacks. (Comments are known only for the newest posts.)
  const odd = (k: number) => says(k).some((f) => !f.startsWith('comments:') && weight.get(f)! * 20 < records.length);
  const typical = open.filter((k) => design(k) === commonest && !odd(k));
  const picked: number[] = open.slice(0, 1);
  const seen = new Map<string, number>();
  const note = (k: number) => says(k).forEach((f) => seen.set(f, (seen.get(f) ?? 0) + 1));
  picked.forEach(note);
  while (picked.length < Math.ceil(n * 2 / 3)) {
    // the post that says the most things not yet seen twice
    let best = -1;
    let most = 0;
    for (const k of typical) {
      if (picked.includes(k)) continue;
      const news = says(k).filter((f) => (seen.get(f) ?? 0) < 2).length;
      if (news > most) [best, most] = [k, news];
    }
    const next = best >= 0 ? best : typical.find((k) => !picked.includes(k));
    if (next === undefined) break;
    picked.push(next);
    note(next);
  }
  // …the rest show what else the type's posts are made of.
  const shown = new Set(picked.flatMap((k) => [...facts[k]]));
  while (picked.length < n && picked.length < open.length) {
    const left = open.filter((k) => !picked.includes(k));
    let best = left[0];
    let most = -1;
    for (const k of left) { let gain = 0; for (const f of facts[k]) if (!shown.has(f)) gain += weight.get(f)!; if (gain > most) [best, most] = [k, gain]; } // ties: the newer
    picked.push(best);
    facts[best].forEach((f) => shown.add(f));
  }
  return picked.map((k) => records[k]);
}
