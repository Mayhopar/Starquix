import { describe, it, expect } from 'vitest';
import { groupPosts, listedPost, type ListedPost } from '../groupPosts';

const post = (id: string, date: string | null, tags: string[] = [], categories: string[] = []): ListedPost => ({ id, title: id.split('/').pop()!.toUpperCase(), date, tags, categories });
const posts = [
  post('2026/11/a', '2026-11-22T19:24:00Z', ['Essays'], ['WordPress', 'Automattic']),
  post('2026/11/b', '2026-11-01T08:00:00Z', [], ['Automattic']),
  post('2026/03/c', '2026-03-24', ['essays'], []),
  post('2002/06/d', '2002-06-29T23:59:59-07:00', ['Travel'], ['Asides']),
  post('about/e', null),
];
/** A group as its label, count, and what is in it — the same again one level down, or the posts' ids. */
const shape = (groups: ReturnType<typeof groupPosts>): unknown => groups.map((g) => [g.label, g.count, g.groups ? shape(g.groups) : g.posts!.map((p) => p.id)]);

describe('a collection’s posts, grouped for the Pages list (growth ledger, T)', () => {
  it('by date: years, then months, then posts — the newest first; a post without a date in a last group', () => {
    expect(shape(groupPosts(posts, 'date'))).toEqual([
      ['2026', 3, [['November', 2, ['2026/11/a', '2026/11/b']], ['March', 1, ['2026/03/c']]]],
      ['2002', 1, [['June', 1, ['2002/06/d']]]],            // the month as written: never moved by the viewer's time zone
      ['No date', 1, ['about/e']],
    ]);
  });

  it('by tags: each tag A–Z, then years and months; a post with several is under each, one with none in a last group', () => {
    expect(shape(groupPosts(posts, 'tags'))).toEqual([
      ['Essays', 2, [['2026', 2, [['November', 1, ['2026/11/a']], ['March', 1, ['2026/03/c']]]]]], // "essays" and "Essays" are one tag
      ['Travel', 1, [['2002', 1, [['June', 1, ['2002/06/d']]]]]],
      ['No tags', 2, [['2026', 1, [['November', 1, ['2026/11/b']]]], ['No date', 1, ['about/e']]]],
    ]);
  });

  it('by categories, the same way', () => {
    expect(groupPosts(posts, 'categories').map((g) => [g.label, g.count])).toEqual([['Asides', 1], ['Automattic', 2], ['WordPress', 1], ['No categories', 2]]);
  });

  it('every group has a key of its own (what is open is told by it)', () => {
    const keys: string[] = [];
    const walk = (groups: ReturnType<typeof groupPosts>) => groups.forEach((g) => { keys.push(g.key); if (g.groups) walk(g.groups); });
    walk(groupPosts(posts, 'tags'));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('a post as listed, from its front matter: title, date (else pubDate), tags and categories as lists of words', () => {
    expect(listedPost('2026/11/a', { title: 'A post', date: new Date('2026-11-22T19:24:00Z'), tags: ['x', 3, ''], categories: 'News' }))
      .toEqual({ id: '2026/11/a', title: 'A post', date: '2026-11-22T19:24:00.000Z', tags: ['x'], categories: [] });
    expect(listedPost('notes/hello-world', { pubDate: '2025-01-02' })).toEqual({ id: 'notes/hello-world', title: 'hello-world', date: '2025-01-02', tags: [], categories: [] });
    expect(listedPost('x', { publishDate: '2024-05-06' }).date).toBe('2024-05-06'); // any key a post's page reads its date from
    expect(listedPost('x', { date: 'soon' }).date).toBeNull();
  });
});
