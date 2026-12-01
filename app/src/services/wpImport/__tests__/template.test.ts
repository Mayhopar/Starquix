import { describe, it, expect } from 'vitest';
import { fits, inferTemplate, instantiate, type TChild } from '../template';
import type { OutNode } from '../decode';

const el = (tag: string, children: Array<OutNode | string> = [], attrs: Record<string, string> = {}, classes: string[] = []): OutNode =>
  ({ tag, attrs, classes, children });
const para = (t: string) => el('p', [t]);
const post = (title: string, date: string, body: string[], related: Array<[string, string]>, toc = true) => [
  el('article', [
    el('h1', [title]),
    el('time', [date]),
    el('div', body.map(para), {}, ['body']),
    el('section', [el('p', ['Related posts']), el('div', related.map(([href, t]) => el('a', [el('span', [t])], { href })))]),
  ]),
  ...(toc ? [el('aside', [el('p', ['Contents'])])] : []),
];
const find = (ts: TChild[], k: TChild['k']): TChild | undefined => {
  for (const t of ts) {
    if (t.k === k) return t;
    const inner = t.k === 'el' ? find(t.children, k) : t.k === 'opt' ? find([t.child], k) : undefined;
    if (inner) return inner;
  }
  return undefined;
};

describe('inferTemplate', () => {
  const pages = [
    post('First', 'September 23, 2026', ['a', 'b', 'c'], [['/posts/x/', 'X'], ['/posts/y/', 'Y']]),
    post('Second', 'August 7, 2025', ['d'], [['/posts/z/', 'Z'], ['/posts/x/', 'X']], false),
    post('Third', 'May 10, 2025', ['e', 'f'], [['/posts/x/', 'X'], ['/posts/z/', 'Z']]),
  ].map((content, i) => ({ route: `/posts/p${i}/`, content }));
  const t = inferTemplate(pages)!;

  it('what is the same is template; differing text becomes named fields', () => {
    expect(t.fields.map((f) => [f.name, f.kind])).toEqual(expect.arrayContaining([['title', 'text'], ['date', 'date']]));
    expect(t.entries.map((e) => e.values.title)).toEqual(['First', 'Second', 'Third']);
    expect(t.entries.map((e) => e.values.date)).toEqual(['2026-09-23', '2025-08-07', '2025-05-10']);
  });

  it('the varying region with the most text is the body', () => {
    expect(find(t.root, 'body')).toBeDefined();
    expect(t.entries.map((e) => e.body.length)).toEqual([3, 1, 2]);
  });

  it('a list of alike items is one item template with list fields named after its heading', () => {
    const items = find(t.root, 'items');
    expect(items).toMatchObject({ k: 'items', field: 'relatedPosts' });
    expect(t.entries[0].values.relatedPostsLink).toEqual(['/posts/x/', '/posts/y/']);
    expect(t.entries[1].values.relatedPostsTitle).toEqual(['Z', 'X']);
  });

  it('alike siblings are items even when every page has the same count', () => {
    expect(t.fields.filter((f) => f.name.startsWith('relatedPosts')).map((f) => f.kind)).toEqual(['list', 'list']);
  });

  it('an item that looks different on its own page switches on the page address; other class differences are a field', () => {
    const chips = (here: string) => [el('nav', ['/t/a/', '/t/b/', '/t/c/', '/t/d/', '/t/e/'].map((href, i, all) =>
      el('a', [href], { href }, href === here ? ['on'] : i === all.length - 1 ? ['last'] : ['chip'])))];
    const tt = inferTemplate(['/t/a/', '/t/b/', '/t/x/'].map((route) => ({ route, content: chips(route) })))!;
    const item = (find(tt.root, 'items') as { item: TChild }).item as Extract<TChild, { k: 'el' }>;
    expect(item.attrFields.class).toBeDefined(); // 'last' on the last chip is not about the page address
    const two = (here: string) => [el('nav', ['/t/a/', '/t/b/'].map((href) => el('a', [href], { href }, href === here ? ['on'] : ['chip'])))];
    const t2 = inferTemplate(['/t/a/', '/t/b/', '/t/x/'].map((route) => ({ route, content: two(route) })))!;
    expect(((find(t2.root, 'items') as { item: TChild }).item as Extract<TChild, { k: 'el' }>).active).toEqual({ on: 'on', normal: 'chip' });
  });

  it('a look only the last (or first) item has is a position rule, not data', () => {
    const cards = (n: number) => [el('div', Array.from({ length: n }, (_, i) => el('a', [`T${n}${i}`], { href: `/p/${n}${i}/` }, i === n - 1 ? ['card'] : ['card', 'border-b'])))];
    const tt = inferTemplate([3, 2, 4].map((n) => ({ route: `/x${n}/`, content: cards(n) })))!;
    const item = (find(tt.root, 'items') as { item: TChild }).item as Extract<TChild, { k: 'el' }>;
    expect(item.edge).toEqual({ at: 'last', on: 'card', normal: 'card border-b' });
    expect(tt.fields.some((f) => f.name.endsWith('Class'))).toBe(false);
  });

  it('text values are trimmed (spaces kept in the template); item dates are dates; the first item text is its title', () => {
    const list = (dates: string[]) => [el('h2', ['Related']), el('ul', dates.map((d, i) => el('li', [el('span', [`Post ${d}${i}`]), el('time', [` ${d} `])])))];
    const tt = inferTemplate([['Mar 11, 2026', 'Mar 13, 2026'], ['Jan 02, 2025', 'Feb 03, 2025'], ['May 05, 2024', 'Jun 06, 2024']]
      .map((d, i) => ({ route: `/r${i}/`, content: list(d) })))!;
    expect(tt.entries[0].values.relatedDate).toEqual(['2026-03-11', '2026-03-13']);
    expect(tt.fields.find((f) => f.name === 'relatedDate')).toMatchObject({ kind: 'list', of: 'date' });
    expect(tt.fields.map((f) => f.name)).toContain('relatedTitle');
    const time = JSON.stringify(tt.root);
    expect(time).toContain('"pre":" "');
  });

  it('every page rebuilds from the template and its entry exactly', () => {
    const canon = (n: Array<OutNode | string>) => JSON.stringify(n);
    pages.forEach((p, k) => expect(canon(instantiate(t, k, p.route))).toBe(canon(p.content)));
  });

  it('field names are identifiers', () => {
    expect(t.fields.every((f) => /^[a-z][A-Za-z0-9]*$/.test(f.name))).toBe(true);
  });

  it('a part only some pages have is optional', () => {
    const opt = find(t.root, 'opt');
    expect(opt).toMatchObject({ k: 'opt' });
    expect(t.entries.map((e) => e.values[(opt as { field: string }).field])).toEqual([true, false, true]);
  });

  it('items separated by whitespace (inline-block chips) keep it between them', () => {
    const chips = (n: number) => [el('ul', Array.from({ length: n }, (_, i) => [el('li', [`c${n}${i}`], {}, ['inline-block']), ' ']).flat().slice(0, -1))];
    const tt = inferTemplate([3, 2, 4].map((n) => ({ route: `/c${n}/`, content: chips(n) })))!;
    expect(find(tt.root, 'items')).toMatchObject({ sep: ' ' });
    [3, 2, 4].forEach((n, k) => expect(fits(tt, k, `/c${n}/`, chips(n))).toBe(true));
  });

  it('siblings in the same tag order align by place, a look that differs on every page is a class field (a script-set offset)', () => {
    const page = (n: number, title: string) => [el('main', [el('span', [], {}, [`bottom-[${n}px]`]), el('h1', [title]), el('p', [`text ${n}`])])];
    const tt = inferTemplate([[3849, 'One'], [2932, 'Two'], [1382, 'Three']].map(([n, title], i) => ({ route: `/p${i}/`, content: page(n as number, title as string) })))!;
    expect(tt.fields.map((f) => f.name)).toEqual(expect.arrayContaining(['title']));
    expect(tt.entries.map((e) => e.values.title)).toEqual(['One', 'Two', 'Three']);
    [[3849, 'One'], [2932, 'Two'], [1382, 'Three']].forEach(([n, title], k) => expect(fits(tt, k, `/p${k}/`, page(n as number, title as string))).toBe(true));
  });

  it('look-alike siblings built differently, in the same order on every page (entry meta: date, categories), align by place', () => {
    const meta = (date: string, cats: string[]) => [el('footer', [el('span', [el('a', [el('time', [date])], { href: '/x/' })], {}, ['m']),
      el('span', cats.map((c) => el('a', [c], { href: `/c/${c}/` })), {}, ['m'])])];
    const pages = [['June 16, 2002', ['news']], ['June 17, 2002', ['news', 'misc']], ['June 21, 2002', ['misc']]] as const;
    const tt = inferTemplate(pages.map(([d, c], i) => ({ route: `/p${i}/`, content: meta(d, [...c]) })))!;
    expect(tt.entries.map((e) => e.values.date)).toEqual(['2002-06-16', '2002-06-17', '2002-06-21']);
    pages.forEach(([d, c], k) => expect(fits(tt, k, `/p${k}/`, meta(d, [...c]))).toBe(true));
    // A part some pages lack (tags) keeps the layout: the date stays a field.
    const tags = (d: string, t: string[]) => [el('footer', [...(meta(d, ['x'])[0] as OutNode).children,
      ...(t.length ? [el('span', t.map((x) => el('b', [x])), {}, ['m'])] : [])])];
    const tt2 = inferTemplate([['June 1, 2002', ['a']], ['June 2, 2002', ['b', 'c']], ['June 3, 2002', []], ['June 4, 2002', ['d']]]
      .map(([d, t], i) => ({ route: `/q${i}/`, content: tags(d as string, t as string[]) })))!;
    expect(tt2.entries.map((e) => e.values.date)).toEqual(['2002-06-01', '2002-06-02', '2002-06-03', '2002-06-04']);
  });

  it('inside list items, look-alike parts stay per-item HTML (comment cards don’t become a field per place)', () => {
    const card = (i: number) => el('li', [el('div', [el('span', [el('a', [`a${i}`], { href: `/u/${i}/` })], {}, ['m']),
      el('span', i % 2 ? [el('b', [`x${i}`])] : [`t${i}`, el('i', ['!'])], {}, ['m'])])], {}, ['c']);
    const page = (n: number, o: number) => [el('ul', Array.from({ length: n }, (_, i) => card(i + o)))];
    const tt = inferTemplate([[3, 0], [2, 5], [4, 9]].map(([n, o], i) => ({ route: `/k${i}/`, content: page(n, o) })))!;
    const spans = (t: TChild): number => (t.k === 'el' ? (t.node.tag === 'span' ? 1 : 0) + t.children.reduce((n, c) => n + spans(c), 0) : t.k === 'opt' ? spans(t.child) : 0);
    expect(spans((find(tt.root, 'items') as { item: TChild }).item)).toBe(0); // the parts are the card's own HTML
    [[3, 0], [2, 5], [4, 9]].forEach(([n, o], k) => expect(fits(tt, k, `/k${k}/`, page(n, o))).toBe(true));
  });

  it('a list of unlike items of varying length (comments) stays a list: no page drops out for having many', () => {
    const comment = (i: number) => el('li', i % 2 ? [el('p', [`c${i}`])] : [el('p', [`c${i}`]), el('ul', [el('li', [`r${i}`])])], {}, ['c']);
    const page = (n: number) => [el('ol', Array.from({ length: n }, (_, i) => comment(i)))];
    const tt = inferTemplate([7, 3, 1].map((n, i) => ({ route: `/r${i}/`, content: page(n) })))!;
    expect(tt.outliers).toEqual([]);
    expect(find(tt.root, 'items')).toBeDefined();
  });

  it('items with the same text between them (", ") are a list with that separator', () => {
    const cats = (cs: string[]) => [el('span', cs.flatMap((c, i) => [...(i ? [', '] : []), el('a', [c], { href: `/c/${c}/` })]))];
    const tt = inferTemplate([['a', 'b'], ['c'], ['d', 'e', 'f']].map((cs, i) => ({ route: `/s${i}/`, content: cats(cs) })))!;
    expect(find(tt.root, 'items')).toMatchObject({ sep: ', ' });
    [['a', 'b'], ['c'], ['d', 'e', 'f']].forEach((cs, k) => expect(fits(tt, k, `/s${k}/`, cats(cs))).toBe(true));
  });

  it('a date in the page’s language is a date: the day is what the page says of itself, the format the one that reproduces every text', () => {
    const de = [['Erster', '3. Oktober 2026', ['2026-10-04T00:30:00Z', '2026-10-03T23:30:00-01:00']], ['Zweiter', '15. Mai 2026', ['2026-05-15T08:00:00+02:00']],
      ['Dritter', '24. Dezember 2026', ['2026-12-24T10:00:00+01:00']]] as const;
    const pages = de.map(([title, date, published], i) => ({ route: `/posts/p${i}/`, head: { lang: 'de-DE', published: [...published] },
      content: post(title, date, ['a'], [['/posts/x/', 'X'], ['/posts/y/', 'Y']]) }));
    const t = inferTemplate(pages)!;
    expect(t.fields.find((f) => f.name === 'date')?.kind).toBe('date');
    expect(t.entries.map((e) => e.values.date)).toEqual(['2026-10-03', '2026-05-15', '2026-12-24']); // the day shown, not the UTC one
    pages.forEach((p, k) => expect(fits(t, k, p.route, p.content)).toBe(true));
  });

  it('a text no format reproduces stays text (never a date that renders differently); so does one the page says nothing about', () => {
    const page = (title: string, date: string, published: string[], i: number) => ({ route: `/posts/p${i}/`, head: { lang: 'it', published },
      content: post(title, date, ['a'], [['/posts/x/', 'X'], ['/posts/y/', 'Y']]) });
    const capital = inferTemplate([page('Uno', '3 Ottobre 2026', ['2026-10-03'], 0), page('Due', '15 Maggio 2026', ['2026-05-15'], 1), page('Tre', '24 Dicembre 2026', ['2026-12-24'], 2)])!;
    expect(capital.fields.some((f) => f.kind === 'date')).toBe(false);
    const silent = inferTemplate([page('Uno', '3 ottobre 2026', [], 0), page('Due', '15 maggio 2026', [], 1), page('Tre', '24 dicembre 2026', [], 2)])!;
    expect(silent.fields.some((f) => f.kind === 'date')).toBe(false);
  });

  it('pages that share nothing have no template', () => {
    expect(inferTemplate([[el('div', ['a'])], [el('table', ['b'])], [el('form', ['c'])]].map((content, i) => ({ route: `/${i}/`, content })))).toBeNull();
  });
});
