/**
 * Publish → Cloudflare (desktop): the items under Deploy to and the footer when Cloudflare is picked. One click builds
 * the project locally and uploads it as a Worker on the user's own Cloudflare account; "Get a domain" is our search + Buy
 * (CloudflareDomain, a sub-view). Every state and error is a ledger case in docs/plans/2026-10-16-cloudflare-one-click-design.md;
 * the layout is docs/plans/2026-10-20-publish-sheet-design.md (cases 15–28).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDownIcon } from '@/assets/icons';
import { Button, Field, InputGroup, Labeled, Menu, MenuItem } from '@/components/ui';
import { GitError, parseGitError, type CloudflareStatus, type DomainState, type GitClient, type GitErrorCode, type GitStatus } from '@/services/git/gitClient';
import { CloudflareDomain, dash } from './CloudflareDomain';
import { count, countOnce, countWeekly } from '@/services/numbers';
import { bare, Cancel, LoadingFooter, LoggedIn, SiteRow, Notices, NoticeView, open, Pane, Prop, stamp, Status, usePoll, useReportBusy, WATCH_MS,
  adoptSiteAddress, claimFirstPublishNote, FirstPublishNote, unexpectedNotice, type Notice, type StateBadge } from './publishParts';

const SETTLING: DomainState[] = ['registering', 'setting-up', 'https']; // Cloudflare is still working: polled

/** Push to GitHub is on (PublishFlow owns it): Publish waits until it is `ready` (signed in, a repository chosen) and runs
 *  the upload inside `publish` (link a repository first, or push after the upload; false = it stopped on the chooser). */
export interface GitHubStep {
  ready: boolean;
  /** GitHub has something to receive (a repository to link, versions to push): Publish stays live. */
  due: boolean;
  /** The footer's line for it (the chosen repository's note, the one being switched away from). */
  note: string | null;
  /** Cancel cancels a repository switch instead of closing. */
  cancel?: () => void;
  /** A question that replaces the footer (a branch switch with unsaved changes). */
  confirm: ReactNode;
  /** GitHub's errors in this window's copy. */
  noticeFor: (e: GitError) => Notice;
  publish: (upload: () => Promise<void>) => Promise<boolean>;
}
const BUSY = 'Building and uploading… usually under a minute';

interface Props {
  client: GitClient; status: GitStatus; projectName: string;
  /** The Export guard (unpushed instance edits) — runs before anything signs in or builds (ledger 38). */
  check: () => Promise<void>;
  /** The window's layers; Cloudflare's items go under Deploy to, its account on that row's line. */
  layers: (items: ReactNode, account?: ReactNode, deploy?: 'running' | 'failed' | null) => ReactNode;
  /** Cloudflare is where the site lives (host = cloudflare). */
  current: boolean;
  /** What stays when Publish moves the site here ("GitHub Pages stays online."). */
  stays: string | null;
  github?: GitHubStep | null;
  /** Cloudflare's state badge for the Deploy to row (reported once the status is read). */
  onBadge: (badge: StateBadge | null) => void;
  /** After a publish (it saves a version and sets the host): the parent re-reads the git status. */
  onChanged: () => void;
  onBusy?: (busy: boolean) => void;
}

export function CloudflarePublish({ client, status: s, projectName, check, layers, current, stays, github = null, onBadge, onChanged, onBusy }: Props) {
  const [n, setN] = useState<CloudflareStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<GitError | null>(null);
  const [waiting, setWaiting] = useState(false); // ledger 11: a publish waits on the account pick
  const [searching, setSearching] = useState(false); // Get a domain is open
  const [publishFailed, setPublishFailed] = useState(false); // the last publish stopped on an error
  const [domainMenu, setDomainMenu] = useState(false);
  const [note, setNote] = useState(false); // the first-publish note: once per install, after an upload
  const menuRef = useRef<HTMLButtonElement>(null);
  const [since, setSince] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useReportBusy(!!busy, onBusy);
  const refresh = useCallback(async () => { const next = await client.cloudflareStatus(); setN(next); return next; }, [client]);
  // A failed first read never publishes (ledger 48); a branch switch re-reads (`published` = HEAD is the uploaded commit).
  useEffect(() => { refresh().catch(e => setError(parseGitError(e))); }, [refresh, s.branch]);

  const worker = n?.worker ?? null;
  const domain = n?.domain ?? null;
  const goingLive = !!worker && !!worker.url && !worker.reachable;
  const settling = goingLive || (!!domain && SETTLING.includes(domain.state));
  const polling = settling && !busy && now - since < WATCH_MS; // ledger 20/61
  usePoll(polling, async () => { setNow(Date.now()); setN(await client.cloudflareStatus()); });
  const live = domain?.state === 'live';
  const reachable = live || !!worker?.reachable;
  const badge: StateBadge | null = !n ? null : worker && reachable ? { label: 'Live', variant: 'success' }
    : worker?.url ? { label: 'Going live', variant: 'info' } : !worker && n.offline ? { label: 'Offline', variant: 'default' } : null;
  useEffect(() => { if (n) onBadge(badge); }, [n, badge?.label]); // eslint-disable-line react-hooks/exhaustive-deps -- the label is the badge

  /** One op at a time; its error lands in the notice; the status is re-read either way. Resolves true when it worked. */
  async function run(name: string, fn: () => Promise<unknown>) {
    setBusy(name); setError(null); setNote(false); // the first-publish note never stays beside the next result
    if (name === 'publish') setPublishFailed(false);
    let ok = false;
    try { await fn(); ok = true; } catch (e) {
      const g = parseGitError(e);
      if (name === 'publish' && g.code !== 'choose-account' && g.code !== 'cancelled') { setPublishFailed(true); count('Publish Failed'); } // Deploy's circle: a red cross
      if (g.code === 'choose-account') setWaiting(true); // the re-read shows the account select
      else if (g.code !== 'cancelled') setError(g); // ledger 2: closing the window is a choice
    } finally {
      await refresh().catch(e => setError(prev => prev ?? parseGitError(e))); // a failed re-read stays visible
      if (name === 'publish') onChanged();
      setBusy(null);
    }
    return ok;
  }
  const watch = () => { setSince(Date.now()); setNow(Date.now()); };
  const recheck = () => { watch(); void refresh().catch(e => setError(parseGitError(e))); };
  async function publishWith(st: CloudflareStatus) {
    if (!st.account) { setWaiting(true); throw new GitError('choose-account', 'Choose an account'); } // ledger 11: asked once, then it continues
    setWaiting(false);
    await adoptSiteAddress((await client.cloudflareAddress(projectName)).url); // before the build: the publish carries it
    const upload = async () => { await client.cloudflarePublish(projectName, st.worker ? stamp() : 'Publish site'); };
    if (github) { if (!(await github.publish(upload))) return; } else await upload();
    countOnce('First Publish'); countWeekly('Published');
    if (claimFirstPublishNote()) setNote(true);
    watch();
  }
  /** Ledger 1/38: the guard, then the first click signs in and carries on. */
  function publish(st: CloudflareStatus | null = n) {
    void run('publish', async () => {
      await check();
      await publishWith(st?.connected ? st : (await client.cloudflareConnect(), await refresh()));
    });
  }
  /** Ledger 11: the pick, then a waiting publish continues as a publish (its status line + loading button — review 12). */
  const choose = async (id: string) => {
    if (await run('account', () => client.cloudflareAccount(id)) && waiting) publish(await refresh().catch(() => null));
  };
  // Ledger 28: every Retry only re-reads; Publish stays the one way to upload.
  const retry = { label: 'Retry', onClick: () => void run('retry', async () => {}) };
  const connect = { label: 'Connect Cloudflare', onClick: () => void run('connect', client.cloudflareConnect) };

  const NOTICE: Partial<Record<GitErrorCode, (e: GitError) => Notice>> = {
    offline: () => ({ title: "You're offline.", detail: 'Publishing needs a connection.', action: retry }),
    'cloudflare-signed-out': () => ({ title: 'Connect Cloudflare again.', action: connect }),
    'no-account': () => ({ title: 'Allow Starquix on a Cloudflare account.', detail: 'Pick an account when Cloudflare asks.', action: connect }),
    'rate-limited': () => ({ title: 'Cloudflare is busy.', detail: 'Try again in a minute.', action: retry }),
    cloudflare: () => ({ title: "Cloudflare didn't accept this.", detail: 'Try again in a minute.', action: retry,
      links: [{ href: 'https://dash.cloudflare.com/', label: 'Open Cloudflare' }] }),
    'build-failed': e => ({ title: "The site didn't build.", detail: e.message }), // the user's own diagnostic (ledger 21)
    'not-static': () => ({ title: 'This site needs a server.', detail: 'Publishing to Cloudflare supports static sites.' }),
    'file-too-big': e => ({ title: 'A file is too big for Cloudflare.', detail: `${e.extra.file ?? 'A file'} is over 25 MB. Make it smaller, then publish again.` }),
    'not-configured': () => ({ title: 'Cloudflare sign-in is not set up in this build.' }),
    'no-keychain': () => ({ title: 'No system keychain to keep the Cloudflare sign-in.' }),
    refused: e => ({ title: e.message, detail: e.extra.detail, action: e.extra.action }), // the Export guard's curated copy (ledger 38)
  };
  const notice = error && (NOTICE[error.code]?.(error) ?? github?.noticeFor(error) ?? unexpectedNotice(error));
  const primary = (label: string, disabled = false) => (
    <Button variant="primary" size="lg" label={label} loading={busy === 'publish'} disabled={!!busy || s.merging || disabled || !n?.connected || (!!github && !github.ready)}
      onClick={() => publish()} />
  );

  if (searching && n?.account) return (
    <CloudflareDomain client={client} account={n.account} onBack={() => { setSearching(false); recheck(); }}
      onDone={() => { setSearching(false); recheck(); }} />
  );

  // Ledger 48: the first read failed — never a dead end: signed out → Connect, else Retry; the list stays usable.
  if (!n) {
    const read = error?.code === 'cloudflare' ? { title: "Cloudflare isn't answering.", detail: 'Try again in a minute.' } : notice;
    return (
      <Pane footer={<LoadingFooter primary={current ? 'Publish' : 'Publish to Cloudflare'} />}>
        {layers(!read ? ( // the items to come in their loading state (owner 2026-10-22: the skeleton everywhere)
          <div role="status" aria-label="Loading Cloudflare" className="flex flex-col gap-4"><Prop label="Address" skeleton /></div>
        ) : <NoticeView notice={{ title: read.title, detail: read.detail, action: error?.code === 'cloudflare-signed-out' ? connect : retry }} />)}
      </Pane>
    );
  }

  const account = n.account;
  const address = live ? `https://${domain!.name}` : worker?.url ?? null;
  const unpublished = s.changed > 0 || !n.published || !!github?.due; // ledger 35/36
  // The domain's row says where it stands, over its name (owner 2026-11-30: "I want to see the state of the custom domain").
  const DOMAIN: Record<DomainState, { title: string; notice?: Notice }> = { // ledger 53–62
    registering: { title: 'Registering' },
    'confirm-email': { title: 'Confirm your email for', notice: { title: 'Confirm your email.',
      detail: `Cloudflare sent a link to ${domain?.sentTo ?? 'your address'}. Click it, then check again.`, action: { label: 'Check again', onClick: recheck } } },
    'setting-up': { title: 'Setting up' },
    https: { title: 'Setting up HTTPS for' },
    live: { title: 'Live at' },
    waiting: { title: 'Will be at' }, // bought before the first publish: the site goes live on it
    failed: { title: "Couldn't register", notice: { title: "Cloudflare couldn't register it.", detail: 'Nothing was registered.',
      action: { label: 'Use another domain', onClick: () => void run('domain', async () => { await client.cloudflareDomain(null); setSearching(true); }) } } },
    conflict: { title: 'Points elsewhere:', notice: domain?.holder ? { // another of their own Workers has it
      title: `${domain.name} is on your other site, ${domain.holder}.`, detail: 'Use it here and this site takes its place.',
      action: { label: 'Use it here', onClick: () => void run('domain', async () => { await client.cloudflareDomain(domain.name, { takeOver: true }); watch(); }) } }
    : { title: `${domain?.name ?? 'The domain'} already points somewhere else.`,
      detail: 'Remove its DNS records on Cloudflare, then check again.', action: { label: 'Check again', onClick: recheck },
      links: account && domain ? [{ href: dash(account.id, `${domain.name}/dns/records`), label: 'Open DNS' }] : undefined } },
    detached: { title: 'Not connected:', notice: { title: 'The domain is not connected to this site anymore.',
      action: { label: 'Connect again', onClick: () => void run('domain', async () => { await client.cloudflareDomain(domain!.name); watch(); }) } } },
    unknown: { title: "Can't check", notice: { title: "Can't check the domain right now.", action: { label: 'Check again', onClick: recheck } } }, // review 6
  };
  const view = domain && DOMAIN[domain.state];
  // No domain yet: Get a domain on the address's right (owner 2026-11-30); with one: Manage (its menu)
  // Before the first publish too (owner 2026-11-30: "Allow buying first"): the first publish puts the site on it
  const getDomain = account && !domain
    ? <Button variant="secondary" size="md" label="Get a domain" disabled={!!busy} onClick={() => setSearching(true)} /> : null;
  const toggleDomainMenu = () => setDomainMenu(o => !o);
  const domainMenuButton = <Button ref={menuRef} variant="secondary" size="md" label="Manage" disabled={!!busy}
    iconRight={<ChevronDownIcon className="w-4 h-4" />} onClick={toggleDomainMenu} />;
  const closeMenu = (fn: () => void) => () => { setDomainMenu(false); fn(); };

  // U1 (owner 2026-11-10): no question — "you just unpublish and publish"; Publish brings the site back.
  const footer = github?.confirm || (<>
    <Status working={busy === 'publish'}>{busy === 'publish' ? BUSY : github?.note || (current ? (worker ? (unpublished ? 'Unpublished changes' : 'Everything is published') : null) : stays)}</Status>
    {current && worker && <Button variant="ghost" size="lg" label="Unpublish" loading={busy === 'unpublish'} disabled={!!busy}
      onClick={() => void run('unpublish', client.cloudflareUnpublish)} />}
    {settling && !polling && !busy && <Button variant="ghost" size="lg" label="Check again" onClick={recheck} />}
    {github?.cancel && <Cancel onClick={github.cancel} />}{/* only to cancel a repository switch: the ✕ closes the window */}
    {current && worker ? primary('Publish', !unpublished) : primary('Publish to Cloudflare')}
  </>);

  return (
    <Pane footer={footer}>
      {layers(<>
        {!n.connected && ( // logged out (owner 2026-11-30: "it shows I can still deploy"): Log in first — the gating primary (outline
          // while GitHub's own Log in gates), Publish waits disabled
          <InputGroup layout="row" gap={2}><Button variant={github && !github.ready ? 'outline' : 'primary'} size="md" label="Log in"
            loading={busy === 'connect'} disabled={!!busy} onClick={connect.onClick} /></InputGroup>
        )}
        {n.connected && !account && ( // ledger 11: several accounts — asked once (app-wide); a waiting publish continues
          <Labeled label="Account">
            <Field as="select" size="lg" value="" onChange={id => { if (id) void choose(id); }} aria-label="Cloudflare account" placeholder="Choose an account"
              options={n.accounts.map(a => ({ value: a.id, label: a.name }))} disabled={!!busy} showChevron />
          </Labeled>
        )}
        {/* the site's address as a row (owner 2026-11-30): a globe, "Live at" over the address; Get a domain on its right */}
        {worker && address && reachable ? <SiteRow title="Live at" address={bare(address)} href={address} live right={getDomain ?? (live ? domainMenuButton : undefined)} />
          : worker?.url ? <SiteRow title="Going live at" address={bare(worker.url)} href={worker.url} pending right={getDomain} /> // ↗ even before it answers (owner 2026-12-12)
          : worker ? <SiteRow title="On Cloudflare as" address={worker.name} right={getDomain} />
          : domain && view ? <SiteRow title={view.title} address={domain.name} pending={SETTLING.includes(domain.state)} right={domainMenuButton} /> // bought, not published yet
          : n.offline ? <SiteRow title="Was live at" address={bare(n.offline)} />
          : <SiteRow title="Will be at" address="a free address on workers.dev" right={getDomain} />}
        {worker && account && domain && !live && view && ( // a domain on its way: its own row, the state over its name, until it is live
          <SiteRow testId="domain-state" title={view.title} address={domain.name} pending={SETTLING.includes(domain.state)} right={domainMenuButton} />
        )}
        {note && <FirstPublishNote />}
        <Notices flush>
          {waiting && n.connected && !account && <NoticeView notice={{ title: 'Choose the Cloudflare account to publish to.' }} />}
          {view?.notice && <NoticeView notice={view.notice} />}
          {n.catchUpError && <NoticeView notice={{ title: `Scheduled post not published: ${n.catchUpError}` }} />}
          {notice && <NoticeView notice={notice} />}
        </Notices>
      </>, account && ( // the account (case 5): "Deploy to [Cloudflare] as Oleg" once logged in (owner 2026-11-29), Log out on hover
        <LoggedIn name={account.name} busy={!!busy} onLogOut={() => void run('signOut', client.cloudflareDisconnect)} />),
      // Deploy's circle: spinning while it uploads and while the site goes live (a domain has its own row's spinner), a red
      // cross when it failed (with GitHub on, PublishFlow tracks the upload as a step of its own)
      (busy === 'publish' && !github) || goingLive ? 'running' : publishFailed && !github ? 'failed' : null)}
      <Menu isOpen={domainMenu} onClose={() => setDomainMenu(false)} triggerRef={menuRef} placement="bottom-end">
        {live && account && <MenuItem label="Manage on Cloudflare" onSelect={closeMenu(() => open(dash(account.id, 'domains/registrations')))} />}
        {domain?.state !== 'registering' && ( // ledger 66 / review 5: never stuck on one domain (while money is in flight: wait)
          <MenuItem label="Use another domain" onSelect={closeMenu(() => void run('domain', async () => { await client.cloudflareDomain(null); setSearching(true); }))} />
        )}
        {domain?.state === 'registering' && <MenuItem label="Registering… usually under a minute" disabled />}
      </Menu>
    </Pane>
  );
}
