/** Scheduled posts (docs/plans/2026-12-13-scheduled-posts-design.md). Dates are YYYY-MM-DD and mean midnight UTC. */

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
