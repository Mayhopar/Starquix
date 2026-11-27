import { describe, it, expect } from 'vitest';
import { bindSlots, buildCollections, type Poured } from '../collections';
import { parseBlogBindings } from '@/utils/blogBinding';
import type { OutNode } from '../decode';
import type { Term, WpComment, WpRecord } from '../siteContent';

const el = (tag: string, children: Array<OutNode | string> = [], attrs: Record<string, string> = {}, classes: string[] = []): OutNode => ({ tag, attrs, classes, children });
const HOME = 'https://ex.com/';
const term = (id: number, name: string, taxonomy = 'category'): Term => ({ id, taxonomy, name, slug: name.toLowerCase(), link: `${HOME}${taxonomy}/${name.toLowerCase()}/` });
const [news, travel, music] = [term(1, 'News'), term(2, 'Travel'), term(3, 'Music')];
const say = (who: string, n: number) => `${who} wrote paragraph number ${n} of this post, and made it long enough to be found again in the page that shows it.`;
const record = (id: number, slug: string, title: string, date: string, cats: Term[], content?: string): WpRecord => ({ id, type: 'post', link: `${HOME}2026/${slug}/`, slug, date, modified: date, title,
  content: content ?? `<p>${say(title, 1)}</p>\n<p>${say(title, 2)}</p>\n`, excerpt: `<p>${title} in short</p>`, format: 'standard', terms: { category: cats } });
const records = [
  record(6, 'foxtrot', 'Foxtrot', '2026-11-28T09:00:00', [music]),
  record(5, 'echo', 'Echo & Co', '2026-11-27T09:00:00', [travel, news], `<p>${say('Echo', 1)}</p>\n<figure class="wp-block-image size-large"><img src="${HOME}files/e.jpg" alt="E" class="wp-image-5"/></figure>\n<p>See <a href="${HOME}2026/alpha/">Alpha</a>.</p>`),
  record(1, 'alpha', 'Alpha', '2026-11-26T05:10:24', [news, travel]),
  record(2, 'bravo', 'Bravo', '2026-11-20T10:00:00', [travel]),
  record(3, 'charlie', 'Charlie', '2026-10-05T11:00:00', [music]),
  record(4, 'delta', 'Delta', '2026-09-01T12:00:00', [news], `<p>${say('Delta', 1)}</p>\n<figure class="wp-block-image size-large"><img src="${HOME}files/d.jpg" alt="D" class="wp-image-4"/></figure>\n<p>${say('Delta', 2)}</p>`),
  record(7, 'golf', 'Golf', '2026-08-01T12:00:00', [travel]),
];
const comment = (id: number, post: number, parent: number, author: string, date: string): WpComment =>
  ({ id, post, parent, author, url: '', avatar: `https://g.com/avatar/h${id}?s=96`, date, html: `<p>${say(author, id)}</p>\n` });
const comments = new Map<number, WpComment[]>([
  [1, [comment(11, 1, 0, 'Ann', '2026-11-26T07:00:00'), comment(12, 1, 11, 'Bo', '2026-11-26T08:00:00')]],
  [3, [comment(31, 3, 0, 'Cy', '2026-10-06T07:00:00')]],
  [4, [comment(41, 4, 0, 'Di', '2026-09-02T07:00:00'), comment(42, 4, 0, 'Ed', '2026-09-03T07:00:00'), comment(43, 4, 0, 'Flo', '2026-09-04T07:00:00')]],
  [5, [comment(51, 5, 0, 'Gus', '2026-11-27T10:00:00')]],
]);
const DAY: Record<string, string> = { '2026-11-26': 'November 26, 2026', '2026-11-20': 'November 20, 2026', '2026-10-05': 'October 5, 2026', '2026-09-01': 'September 1, 2026', '2026-08-01': 'August 1, 2026' };
const item = (c: WpComment, replies: OutNode[] = []): OutNode => el('li', [
  el('article', [el('b', [c.author]), el('div', [el('p', [say(c.author, c.id)], {}, ['mb-[12px]'])])]),
  ...(replies.length ? [el('ol', replies, {}, ['pl-[40px]'])] : []),
], { id: `comment-${c.id}` });
/** A post as its captured page shows it. */
const page = (r: WpRecord, body: OutNode[]) => {
  const route = `/2026/${r.slug}/`;
  const cs = comments.get(r.id) ?? [];
  const tops = cs.filter((c) => !c.parent).map((c) => item(c, cs.filter((x) => x.parent === c.id).map((x) => item(x))));
  return { route, type: 'post', head: { title: `${r.title} | Site`, description: `${r.title} in short`, lang: 'en-US', meta: [], published: [r.date] },
    content: [el('article', [
      el('h1', [r.title], {}, ['text-[32px]']),
      el('a', [el('time', [DAY[r.date.slice(0, 10)]])], { href: route, title: `Permalink to ${r.title}` }),
      el('span', r.terms.category.flatMap((t, i) => [...(i ? [', '] : []), el('a', [t.name], { href: t.link, rel: 'tag' })]), {}, ['cats']),
      el('div', [...body, el('div', [el('a', ['Share'], { href: `${r.link}?share=x` })], {}, ['share'])], {}, ['entry']),
      ...(cs.length ? [el('div', [el('h2', [`Comments (${cs.length})`]), el('ol', tops, {}, ['list-none'])], { id: 'comments' })] : []),
    ])] };
};
const p = (text: string) => el('p', [text], {}, ['mb-[24px]']);
const captured = [
  page(records[2], [p(say('Alpha', 1)), p(say('Alpha', 2))]),
  page(records[3], [p(say('Bravo', 1)), p(say('Bravo', 2))]),
  page(records[4], [p(say('Charlie', 1)), p(say('Charlie', 2))]),
  page(records[5], [p(say('Delta', 1)), el('figure', [el('img', [], { src: '/wp-assets/d.jpg', alt: 'D' })], {}, ['my-[32px]']), p(say('Delta', 2))]),
  page(records[6], [p(say('Golf', 1)), p(say('Golf', 2))]),
];
// The home page lists the newest three — two of them were never captured.
const home = { route: '/', head: { title: 'Site', description: 'Home', lang: 'en-US', meta: [] },
  content: [el('div', ['foxtrot', 'echo', 'alpha'].map((slug) => el('a', [records.find((r) => r.slug === slug)!.title], { href: `/2026/${slug}/` }, ['card'])), {}, ['grid'])] };
const poured: Poured = { records: new Map([['post', records]]), comments, routeOf: (link) => new URL(link).pathname, lang: 'en-US', remote: (v) => v,
  links: new Map(records.map((r) => [r.link, new URL(r.link).pathname])) };

describe('a collection poured from the site’s data (growth ledger, S)', () => {
  const built = buildCollections([...captured, home], undefined, poured);
  const entry = (slug: string) => built.files[`src/content/posts/2026/${slug}.mdx`];
  const route = built.files['src/pages/[...slug].astro']; // date permalinks: one route at the site's root

  it('every record is an entry — the captured ones as captured, the others written from their data', () => {
    expect(Object.keys(built.files).filter((f) => f.startsWith('src/content/posts/')).sort()).toEqual(['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf'].map((s) => `src/content/posts/2026/${s}.mdx`));
    expect([...built.entries].sort()).toEqual([0, 1, 2, 3, 4]);
    expect(entry('alpha')).toContain('title: "Alpha"');
    expect(entry('foxtrot')).toContain('title: "Foxtrot"');
    expect(entry('foxtrot')).toContain('date: 2026-11-28T09:00:00Z');
    expect(entry('foxtrot')).toContain(`${say('Foxtrot', 1)}\n\n${say('Foxtrot', 2)}`);
    expect(entry('echo')).toContain('title: "Echo & Co"');
  });

  it('fields are written by the recipes the samples teach: fixed text and the record’s facts', () => {
    expect(route).toContain('title={post.data.title2}');
    expect(entry('alpha')).toContain('title2: "Permalink to Alpha"');
    expect(entry('echo')).toContain('title2: "Permalink to Echo & Co"');
    expect(entry('echo')).toContain('link2: "https://ex.com/2026/echo/?share=x"');
    expect(entry('echo')).toContain('description: "Echo & Co in short"');
    // a list of terms: the record's own, in the order the samples show them
    expect(entry('alpha')).toContain('itemsTitle: ["News","Travel"]');
    expect(entry('echo')).toContain('itemsTitle: ["Travel","News"]');
    expect(entry('echo')).toContain('itemsLink: ["https://ex.com/category/travel/","https://ex.com/category/news/"]');
  });

  it('every entry says its WordPress categories and tags by name, captured or not: what a list of posts is grouped by', () => {
    expect(entry('alpha')).toContain('categories: ["News","Travel"]');
    expect(entry('echo')).toContain('categories: ["Travel","News"]');
    expect(entry('echo')).not.toMatch(/^tags:/m); // no post of the site has a tag: no such field
  });

  it('a poured body takes the look its kind of element has in the samples; its links lead into the copy', () => {
    expect(entry('echo')).toContain('<figure class="my-[32px]"><img src="https://ex.com/files/e.jpg" alt="E" /></figure>');
    expect(entry('echo')).toContain('See [Alpha](/2026/alpha/).');
    expect(built.files['src/styles/wp-prose-posts.css']).toContain(':where(p):not([class]) { @apply mb-[24px]; }');
  });

  it('comments are data under every post, shown by one component where the samples show them', () => {
    expect(route).toContain("import Comments from '../components/Posts/Comments.astro';");
    expect(route).toContain('<Comments of={post.id} />');
    expect(route).not.toContain('comment-11');
    const data = JSON.parse(built.files['src/data/posts-comments.json']) as Record<string, Array<{ id: number; author: string }>>;
    expect(Object.keys(data).sort()).toEqual(['2026/alpha', '2026/charlie', '2026/delta', '2026/echo']);
    expect(data['2026/echo'].map((c) => c.author)).toEqual(['Gus']);
    expect(built.files['src/components/Posts/Comments.astro']).toContain('{c.author}');
    // the heading over them: written from how many there are, shown where there are any
    expect(entry('echo')).toContain('text: "Comments (1)"\nshow: true');
    expect(entry('foxtrot')).toContain('show: false');
  });

  it('a list of posts on a page is the collection’s Blog list, whichever posts were captured', () => {
    const slots = built.pages.get(5)!.slots;
    expect(slots).toEqual([{ collection: 'posts', sort: 'date-desc', limit: 3, filter: null, card: 'PostsCard' }]);
    const source = bindSlots(`---\nimport SiteLayout from '../layouts/SiteLayout.astro';\n---\n<SiteLayout>\n  <BlogSlot sectionClass="contents" paginationClass="contents" postsClass={"grid"} />\n</SiteLayout>\n`,
      slots, 'src/pages/index.astro', (f) => built.files[f] ?? null);
    expect(parseBlogBindings(source)[0]).toMatchObject({ collection: 'posts', sort: 'date-desc', limit: 3 });
  });

  it('says what it did', () => {
    expect(built.notes).toContainEqual({ what: 'poured', why: 'posts 7 5 7' });
    expect(built.notes).toContainEqual({ what: 'pictures', why: '1' });
    expect(built.unpoured).toEqual([]);
  });
});

describe('when a type’s samples can’t be told from its data (growth ledger, S15)', () => {
  it('it is named, and built again without its records its captured pages come in as before', () => {
    const other = records.map((r) => ({ ...r, content: '<p>Something the captured pages do not say anywhere, at enough length to be sure about it.</p>' }));
    expect(buildCollections([...captured, home], undefined, { ...poured, records: new Map([['post', other]]) }).unpoured).toEqual(['post']);
    const built = buildCollections([...captured, home], undefined, { ...poured, records: new Map() }); // what emit.ts does next
    expect(Object.keys(built.files).filter((f) => f.startsWith('src/content/posts/')).sort()).toEqual(['alpha', 'bravo', 'charlie', 'delta', 'golf'].map((s) => `src/content/posts/2026/${s}.mdx`));
    expect(built.unpoured).toEqual([]);
  });
});
