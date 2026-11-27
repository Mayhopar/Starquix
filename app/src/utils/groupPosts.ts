/**
 * A collection's posts as the Pages list shows them under their route (growth ledger, T): grouped by date — year, then
 * month — or by a list of terms (tags, categories), each term's posts by date again. A big blog is then a handful of
 * rows, and a group's rows exist only while it is open.
 */
import { DATE_KEYS } from '@/core/post/postHeaderView';

export interface ListedPost { /** The entry's id: its path under the collection, without the extension. */ id: string; title: string;
  /** As written (`2026-11-22T19:24:00Z`), or null: none, or not a date. */ date: string | null; tags: string[]; categories: string[] }
export type PostGrouping = 'date' | 'tags' | 'categories';
/** `key`: its own among all groups (what is open is told by it). One of `groups` and `posts`. */
export interface PostGroup { key: string; label: string; count: number; groups?: PostGroup[]; posts?: ListedPost[] }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const words = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : []);

/** A post as listed, from its front matter: its date is the first of the keys a post's page reads it from, kept as written. */
export function listedPost(id: string, frontmatter: Record<string, unknown>): ListedPost {
  const raw = DATE_KEYS.map((key) => frontmatter[key]).find((v) => v != null);
  const date = raw instanceof Date && !Number.isNaN(raw.getTime()) ? raw.toISOString() : typeof raw === 'string' && /^\d{4}-\d{2}/.test(raw) ? raw : null;
  return { id, title: typeof frontmatter.title === 'string' && frontmatter.title.trim() ? frontmatter.title : id.split('/').pop()!, date,
    tags: words(frontmatter.tags), categories: words(frontmatter.categories) };
}

/** Year → month → posts, the newest first; the month is the date's as written (never the viewer's time zone's). */
function byDate(posts: ListedPost[], under: string): PostGroup[] {
  const title = (a: ListedPost, b: ListedPost) => a.title.localeCompare(b.title);
  // Sorted once, the newest first: years, months and posts then come in that order by themselves.
  const years = new Map<string, Map<string, ListedPost[]>>();
  for (const p of posts.filter((q) => q.date).sort((a, b) => (a.date! < b.date! ? 1 : a.date! > b.date! ? -1 : title(a, b)))) {
    const [year, month] = [p.date!.slice(0, 4), p.date!.slice(5, 7)];
    const months = years.get(year) ?? years.set(year, new Map()).get(year)!;
    (months.get(month) ?? months.set(month, []).get(month)!).push(p);
  }
  const dated = [...years].map(([year, months]): PostGroup => {
    const groups = [...months].map(([month, list]): PostGroup => ({ key: `${under}${year}/${month}`, label: MONTHS[Number(month) - 1] ?? month, count: list.length, posts: list }));
    return { key: `${under}${year}`, label: year, count: groups.reduce((n, g) => n + g.count, 0), groups };
  });
  const undated = posts.filter((p) => !p.date).sort(title);
  return undated.length ? [...dated, { key: `${under}none`, label: 'No date', count: undated.length, posts: undated }] : dated;
}

export function groupPosts(posts: ListedPost[], by: PostGrouping): PostGroup[] {
  if (by === 'date') return byDate(posts, '');
  // A term is told whatever its case ("essays" and "Essays"); it is written as it was first.
  const terms = new Map<string, { label: string; posts: ListedPost[] }>();
  for (const p of posts) for (const term of new Set(p[by].map((t) => t.trim()))) {
    const key = term.toLowerCase();
    (terms.get(key) ?? terms.set(key, { label: term, posts: [] }).get(key)!).posts.push(p);
  }
  const named = [...terms].sort((a, b) => a[0].localeCompare(b[0])).map(([key, t]): PostGroup => ({ key: `${by}:${key}`, label: t.label, count: t.posts.length, groups: byDate(t.posts, `${by}:${key}/`) }));
  const bare = posts.filter((p) => !p[by].length);
  return bare.length ? [...named, { key: `${by}:`, label: `No ${by}`, count: bare.length, groups: byDate(bare, `${by}:/`) }] : named;
}
