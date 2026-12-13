/** Scheduled posts (docs/plans/2026-12-13-scheduled-posts-design.md). Dates are YYYY-MM-DD and mean midnight UTC. */
import { DATE_GATE, GATE_FILTER, parseBlogBindings, squash } from '@/utils/blogBinding';
import { escapeRegex } from '@/utils/regex';
import { applyPreparedPostPatch, prepareFrontmatterPatch } from '@/postmodel/frontmatterPatch';
import { contentEntryOf } from '@/core/collections/postFileName';

/** `count` dates from `start`, `perDay` posts on each picked weekday (0 = Sunday), in order. */
export function spreadDates(start: string, weekdays: readonly number[], perDay: number, count: number): string[] {
  const d = new Date(`${start}T00:00:00Z`);
  if (Number.isNaN(d.valueOf())) throw new Error('The start date must be YYYY-MM-DD');
  if (!weekdays.length || perDay < 1) throw new Error('Pick at least one weekday and one post per day');
  const out: string[] = [];
  while (out.length < count) {
    if (weekdays.includes(d.getUTCDay())) for (let i = 0; i < perDay && out.length < count; i++) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** A frontmatter date as YYYY-MM-DD ('' when unreadable). YAML turns an unquoted date into a Date. */
export function dateString(v: unknown): string {
  const s = v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : '';
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

export const todayUtc = (now = new Date()): string => now.toISOString().slice(0, 10);

export const isScheduled = (date: unknown, today: string): boolean => dateString(date) > today;

/** "Dec 20" for a YYYY-MM-DD date. */
export const shortDate = (d: string): string =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** A list page with the gate after each fetch of `collection`. Returns `source` unchanged when there is nothing to do,
 *  and null when a slot reading it is hand-written (never rewritten; ungatedReads names the file). */
export function gateListPage(source: string, collection: string): string | null {
  const slots = parseBlogBindings(source).filter((b) => b.collection === collection);
  if (slots.some((b) => b.custom)) return null;
  if (slots.every((b) => b.gated)) return source;
  const c = escapeRegex(collection);
  const fetch = new RegExp(`\\(await getCollection\\('${c}'(?:, \\(p\\) => !?p\\.data\\.[\\w$]+)?\\)\\)(?!\\s*\\.filter\\(\\(p\\) => !import)`, 'g');
  return source.replace(fetch, (m) => `${m}\n  ${GATE_FILTER}`);
}

/** The post route postRouteSource writes, gated. Returns `source` when already gated, null for any other shape. */
export function gateRoute(source: string, collection: string): string | null {
  const plain = `const posts = await getCollection('${collection}');`;
  const gated = `const posts = await getCollection('${collection}', (p) => ${DATE_GATE});`;
  if (source.includes(gated)) return source;
  return source.includes(plain) ? source.replace(plain, gated) : null;
}

/** Files that read `collection` without the gate: each `getCollection('<c>'` statement, up to its `;`, must hold it.
 *  shortcut: only getCollection calls are found (not getEntry or import.meta.glob); widen when a theme needs it. */
export function ungatedReads(collection: string, files: Record<string, string>): string[] {
  const call = new RegExp(`getCollection\\(\\s*['"]${escapeRegex(collection)}['"]`, 'g');
  const gate = squash(DATE_GATE);
  return Object.keys(files).filter((f) => [...files[f].matchAll(call)].some((m) => {
    const end = files[f].indexOf(';', m.index);
    return !squash(files[f].slice(m.index, end < 0 ? undefined : end)).includes(gate);
  }));
}

/** Links from a post to a post of the same collection dated later: live readers would get a 404 until that date. */
export function earlyLinks(posts: ReadonlyArray<{ slug: string; date: string; body: string }>, collection: string): Array<{ from: string; to: string }> {
  const dateOf = new Map(posts.map((p) => [p.slug, p.date]));
  const link = new RegExp(`/${escapeRegex(collection)}/([\\w-]+)`, 'g');
  return posts.flatMap((p) => [...new Set([...p.body.matchAll(link)].map((m) => m[1]))]
    .filter((to) => (dateOf.get(to) ?? '') > p.date).map((to) => ({ from: p.slug, to })));
}

type FileChange = { file: string; beforeSource: string; afterSource: string };

/** The one Schedule batch: each post's new `date` (`dates`: slug → YYYY-MM-DD) and every src/pages file gated for
 *  `collection`. `ungated` names the files that would still list its posts before their date: write nothing then. */
export function scheduleChanges(collection: string, sources: Record<string, string>, posts: Record<string, string>,
  dates: Record<string, string>): { changes: FileChange[]; ungated: string[] } {
  const changes: FileChange[] = [];
  const after: Record<string, string> = {};
  for (const [file, before] of Object.entries(sources)) {
    const listed = file.startsWith('src/pages/') ? gateListPage(before, collection) ?? before : before;
    after[file] = file.startsWith('src/pages/') ? gateRoute(listed, collection) ?? listed : listed;
    if (after[file] !== before) changes.push({ file, beforeSource: before, afterSource: after[file] });
  }
  const bySlug = new Map(Object.keys(posts).map((file) => [contentEntryOf(file)?.slug, file]));
  for (const [slug, date] of Object.entries(dates)) {
    const file = bySlug.get(slug);
    if (!file) throw new Error(`The post ${slug} no longer exists.`);
    changes.push({ file, beforeSource: posts[file], afterSource: applyPreparedPostPatch(posts[file], prepareFrontmatterPatch(posts[file], { date })) });
  }
  return { changes, ungated: ungatedReads(collection, after) };
}
