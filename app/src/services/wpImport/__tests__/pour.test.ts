import { describe, it, expect } from 'vitest';
import { dateFacts, findBody, fromHtml, learnLooks, recordFacts } from '../pour';
import { BODY } from '../template';
import type { OutNode } from '../decode';
import type { WpRecord } from '../siteContent';

const el = (tag: string, children: Array<OutNode | string> = [], attrs: Record<string, string> = {}, classes: string[] = []): OutNode => ({ tag, attrs, classes, children });
const LONG = 'It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness';
const MORE = 'We had everything before us, we had nothing before us, we were all going direct to Heaven';
const marker = el(BODY);

describe('where the body is in a captured page (growth ledger, S13)', () => {
  it('the run of siblings that says what the record’s content says — whatever else is around it', () => {
    const blocks = [el('p', [`${LONG}.`], {}, ['mb-[24px]']), el('p', ['“', el('em', [MORE]), '”'], {}, ['mb-[24px]'])];
    const page = [el('article', [el('h1', ['A title']), el('div', [el('span', []), ...blocks, el('div', [el('h3', ['Share this:'])])], {}, ['entry']), el('footer', ['Posted in News'])])];
    const found = findBody(page, `<p>${LONG}.</p>\n<p>&#8220;<em>${MORE}</em>&#8221;</p>\n`)!;
    expect(found.body).toEqual(blocks);
    expect(found.content).toEqual([el('article', [el('h1', ['A title']), el('div', [el('span', []), marker, el('div', [el('h3', ['Share this:'])])], {}, ['entry']), el('footer', ['Posted in News'])])]);
  });

  it('content of one element: that element, never its inside', () => {
    const p = el('p', [`${LONG} `, el('a', ['here'], { href: '/x/' }), '.'], {}, ['mb-[24px]']);
    const page = [el('article', [el('div', [p], {}, ['entry'])])];
    const found = findBody(page, `<p>${LONG} <a href="https://ex.com/x/">here</a>.</p>`)!;
    expect(found.body).toEqual([p]);
    expect(found.content).toEqual([el('article', [el('div', [marker], {}, ['entry'])])]);
  });

  it('pictures at the content’s edges go with the run, as many as the content has', () => {
    const figure = el('figure', [el('img', [], { src: '/a.jpg' })]);
    const p = el('p', [LONG]);
    const page = [el('div', [el('img', [], { src: '/hero.jpg' }), figure, p, el('img', [], { src: '/ad.jpg' })])];
    const found = findBody(page, `<figure class="wp-block-image"><img src="a.jpg"/></figure><p>${LONG}</p>`)!;
    expect(found.body).toEqual([figure, p]);
    expect(found.content).toEqual([el('div', [el('img', [], { src: '/hero.jpg' }), marker, el('img', [], { src: '/ad.jpg' })])]);
  });

  it('not found (a script rewrote it; too few words to tell): no body', () => {
    expect(findBody([el('article', [el('p', ['Something else entirely, said at some length to be sure of it.'])])], `<p>${LONG}</p>`)).toBeNull();
    expect(findBody([el('article', [el('p', ['Hi'])])], '<p>Hi</p>')).toBeNull();
  });
});

describe('a record’s content as elements (growth ledger, S16–S18)', () => {
  const links = new Map([['https://ex.com/about/', '/about/']]);
  const at = { page: 'https://ex.com/2026/a/', links, look: (kind: string, tag: string) => (kind === 'figure.size-large.wp-block-image' ? ['mb-[32px]'] : tag === 'p' ? ['mb-[24px]'] : []) };

  it('each element takes the look learned for its kind, else its tag’s; scripts go, links lead into the copy', () => {
    const html = `<p>Hello <a href="https://ex.com/about/#me" onclick="x()">me</a> &amp; <a href="/2026/b/">b</a></p>\n\n<figure class="wp-block-image size-large"><img src="https://ex.com/files/a.jpg" alt="A" width="600" height="400" class="wp-image-12" /></figure>\n<script>alert(1)</script><style>p{}</style>`;
    expect(fromHtml(html, at)).toEqual([
      el('p', ['Hello ', el('a', ['me'], { href: '/about/#me' }), ' & ', el('a', ['b'], { href: 'https://ex.com/2026/b/' })], {}, ['mb-[24px]']),
      el('figure', [el('img', [], { src: 'https://ex.com/files/a.jpg', alt: 'A', width: '600', height: '400' })], {}, ['mb-[32px]']),
    ]);
  });

  it('whitespace between blocks isn’t content; inside a line it is one space; a tag HTML doesn’t know is a div', () => {
    expect(fromHtml('<ul>\n<li>a\n  b</li>\n<li><em>c</em> <strong>d</strong></li>\n</ul><center>x</center>', { ...at, look: () => [] })).toEqual([
      el('ul', [el('li', ['a b']), el('li', [el('em', ['c']), ' ', el('strong', ['d'])])]), el('div', ['x'])]);
  });

  it('a picture a lazy-loader holds back shows its real address', () => {
    expect(fromHtml('<img src="data:image/gif;base64,R0lGOD" data-src="https://ex.com/a.jpg">', { ...at, look: () => [] })).toEqual([el('img', [], { src: 'https://ex.com/a.jpg' })]);
  });
});

describe('the look of content, learned from a sample and its captured body (growth ledger, S16)', () => {
  it('by walking both side by side: the kind of element in the data → what it looks like in the page', () => {
    const html = `<p>One</p><figure class="wp-block-image size-large"><img src="a.jpg" class="wp-image-7"/><figcaption>Cap</figcaption></figure><p class="has-text-align-center">Two</p><p>Three</p>`;
    const body = [el('p', ['One'], {}, ['mb-[24px]']), el('figure', [el('img', [], { src: '/a.jpg' }, ['rounded-[4px]']), el('figcaption', ['Cap'], {}, ['text-[14px]'])], {}, ['mb-[32px]']),
      el('p', ['Two'], {}, ['mb-[24px]', 'text-center']), el('p', ['Three'], {}, ['mb-[24px]'])];
    const looks = learnLooks([{ html, body }]);
    expect(looks.get('p')).toEqual(['mb-[24px]']);
    expect(looks.get('p.has-text-align-center')).toEqual(['mb-[24px]', 'text-center']);
    expect(looks.get('figure.size-large.wp-block-image')).toEqual(['mb-[32px]']);
    expect(looks.get('img')).toEqual(['rounded-[4px]']);
    expect(looks.get('figcaption')).toEqual(['text-[14px]']);
  });
});

describe('a record’s facts (growth ledger, S20)', () => {
  const record: WpRecord = { id: 14, type: 'post', link: 'https://ex.com/2002/06/more-airport/', slug: 'more-airport', date: '2002-06-09T20:05:07', modified: '2002-06-10T00:00:00',
    title: 'More “Airport” & Silliness', content: '', excerpt: '<p>Short &amp; sweet [&hellip;]</p>\n', format: 'aside', author: { name: 'Matt', link: 'https://ex.com/author/matt/' },
    featured: { url: 'https://ex.com/files/a.jpg', alt: 'A' }, terms: { category: [{ id: 3, taxonomy: 'category', name: 'Travel', slug: 'travel', link: 'https://ex.com/category/travel/' }], post_tag: [] } };

  it('what it says of itself, also as an address and as HTML write them', () => {
    const f = recordFacts(record, { path: '/2002/06/more-airport/', lang: 'en-US', comments: 1, next: { title: 'Newer', link: 'https://ex.com/2002/07/newer/', path: '/2002/07/newer/' } });
    expect(f).toMatchObject({ id: '14', title: 'More “Airport” & Silliness', link: 'https://ex.com/2002/06/more-airport/', path: '/2002/06/more-airport/', slug: 'more-airport',
      day: '2002-06-09', format: 'aside', author: 'Matt', excerpt: 'Short & sweet […]', featured: 'https://ex.com/files/a.jpg', comments: '1',
      'category.name': 'Travel', 'category.link': 'https://ex.com/category/travel/', 'has:category': '1', 'has:post_tag': '', 'has:comments': '1', 'count:comments': 'one', 'has:featured': '1', 'has:prev': '', 'has:next': '1', 'next.title': 'Newer', 'next.path': '/2002/07/newer/',
      'title|uri': 'More%20%E2%80%9CAirport%E2%80%9D%20%26%20Silliness', 'title|html': 'More “Airport” &amp; Silliness', 'link|uri': 'https%3A%2F%2Fex.com%2F2002%2F06%2Fmore-airport%2F',
      'link|bare': 'ex.com/2002/06/more-airport/', 'featured|bare': 'ex.com/files/a.jpg' });
  });

  it('the parts of a date, as WordPress names them', () => {
    expect(dateFacts('2002-06-09T20:05:07', 'en-US')).toEqual({ 'on.j': '9', 'on.n': '6', 'on.Y': '2002', 'on.g': '8', 'on.G': '20', 'on.i': '05', 'on.a': 'pm', 'on.A': 'PM', 'on.F': 'June', 'on.M': 'Jun',
      'on.l': 'Sunday', 'on.D': 'Sun', 'on.S': 'th', 'on.d': '09', 'on.m': '06', 'on.y': '02', 'on.h': '08', 'on.H': '20', 'on.s': '07' });
    expect(dateFacts('2026-03-01T00:00:00', 'de')).toMatchObject({ 'on.F': 'März', 'on.l': 'Sonntag', 'on.g': '12', 'on.a': 'am', 'on.S': 'st' });
  });
});
