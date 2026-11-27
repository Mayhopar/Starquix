import { describe, it, expect } from 'vitest';
import { chooseSamples, openApi, readComments, readRecords, type JsonAnswer, type WpRecord } from '../siteContent';

const HOME = 'https://ex.com/';
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const raw = (id: number, over: Record<string, unknown> = {}) => ({ id, link: `${HOME}2026/${id}/`, slug: `p${id}`, date: `2026-01-${String(id % 28 + 1).padStart(2, '0')}T10:00:00`,
  modified: '2026-02-01T10:00:00', title: { rendered: `Post &#8217;${id}&#8217;` }, content: { rendered: `<p>${words(40)}</p>`, protected: false },
  excerpt: { rendered: '<p>Short</p>' }, format: 'standard', author: 1, featured_media: 0, categories: [3], tags: [], ...over });

/** A site's API as a table of answers: what isn't listed answers 404. */
function site(routes: Record<string, (q: URLSearchParams) => JsonAnswer>, calls: string[] = []) {
  return async (url: string): Promise<JsonAnswer> => {
    calls.push(url);
    const u = new URL(url);
    const path = u.searchParams.get('rest_route') ?? u.pathname.replace(/^\/wp-json/, '');
    return routes[path]?.(u.searchParams) ?? { status: 404, body: { code: 'rest_no_route' } };
  };
}
const paged = (all: unknown[]) => (q: URLSearchParams): JsonAnswer => {
  const per = Number(q.get('per_page') ?? 10), page = Number(q.get('page') ?? 1);
  return { status: 200, body: all.slice((page - 1) * per, page * per), total: all.length, pages: Math.ceil(all.length / per) };
};
const base = (posts: unknown[], more: Record<string, (q: URLSearchParams) => JsonAnswer> = {}) => ({
  '/': () => ({ status: 200, body: { namespaces: ['wp/v2'] } }),
  '/wp/v2/types': () => ({ status: 200, body: {
    post: { rest_base: 'posts', taxonomies: ['category', 'post_tag'] }, page: { rest_base: 'pages', taxonomies: [] },
    attachment: { rest_base: 'media', taxonomies: [] }, wp_block: { rest_base: 'blocks', taxonomies: [] }, wp_navigation: { rest_base: 'navigation', taxonomies: [] } } }),
  '/wp/v2/taxonomies': () => ({ status: 200, body: { category: { rest_base: 'categories' }, post_tag: { rest_base: 'tags' } } }),
  '/wp/v2/posts': paged(posts),
  '/wp/v2/pages': paged([raw(900, { link: `${HOME}about/`, title: { rendered: 'About' }, categories: undefined, tags: undefined })]),
  '/wp/v2/media': (q: URLSearchParams) => (q.get('include') ? { status: 200, body: [{ id: 77, source_url: `${HOME}files/a.jpg`, alt_text: 'A' }] }
    : { status: 200, body: [{ id: 77, link: `${HOME}a/`, source_url: `${HOME}files/a.jpg` }] }), // no content: not a type of content
  '/wp/v2/blocks': () => ({ status: 401, body: {} }),
  '/wp/v2/navigation': paged([raw(950, { link: `${HOME}?p=950` })]), // answers like a post: WordPress's own machinery all the same
  '/wp/v2/categories': paged([{ id: 3, name: 'Asides &amp; more', slug: 'asides', link: `${HOME}category/asides/` }]),
  '/wp/v2/tags': paged([{ id: 9, name: 'General', slug: 'general', link: `${HOME}tag/general/` }]),
  '/wp/v2/users': () => ({ status: 200, body: [{ id: 1, name: 'Matt', link: `${HOME}author/matt/` }] }),
  ...more,
});
const now = async () => {};

describe('the site’s data API (growth ledger, S1–S7)', () => {
  it('is found at wp-json, else at ?rest_route=/; a site without one has none', async () => {
    expect(await openApi(HOME, site(base([])))).toBe('https://ex.com/wp-json/');
    const plain = async (url: string): Promise<JsonAnswer> => (new URL(url).searchParams.get('rest_route') === '/' ? { status: 200, body: { namespaces: ['wp/v2'] } } : { status: 404, body: '<html>' });
    expect(await openApi(HOME, plain)).toBe('https://ex.com/?rest_route=/');
    expect(await openApi(HOME, async () => ({ status: 403, body: '<html>Just a moment…' }))).toBeNull();
    expect(await openApi(HOME, async () => { throw new Error('net::ERR_FAILED'); })).toBeNull();
  });

  it('reads every record of every type that answers content — pages apart, media and blocks not', async () => {
    const posts = Array.from({ length: 230 }, (_, i) => raw(i + 1, i === 0 ? { featured_media: 77, tags: [9], format: 'video' } : {}));
    const got = (await readRecords('https://ex.com/wp-json/', site(base(posts)), { wait: now }))!;
    expect([...got.types.keys()]).toEqual(['post']);
    expect(got.types.get('post')).toHaveLength(230);
    expect(got.pages.map((p) => p.link)).toEqual(['https://ex.com/about/']);
    expect(got.types.get('post')![0]).toMatchObject({ id: 1, type: 'post', title: 'Post ’1’', format: 'video', date: '2026-01-02T10:00:00',
      author: { name: 'Matt', link: 'https://ex.com/author/matt/' }, featured: { url: 'https://ex.com/files/a.jpg', alt: 'A' },
      terms: { category: [{ id: 3, name: 'Asides & more', slug: 'asides', link: 'https://ex.com/category/asides/' }], post_tag: [{ id: 9, name: 'General', slug: 'general', link: 'https://ex.com/tag/general/' }] } });
    expect(got.missed).toBe(0);
  });

  it('a request that fails is asked again; one that never answers costs its records, counted', async () => {
    const posts = Array.from({ length: 230 }, (_, i) => raw(i + 1));
    let failed = 0;
    const flaky = base(posts, { '/wp/v2/posts': (q) => (q.get('page') === '2' && failed++ < 2 ? { status: 503, body: '' } : paged(posts)(q)) });
    expect((await readRecords('https://ex.com/wp-json/', site(flaky), { wait: now }))!.types.get('post')).toHaveLength(230);
    const dead = base(posts, { '/wp/v2/posts': (q) => (q.get('page') === '2' ? { status: 503, body: '' } : paged(posts)(q)) });
    const got = (await readRecords('https://ex.com/wp-json/', site(dead), { wait: now }))!;
    expect(got.types.get('post')).toHaveLength(130);
    expect(got.missed).toBe(100);
  });

  it('a site that doesn’t say how many pages a list has is read until a page comes short', async () => {
    const posts = Array.from({ length: 230 }, (_, i) => raw(i + 1));
    const bare = (all: unknown[]) => (q: URLSearchParams): JsonAnswer => {
      const page = Number(q.get('page') ?? 1);
      return page > Math.ceil(all.length / 100) ? { status: 400, body: { code: 'rest_post_invalid_page_number' } } : { status: 200, body: all.slice((page - 1) * 100, page * 100) };
    };
    const got = (await readRecords('https://ex.com/wp-json/', site(base(posts, { '/wp/v2/posts': bare(posts) })), { wait: now }))!;
    expect(got.types.get('post')).toHaveLength(230);
    expect(got.missed).toBe(0);
  });

  it('a post behind a password isn’t imported', async () => {
    const posts = [raw(1), raw(2, { content: { rendered: '', protected: true } }), raw(3)];
    expect((await readRecords('https://ex.com/wp-json/', site(base(posts)), { wait: now }))!.types.get('post')!.map((p) => p.id)).toEqual([1, 3]);
  });

  it('comments: all of them, each post’s oldest first; a cancelled read stops asking', async () => {
    const all = Array.from({ length: 250 }, (_, i) => ({ id: 1000 - i, post: i % 2 ? 7 : 8, parent: i === 3 ? 999 : 0, author_name: 'Ann &amp; Bo', author_url: '',
      date: `2026-03-01T10:${String(59 - Math.floor(i / 5)).padStart(2, '0')}:00`, content: { rendered: '<p>Hi</p>\n' }, author_avatar_urls: { 24: 'https://g.com/avatar/abc?s=24', 96: 'https://g.com/avatar/abc?s=96' } }));
    const calls: string[] = [];
    const json = site({ '/wp/v2/comments': paged(all) }, calls);
    const got = await readComments('https://ex.com/wp-json/', json, { wait: now });
    expect(got.comments).toHaveLength(250);
    expect(got.missed).toBe(0);
    const of7 = got.comments.filter((c) => c.post === 7);
    expect(of7.map((c) => c.date)).toEqual([...of7.map((c) => c.date)].sort());
    expect(got.comments.find((c) => c.id === 997)).toMatchObject({ post: 7, parent: 999, author: 'Ann & Bo', url: '', avatar: 'https://g.com/avatar/abc?s=96', html: '<p>Hi</p>\n' });
    // the first pages only (to choose samples by), then the rest
    calls.length = 0;
    expect((await readComments('https://ex.com/wp-json/', json, { wait: now, to: 1 })).comments).toHaveLength(100);
    expect(calls).toHaveLength(1);
    const stop = new AbortController();
    stop.abort();
    await expect(readComments('https://ex.com/wp-json/', json, { wait: now, signal: stop.signal })).rejects.toThrow();
  });
});

describe('the posts captured for the look (growth ledger, S9)', () => {
  const rec = (id: number, over: Partial<WpRecord> = {}): WpRecord => ({ id, type: 'post', link: `${HOME}${id}/`, slug: `p${id}`, date: `2026-01-01T00:00:${String(99 - id).padStart(2, '0')}`, modified: '',
    title: `T${id}`, content: `<p>${words(40)}</p>`, excerpt: '', format: 'standard', terms: { category: [], post_tag: [] }, ...over });

  it('together show the most of what the posts are made of; the newest is always one', () => {
    const tag = { id: 9, taxonomy: 'post_tag', name: 'General', slug: 'general', link: '' };
    const records = [
      rec(1), rec(2), rec(3), rec(4),
      rec(5, { format: 'video', content: `<figure class="wp-block-embed"><iframe src="x"></iframe></figure><p>${words(40)}</p>` }),
      rec(6, { format: 'video', content: `<figure class="wp-block-embed"><iframe src="x"></iframe></figure><p>${words(40)}</p>` }),
      rec(7, { terms: { category: [], post_tag: [tag] } }), rec(8, { terms: { category: [], post_tag: [tag, { ...tag, id: 10 }] } }),
      rec(9, { featured: { url: 'a.jpg', alt: '' } }),
      rec(10, { content: '<p>Too short to find in a page.</p>', format: 'quote' }),
      rec(11), rec(12),
    ];
    const picked = chooseSamples(records, new Map([[11, 3], [12, 90]]), new Set([11]), 9).map((r) => r.id);
    expect(picked[0]).toBe(1);                         // the newest
    expect(picked).toHaveLength(9);
    // most of them of the commonest design (standard, no featured picture) — with comments and without, with one tag, with two…
    expect(picked.slice(0, 6).sort((a, b) => a - b)).toEqual([1, 2, 3, 7, 8, 11]);
    expect(picked).toEqual(expect.arrayContaining([5, 9])); // …then what else there is: a video with its embed, a featured picture
    expect(picked).not.toContain(10);                  // nothing to find its body by
    expect(picked).not.toContain(12);                  // ninety comments: too heavy a page to capture for the look
  });

  it('a type with no more records than samples: all of them, short ones too', () => {
    const records = [rec(1), rec(2, { content: '<p>Short.</p>' }), rec(3)];
    expect(chooseSamples(records, new Map(), new Set(), 12).map((r) => r.id)).toEqual([1, 2, 3]);
  });
});
