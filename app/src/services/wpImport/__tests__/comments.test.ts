import { describe, it, expect } from 'vitest';
import { COMMENTS, buildComments, findComments } from '../comments';
import type { OutNode } from '../decode';
import type { WpComment } from '../siteContent';

const el = (tag: string, children: Array<OutNode | string> = [], attrs: Record<string, string> = {}, classes: string[] = []): OutNode => ({ tag, attrs, classes, children });
const SAID = ['I am going to do that for all the years going forward, as an homage.', 'That is a remarkably good idea and I wish I had thought of it first.',
  'Could you say a little more about how the archive pages are put together?', 'Sure: every year gets a page of its own, and the months hang off it.',
  'Thank you, that answers what I wanted to know and then some more.'];
const comment = (id: number, parent: number, author: string, url: string, date: string, k: number): WpComment =>
  ({ id, post: 1, parent, author, url, avatar: `https://g.com/avatar/h${id}?s=96&d=retro`, date, html: `<p>${SAID[k]}</p>\n` });
const WHEN: Record<string, string> = { '2026-11-25T18:01:09': 'November 25, 2026 at 6:01 pm', '2026-11-26T07:20:58': 'November 26, 2026 at 7:20 am', '2026-11-26T10:23:56': 'November 26, 2026 at 10:23 am',
  '2026-10-02T09:05:00': 'October 2, 2026 at 9:05 am', '2026-10-03T21:45:00': 'October 3, 2026 at 9:45 pm' };
/** A comment as WordPress themes write it: the author linked when they gave an address, replies in a list of their own. */
const item = (c: WpComment, path: string, replies: OutNode[] = [], depth = 1): OutNode => el('li', [
  el('article', [
    el('footer', [
      el('img', [], { src: `https://g.com/avatar/h${c.id}?s=60&d=retro`, alt: '' }, ['rounded-full']),
      el('b', [c.url ? el('a', [c.author], { href: c.url, rel: 'ugc' }, ['underline']) : c.author]),
      el('span', ['says:']),
      el('a', [el('time', [WHEN[c.date]])], { href: `${path}#comment-${c.id}` }),
    ], {}, ['mb-[8px]']),
    el('div', [el('p', [new DOMParser().parseFromString(c.html, 'text/html').body.textContent!.trim()], {}, ['mb-[12px]'])]),
  ], { id: `div-comment-${c.id}` }),
  ...(replies.length ? [el('ol', replies, {}, ['pl-[40px]'])] : []),
], { id: `comment-${c.id}` }, depth === 1 ? ['mb-[20px]'] : ['mb-[10px]']);

const a = [comment(11, 0, 'Norman & Co', '', '2026-11-25T18:01:09', 0), comment(12, 11, 'Matt', 'http://ma.tt/?a=1&b=2', '2026-11-26T07:20:58', 1), comment(13, 12, 'Norman & Co', '', '2026-11-26T10:23:56', 2)];
const b = [comment(21, 0, 'Ann', 'https://ann.example/', '2026-10-02T09:05:00', 3), comment(22, 0, 'Bo', '', '2026-10-03T21:45:00', 4)];
const pageA = [el('article', [el('h1', ['A'])]), el('div', [el('h2', ['3 thoughts']),
  el('ol', [item(a[0], '/2026/a/', [item(a[1], '/2026/a/', [item(a[2], '/2026/a/', [], 3)], 2)])], {}, ['list-none']), el('form', [], { id: 'commentform' })], { id: 'comments' })];
const pageB = [el('article', [el('h1', ['B'])]), el('div', [el('h2', ['2 thoughts']), el('ol', [item(b[0], '/2026/b/'), item(b[1], '/2026/b/')], {}, ['list-none']), el('form', [], { id: 'commentform' })], { id: 'comments' })];

describe('the comments in a captured page (growth ledger, S30, S32)', () => {
  it('are the elements that carry a comment’s id; the element that held them is their list', () => {
    const found = findComments(pageA, new Set([11, 12, 13]))!;
    expect(found.content).toEqual([el('article', [el('h1', ['A'])]), el('div', [el('h2', ['3 thoughts']), COMMENTS, el('form', [], { id: 'commentform' })], { id: 'comments' })]);
    expect(found.box).toEqual(el('ol', [], {}, ['list-none']));
    expect(found.items.map((i) => [i.id, i.under, i.depth])).toEqual([[11, 0, 1], [12, 11, 2], [13, 12, 3]]);
    expect(found.items[0].own).toEqual(item(a[0], '/2026/a/'));          // without its replies…
    expect(found.items[0].replies).toEqual(el('ol', [], {}, ['pl-[40px]'])); // …and the element that held them
    expect(found.items[2].replies).toBeUndefined();
  });

  it('a page that shows none has none; an id of another post’s comment is no item', () => {
    expect(findComments(pageA, new Set([99]))).toBeNull();
    expect(findComments([el('p', ['x'])], new Set([11]))).toBeNull();
  });
});

describe('one component renders every post’s comments from data (growth ledger, S29–S35)', () => {
  const other = [comment(31, 0, 'Otto', '', '2002-06-03T20:05:07', 0), comment(32, 31, 'Ann', 'https://ann.example/', '2002-06-04T08:15:00', 1), comment(33, 77, 'Bo', '', '2002-06-05T08:15:00', 2)];
  const built = buildComments({ name: 'posts', Name: 'Posts', lang: 'en-US', links: new Map(),
    samples: [{ found: findComments(pageA, new Set([11, 12, 13]))!, comments: a, path: '/2026/a/', link: 'https://ex.com/2026/a/' },
      { found: findComments(pageB, new Set([21, 22]))!, comments: b, path: '/2026/b/', link: 'https://ex.com/2026/b/' }],
    entries: [{ id: '2026/a', link: 'https://ex.com/2026/a/', comments: a }, { id: '2026/b', link: 'https://ex.com/2026/b/', comments: b },
      { id: '2002/06/old', link: 'https://ex.com/2002/06/old/', comments: other }, { id: '2002/06/quiet', link: 'https://ex.com/2002/06/quiet/', comments: [] }] });
  const component = built.files['src/components/Posts/Comments.astro'];
  const data = JSON.parse(built.files['src/data/posts-comments.json']) as Record<string, Array<Record<string, unknown>>>;

  it('the data: every post’s comments, each with what its item shows — the date as the site writes it', () => {
    expect(Object.keys(data)).toEqual(['2026/a', '2026/b', '2002/06/old']);
    expect(data['2002/06/old']).toEqual([
      { id: 31, parent: 0, author: 'Otto', url: '', avatar: 'https://g.com/avatar/h31?s=96&d=retro', date: '2002-06-03T20:05:07', when: 'June 3, 2002 at 8:05 pm', html: `<p>${SAID[0]}</p>` },
      { id: 32, parent: 31, author: 'Ann', url: 'https://ann.example/', avatar: 'https://g.com/avatar/h32?s=96&d=retro', date: '2002-06-04T08:15:00', when: 'June 4, 2002 at 8:15 am', html: `<p>${SAID[1]}</p>` },
      { id: 33, parent: 0, author: 'Bo', url: '', avatar: 'https://g.com/avatar/h33?s=96&d=retro', date: '2002-06-05T08:15:00', when: 'June 5, 2002 at 8:15 am', html: `<p>${SAID[2]}</p>` }, // its parent isn't there: it stands at the top
    ]);
  });

  it('the component: the samples’ item, its fields written from the comment; replies by calling itself', () => {
    expect(component).toContain("import all from '../../data/posts-comments.json';");
    expect(component).toContain('{c.when}');
    expect(component).toContain('id={`comment-${c.id}`}');
    expect(component).toContain('id={`div-comment-${c.id}`}');
    expect(component).toContain('src={`https://g.com/avatar/${avatarId(c)}?s=60&d=retro`}');
    expect(component).toContain('href={`${Astro.url.pathname}#comment-${c.id}`}');
    // the author, linked where they gave an address: a part that shows by what the comment says
    expect(component).toMatch(/\{\(c\.url \? "1" : ""\) && \(\s+<a rel="ugc" class="underline" href=\{\(c\.url \? c\.url : undefined\)\}>\{\(c\.url \? c\.author : undefined\)\}<\/a>\s+\)\}/);
    expect(component).toContain('{(c.url ? "" : "1") && (<>{(c.url ? undefined : c.author)}</>)}');
    expect(component).toContain('<Fragment set:html={c.html} />');
    expect(component).toContain('<Astro.self of={of} parent={c.id} depth={depth + 1} />');
    // the list at the top and the list of replies keep their own looks; a reply's item its own
    expect(component).toContain('"list-none"');
    expect(component).toContain('"pl-[40px]"');
    expect(component).toContain('class={(depth === 1 ? "mb-[20px]" : "mb-[10px]")}');
    expect(built.files['src/styles/wp-prose-posts-comments.css']).toContain(':where(p):not([class]) { @apply mb-[12px]; }');
    expect(built.shown).toBe(true);
  });

  it('too few comments to learn their look from: a plain list in the page’s own type', () => {
    const few = buildComments({ name: 'posts', Name: 'Posts', lang: 'en-US', links: new Map(),
      samples: [{ found: findComments(pageB, new Set([21, 22]))!, comments: b, path: '/2026/b/', link: 'https://ex.com/2026/b/' }],
      entries: [{ id: '2026/b', link: 'https://ex.com/2026/b/', comments: b }] });
    const plain = few.files['src/components/Posts/Comments.astro'];
    expect(plain).toContain('{c.author}');
    expect(plain).toContain('<Fragment set:html={c.html} />');
    expect(plain).toContain('<Astro.self');
    expect(JSON.parse(few.files['src/data/posts-comments.json'])['2026/b'][0].when).toBe('October 2, 2026 at 9:05 AM');
  });
});
