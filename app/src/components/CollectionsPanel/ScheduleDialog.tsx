/** Scheduled posts (docs/plans/2026-12-13-scheduled-posts-design.md): the selected posts take dates on a cadence, in list
 *  order. Apply writes the dates and gates the collection's pages in one batch: one ⌘Z undoes it. */
import { useMemo, useState } from 'react';
import type { DiscoveredPost } from '@/hooks/useContentCollections';
import { contentOps } from '@/core/collections/content-ops';
import { postFileName } from '@/core/collections/postFileName';
import { useUndoContext } from '@/context/UndoContext';
import { Button, Field, Labeled, Row } from '@/components/ui';
import { Cancel, Form, Pane, Spacer, Window } from '@/components/DeployModal/publishParts';
import { dateString, earlyLinks, shortDate, spreadDates, todayUtc } from '@/core/schedule/schedule';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function ScheduleDialog({ collection, posts, allPosts, onClose, onDone }: {
  collection: string;
  /** The selected posts, in list order: the first takes the first date. */
  posts: DiscoveredPost[];
  /** Every post of the collection: a link to a post that goes live later is listed. */
  allPosts: DiscoveredPost[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { takeSnapshot, claimSnapshot } = useUndoContext();
  const [start, setStart] = useState(() => todayUtc(new Date(Date.now() + 86_400_000)));
  const [weekdays, setWeekdays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [perDay, setPerDay] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dates = useMemo(() => {
    try { return spreadDates(start, weekdays, perDay, posts.length); } catch { return null; }
  }, [start, weekdays, perDay, posts.length]);
  const links = useMemo(() => {
    if (!dates) return [];
    const next = new Map(posts.map((p, i) => [p.slug, dates[i]]));
    return earlyLinks(allPosts.map((p) => ({ slug: p.slug, date: next.get(p.slug) ?? dateString(p.frontmatter.date), body: p.body })), collection);
  }, [dates, posts, allPosts, collection]);

  const toggleDay = (d: number) => setWeekdays((w) => (w.includes(d) ? w.filter((x) => x !== d) : [...w, d]));
  const apply = async () => {
    if (!dates) return;
    setBusy(true); setError(null);
    takeSnapshot();
    try {
      await contentOps.schedulePosts(collection, Object.fromEntries(posts.map((p, i) => [p.slug, dates[i]])), claimSnapshot());
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : 'The dates could not be saved. Your posts are unchanged.'); }
    finally { setBusy(false); }
  };

  const n = posts.length;
  const label = `Schedule ${n} post${n === 1 ? '' : 's'}`;
  return (
    <Window isOpen onClose={onClose} title={label}>
      <Pane footer={<><Spacer /><Cancel /><Button variant="primary" size="lg" label={label} loading={busy} disabled={!dates || busy} onClick={() => void apply()} /></>}>
        <Form>
          <Labeled label="Start date">
            <Field size="lg" type="date" aria-label="Start date" value={start} onChange={setStart} />
          </Labeled>
          <Labeled label="Days">
            <div className="flex gap-1">
              {DAYS.map((day, d) => (
                <Button key={day} variant="secondary" size="md" label={day} active={weekdays.includes(d)} aria-pressed={weekdays.includes(d)} onClick={() => toggleDay(d)} />
              ))}
            </div>
          </Labeled>
          <Labeled label="Posts per day">
            <Field size="lg" type="number" aria-label="Posts per day" min={1} value={perDay} onChange={(v) => setPerDay(Math.max(1, parseInt(v, 10) || 1))} />
          </Labeled>
          {dates ? <p className="text-xs text-text-secondary">Last post {shortDate(dates[n - 1])}</p>
            : <p className="text-xs text-error">Pick at least one day and a start date.</p>}
          {links.map((l) => <p key={`${l.from}>${l.to}`} className="text-xs text-warning">{l.from} links to {l.to}, which goes live later</p>)}
          {error && <p role="alert" className="text-xs text-error">{error}</p>}
        </Form>
        <div className="px-2 pb-2">
          {dates && posts.map((post, i) => (
            <Row key={post.slug} size="sm" hover={false} title={<span className="text-xs truncate font-normal">{postFileName(post)}</span>}
              right={[{ type: 'custom', unboxed: true, node: <span className="text-xs text-text-secondary">{shortDate(dates[i])}</span> }]}
              className="px-2" />
          ))}
        </div>
      </Pane>
    </Window>
  );
}
