/** Scheduled posts (docs/plans/2026-12-13-scheduled-posts-design.md): the selected posts take dates on a cadence, in list
 *  order. Apply writes the dates and gates the collection's pages in one batch: one ⌘Z undoes it. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DiscoveredPost } from '@/hooks/useContentCollections';
import { contentOps } from '@/core/collections/content-ops';
import { postFileName } from '@/core/collections/postFileName';
import { useUndoContext } from '@/context/UndoContext';
import { Button, Field, Labeled, Row } from '@/components/ui';
import { Cancel, Form, Pane, Spacer, Window, open } from '@/components/DeployModal/publishParts';
import { useGitClient } from '@/services/git/useGitClient';
import type { ScheduleSetup } from '@/services/git/gitClient';
import { dateString, earlyLinks, shortDate, spreadDates, todayUtc } from '@/core/schedule/schedule';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOOK_STEP: Record<string, string> = { netlify: 'Netlify: Site configuration, Build hooks', vercel: 'Vercel: Settings, Git, Deploy Hooks',
  github: "your host's deploy hook settings" };
const Line = ({ children }: { children: React.ReactNode }) => <p className="text-xs text-text-secondary">{children}</p>;

/** How the posts go live on this site's host (Task 8 of the plan): GitHub Pages and hook hosts get a daily GitHub
 *  workflow, Cloudflare the desktop catch-up. `setup` undefined = still checking. */
function HostLines({ setup, onCheck }: { setup: ScheduleSetup | undefined; onCheck: () => void }) {
  if (setup === undefined) return <Line>Checking how the site publishes…</Line>;
  const { host } = setup;
  return (
    <div className="flex flex-col gap-1">
      {host === 'pages' && <Line>{setup.own ? `Add schedule: - cron: '0 6 * * *' to ${setup.own}.` : 'GitHub rebuilds the site every day at 06:00 UTC.'}</Line>}
      {host && HOOK_STEP[host] && (setup.secretUrl ? (<>
        <Line>1. Copy the deploy hook ({HOOK_STEP[host]}).</Line>
        <Line>2. Open GitHub, name it STARQUIX_DEPLOY_HOOK, paste, Add secret.</Line>
        <Line>3. Check again.</Line>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" label="Open GitHub" onClick={() => open(setup.secretUrl!)} />
          <Button variant="secondary" size="sm" label="Check again" onClick={onCheck} />
        </div>
      </>) : <Line>Deploy hook saved in GitHub. GitHub calls it every day at 06:00 UTC.</Line>)}
      {host === 'cloudflare' && <Line>Starquix publishes due posts while it runs. Turn on Open at login in Settings.</Line>}
      {host === null ? <Line>Publish the site once. The schedule starts with that publish.</Line> : <Line>Publish to send the schedule.</Line>}
      {setup.public && <Line>Scheduled posts are readable in your public GitHub repo before their date.</Line>}
    </div>
  );
}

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
  const client = useGitClient();
  const [setup, setSetup] = useState<ScheduleSetup | undefined>();
  const check = useCallback(() => {
    if (!client) return;
    setSetup(undefined);
    client.scheduleSetup().then(setSetup, (e: unknown) => { setSetup({ host: null, wrote: false }); setError(e instanceof Error ? e.message : String(e)); });
  }, [client]);
  useEffect(check, [check]);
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
      if (client && setup?.host && setup.host !== 'cloudflare' && !setup.own) await client.scheduleSetup(true);
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : 'The dates could not be saved. Your posts are unchanged.'); }
    finally { setBusy(false); }
  };

  const n = posts.length;
  const label = `Schedule ${n} post${n === 1 ? '' : 's'}`;
  return (
    <Window isOpen onClose={onClose} title={label}>
      <Pane footer={<><Spacer /><Cancel /><Button variant="primary" size="lg" label={label} loading={busy}
        disabled={!dates || busy || (!!client && setup === undefined) || !!setup?.secretUrl} onClick={() => void apply()} /></>}>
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
          {client && <HostLines setup={setup} onCheck={check} />}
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
