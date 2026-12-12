/**
 * The Publish window's sheet (desktop, docs/plans/2026-10-20-publish-sheet-design.md; laid out as the owner's drawing of
 * 2026-11-29 — two layers, docs/plans/2026-11-29-junior-design.md "Publishing tab"): Push to GitHub (a toggle: Log in, then
 * the repository and the branch) and Deploy to <host> (the current host picked, S1), each with its items right under its
 * row, and one footer. Only Cloudflare publishes without GitHub: picking another host turns GitHub on, turning GitHub off
 * picks Cloudflare (and disconnects a linked repository, R9). With GitHub on, a Cloudflare publish also pushes the version
 * (a repository still to choose is created / published into first). Nothing else is written until Publish.
 * Cloudflare's rows are CloudflarePublish; the GitHub destinations' rows are here, with RepoChooser for a repo to create or
 * pick. The ops and their errors are the ledger cases of docs/plans/2026-10-14-github-publish-design.md,
 * docs/plans/2026-10-18-publish-into-existing-repo-design.md, docs/plans/2026-10-20-publish-branch-selection-design.md
 * (the site branch; another repository / Disconnect) and docs/plans/2026-10-20-prepublish-type-check-design.md.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDownIcon } from '@/assets/icons';
import { Button, Field, InputGroup, Labeled, Menu, MenuItem } from '@/components/ui';
import { GitHubSignIn } from '@/components/VersionPanel/GitHubSignIn';
import { GitError, parseGitError, type DeployStatus, type GitClient, type GitStatus, type Host, type TypeCheck } from '@/services/git/gitClient';
import { CloudflarePublish, type GitHubStep } from './CloudflarePublish';
import { count, countOnce, countWeekly } from '@/services/numbers';
import { chooserLabel, chooserNote, chooserReady, chosenRef, linkChosen, RepoList, RepoRows, useChooser } from './RepoChooser';
import { bare, Block, Cancel, SiteRow, destination, DESTINATIONS, Layer, Layers, LoadingFooter, isDestination, LoggedIn, noAccess, Notices, NoticeView, open,
  adoptSiteAddress, Pane, Prop, stamp, Status, SwitchConfirm, TypeErrors, useAdoptSiteAddress, usePoll, WATCH_MS, type Destination,
  claimFirstPublishNote, FirstPublishNote, type Notice, type StateBadge, type StepState } from './publishParts';

const SILENT_MS = 120_000; // case 22: Actions disabled / out of minutes
/** Site ledger 8: a long branch name is shortened where it labels a value or an action (the action's tooltip has it whole). */
const short = (name: string) => (name.length > 24 ? `${name.slice(0, 23)}…` : name);
/** Site ledger 15/16: where a repo admin lets a branch deploy (GitHub's github-pages environment). */
const envLink = (e: GitError) => (e.extra.settingsUrl ? [{ href: e.extra.settingsUrl, label: 'Open environment settings' }] : undefined);
/** The address GitHub Pages gives a repo: <owner>.github.io/<repo>, or the root for the <owner>.github.io repo. */
const pagesAddress = (owner: string, repo: string) => {
  const root = `${owner.toLowerCase()}.github.io`;
  return repo.toLowerCase() === root ? root : `${root}/${repo}`;
};
/** GitHub has newer versions / a merge of them is open: the status shows it (`newer`), so it is never kept as an op's error. */
const newerError = (e: GitError) => e.code === 'behind' || e.code === 'merging';
const RECOMMENDED = <span className="font-normal text-text-secondary">(Recommended)</span>; // on the line while GitHub is off (owner 2026-11-30)

interface Props {
  client: GitClient; projectName: string;
  /** The Export guard Publish to Cloudflare runs first (main builds the folder on disk). */
  check: () => Promise<void>;
  /** Swaps this window for Versions (merges, branches — cases 27/33/34). */
  onOpenVersions: () => void;
  /** The window is open: it reads when it opens. */
  active?: boolean;
}

export function PublishFlow({ client, projectName, check, onOpenVersions, active = true }: Props) {
  const [s, setS] = useState<GitStatus | null>(null);
  const [deploy, setDeploy] = useState<DeployStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [cfBusy, setCfBusy] = useState(false);
  const [error, setError] = useState<GitError | null>(null);
  const [typeErrors, setTypeErrors] = useState<TypeCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [pick, setPick] = useState<Destination>('cloudflare');
  const [cfBadge, setCfBadge] = useState<StateBadge | null>(null); // reported by Cloudflare's rows, kept while another is picked
  const [switching, setSwitching] = useState(false); // R2: Use another repository — in place, the host kept
  const [ghWanted, setGhWanted] = useState(false); // Push to GitHub turned on (a linked repository keeps it on)
  const [branches, setBranches] = useState<string[]>([]);
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null); // a Branch pick waiting on unsaved changes
  // This publish's steps (owner 2026-11-30): running → done (a check) → the next one runs; failed = a red cross. Kept until the
  // status says the same (a re-read drops what it can tell itself) or the user changes the setup.
  const [progress, setProgress] = useState<{ github?: StepState; deploy?: StepState }>({});
  const [repoMenu, setRepoMenu] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  const [siteMenu, setSiteMenu] = useState(false);
  const siteRef = useRef<HTMLButtonElement>(null);
  const chooser = useChooser(projectName);
  const [since, setSince] = useState(() => Date.now()); // last push / open / Check again — case 40 (how long to poll)
  // Only a Publish from this window starts a build; opening it or signing in never does (owner 2026-10-22: "it must not deploy
  // automatically after login") — so "Building" and the no-build hint (case 22) count from the last push, not from the open.
  const [pushedAt, setPushedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const first = useRef(true);

  const refresh = useCallback(async () => {
    const next = await client.status();
    // S1: the current host; none (or the retired "GitHub only") → Pages when a repo is linked, else Cloudflare.
    if (first.current) {
      first.current = false;
      const p = isDestination(next.host) ? next.host : next.remote ? 'pages' : 'cloudflare';
      setPick(p); setGhWanted(p !== 'cloudflare');
    }
    setS(next);
    if (!next.remote) return next;
    const builds = isDestination(next.host) && next.host !== 'cloudflare';
    const [b, d] = await Promise.all([client.branches().catch(() => []), builds ? client.deployStatus().catch(() => null) : undefined]);
    setBranches(b);
    if (builds) setDeploy(d ?? null);
    return next;
  }, [client]);
  // GitHub's newer versions (s.behind) are known only after a fetch: the window shows its first read at once, then fetches.
  useEffect(() => {
    if (!active) return;
    refresh().then(n => { if (n.remote) return client.refresh().then(c => setS(p => p && { ...p, ...c })); }, e => setError(parseGitError(e)))
      .catch(() => {}); // the fetch failed (offline, signed out): nothing to say until an op needs GitHub
  }, [active, refresh, client]);

  // A status re-read (only at an op's end: ops run one at a time) tells done / building itself — linked, live, Building —
  // so those go; a failure stays until the next publish or a change of setup.
  const keepFailed = (v?: StepState) => (v === 'failed' ? v : undefined);
  useEffect(() => { setProgress(p => ({ github: keepFailed(p.github), deploy: keepFailed(p.deploy) })); }, [s]);
  const host = s?.host ?? null;
  const current = pick === host;
  const gh = s?.github ?? null;
  const linked = !!s?.remote;
  const live = current && linked; // the picked destination is where the site lives: its own rows (status, site branch)
  const ghOn = linked || ghWanted;
  useAdoptSiteAddress(live && pick !== 'pages' ? deploy?.liveUrl : null); // Pages: before the push (publish)
  const state = deploy?.state ?? 'none';
  const settled = state === 'success' || state === 'failure';
  const offLive = !!deploy?.liveBranch && s?.branch !== deploy.liveBranch; // case 35
  const watching = state === 'pending' || now - since < WATCH_MS; // case 40
  const polling = active && live && pick !== 'cloudflare' && !settled && !offLive && watching && !switching;
  usePoll(polling, async () => { setNow(Date.now()); setDeploy(await client.deployStatus()); });
  // Usage numbers (TELEMETRY.md) and the first-publish note: a build pushed from this window went live or failed, handled
  // once. A state seen on open, after a branch switch or on a re-read is not counted and is not a publish.
  const [note, setNote] = useState(false);
  const lastState = useRef(state);
  const awaitingBuild = useRef(false);
  useEffect(() => {
    if (state === lastState.current) return;
    lastState.current = state;
    if (!awaitingBuild.current || !settled) return;
    awaitingBuild.current = false;
    if (state === 'success') {
      countOnce('First Publish'); countWeekly('Published');
      if (claimFirstPublishNote()) setNote(true);
    } else count('Publish Failed');
  }, [state, settled]);

  /** One op at a time; its error lands in the notice; status is re-read either way (case 39); `done` runs after the
   *  re-read when the op went through (`false` = it stopped on purpose) — the view never flips before the status does. */
  async function run(name: string, fn: () => Promise<unknown>, done?: () => void) {
    setBusy(name); setError(null); setTypeErrors(null); setNote(false); // the first-publish note never stays beside the next result
    let ok = false;
    try { ok = (await fn()) !== false; } catch (e) { const g = parseGitError(e); if (!newerError(g)) setError(g); }
    finally {
      await refresh().catch(() => {});
      if (ok) done?.();
      setBusy(null);
    }
  }
  /** docs/plans/2026-10-20-prepublish-type-check-design.md 1–7/17: Netlify/Vercel may run `astro check` — check first so a type
   *  error stops here, not in the host's build after the push. Pages never runs it; `anyway` skips it; a check that couldn't
   *  run never blocks. false = stopped on the errors. */
  async function typesPass(anyway: boolean) {
    if (anyway || pick === 'pages') return true;
    setChecking(true);
    let r: TypeCheck | null = null;
    try { r = await client.typeCheck(); } catch { /* couldn't check */ } finally { setChecking(false); }
    if (!r?.errors.length) return true;
    setTypeErrors(r);
    return false;
  }
  const watch = () => { setSince(Date.now()); setNow(Date.now()); };
  const pushed = () => { watch(); setPushedAt(Date.now()); awaitingBuild.current = true; };
  const justPushed = pushedAt !== null && now - pushedAt < WATCH_MS;
  const reset = () => { setSwitching(false); chooser.reset(); };
  const choosing = !linked || switching;
  /** A repository still to choose: the one in use is left only now (R4), then the chosen one is created / published into
   *  (main saves the pending edits and pushes). false = it stopped on the chooser (a taken name). */
  const linkFirst = async (to: Host | null) => {
    if (switching && s?.remote) await client.disconnect();
    return linkChosen(client, chooser, to, 'Publish site');
  };
  /** Publish to the picked GitHub destination: a new or chosen repo first (R4: the old one is left only now), else the linked
   *  one; the host is set when it changes (53); main saves the pending edits and pushes (P3). */
  const publish = (anyway = false) => run('publish', async () => {
    setProgress({ github: 'running', deploy: 'idle' }); // Deploy waits its turn, dimmed
    try {
      const r = await publishToGitHub(anyway);
      setProgress(r === false ? {} : { github: 'done', deploy: 'running' }); // pushed: the host builds it
      return r;
    } catch (e) { setProgress({ github: 'failed' }); if (!newerError(parseGitError(e))) count('Publish Failed'); throw e; } // newer versions: Get latest
  }, reset);
  const publishToGitHub = async (anyway: boolean) => {
    if (!(await typesPass(anyway))) return false;
    // GitHub Pages knows its address before the push: the live one, else the owner's github.io (Astro's `site` is the origin).
    const owner = (choosing ? chosenRef(chooser.c, s?.user?.login ?? '') : gh)?.owner;
    if (pick === 'pages') await adoptSiteAddress((live ? deploy?.liveUrl : null) ?? (owner ? `https://${owner.toLowerCase()}.github.io` : null));
    if (choosing) {
      if (!(await linkFirst(pick))) return false;
      pushed();
      await client.setHost(pick, stamp()); // a refused host (17, site 15/16) stays picked with its notice: Publish retries it
      return true;
    }
    if (!current) await client.setHost(pick, stamp());
    await client.publishChanges(stamp());
    pushed();
  };

  // Every error → its copy and the one action that recovers from it.
  const into = chooser.c.mode === 'existing' ? chooser.c.into : null;
  const NOTICE: Partial<Record<GitError['code'], (e: GitError) => Notice>> = {
    offline: () => ({ title: "You're offline.", detail: 'Publishing needs a connection.', action: { label: 'Retry', onClick: () => void run('retry', async () => {}) } }),
    'signed-out': () => ({ title: 'Sign in to GitHub again.', detail: 'Use an account that can push to this repository.',
      action: { label: 'Sign in again', onClick: () => void run('signOut', client.signOut) } }),
    'repo-gone': () => ({ title: 'The GitHub repository is gone or you lost access.', action: { label: 'Publish again', onClick: () => void run('disconnect', client.disconnect) } }),
    'pages-unavailable': e => ({ title: 'GitHub Pages needs a public repository on the free plan.', // case 17
      detail: 'Making the repository public also makes its code and history public.', // into 40: an existing repo has history
      action: { label: 'Make public & retry', busy: busy === 'public', onClick: () => void run('public', async () => {
        await client.makePublic(); await client.setHost('pages', stamp()); pushed();
      }, reset) },
      links: e.extra.settingsUrl ? [{ href: e.extra.settingsUrl, label: 'Open Pages settings' }] : undefined }),
    nothing: () => ({ title: 'Nothing to publish yet.' }),
    // The Pages site branch (docs/plans/2026-10-20-publish-branch-selection-design.md): main writes the sentences.
    'pages-admin': e => ({ title: e.message, links: envLink(e) }), // 15
    'pages-protected': e => ({ title: e.message, detail: 'Protect the branch on GitHub, or allow it in the github-pages environment.', links: envLink(e) }), // 16
    'pages-not-set-up': e => ({ title: e.message, detail: 'Switch to it in Versions, then publish.', action: { label: 'Open Versions', onClick: onOpenVersions } }), // 27
    'pages-not-started': e => ({ title: e.message, detail: 'The site switches on its next build.', // 22
      links: e.extra.settingsUrl ? [{ href: e.extra.settingsUrl, label: 'Run it in Actions' }] : undefined }),
    // Publish into (docs/plans/2026-10-18-publish-into-existing-repo-design.md): main writes these sentences.
    'repo-unsupported': e => ({ title: e.message }),
    'branch-exists': e => ({ title: e.message }), // 54
    'runtime-files': e => ({ title: e.message }), // 44: Get latest
    'no-access': e => noAccess(e, into?.owner ?? gh?.owner ?? '', s?.user?.login ?? ''), // 31
    'branch-taken': e => ({ title: `${e.message}.`, detail: `Switch to ${e.extra.branch ?? 'it'} in Versions, then publish.`, // 27
      action: { label: 'Open Versions', onClick: onOpenVersions } }),
    moved: () => ({ title: `${into?.repo ?? 'The repository'} changed on GitHub while publishing.`, // 29
      action: { label: 'Try again', busy: busy === 'publish', onClick: () => void publish() } }),
    'push-refused': e => { // 30
      const r = into ?? gh;
      return { title: `GitHub refused the update to ${e.extra.branch ?? 'the branch'}.`, detail: `GitHub said: ${e.message}`,
        links: r ? [{ href: `https://github.com/${r.owner}/${r.repo}/settings/branches`, label: 'Open branch settings' }] : undefined };
    },
  };
  const noticeFor = (e: GitError) => NOTICE[e.code]?.(e) ?? { title: "That didn't work.", detail: e.message };

  if (!s) {
    const n = error && noticeFor(error);
    return ( // owner 2026-10-21: the loading screen is the window's own rows in their loading state, not a lone "Loading…" row
      <Pane footer={<LoadingFooter />}>{!n ? (
        <Layers skeleton>
          <Layer skeleton name="GitHub" on={false} title="Push to GitHub" right={[{ type: 'toggle', value: false, labels: ['Off', 'On'] }]} />
          <Layer skeleton name="Deploy" title="Deploy to Cloudflare"><Prop label="Address" skeleton /></Layer>
        </Layers>
      ) : <Block><NoticeView notice={{ ...n,
        action: { label: 'Retry', onClick: () => { setError(null); refresh().catch(e => setError(parseGitError(e))); } } }} /></Block>}
      </Pane>
    );
  }
  const login = s.user?.login ?? '';
  if (chooser.c.listing !== false) return ( // Choose a repository (sub-view)
    <RepoList client={client} login={login} initial={chooser.c.listing} exclude={switching ? gh : null} noticeFor={noticeFor}
      onBack={() => chooser.patch({ listing: false })}
      onUse={p => chooser.patch({ listing: false, mode: 'existing', into: p, toNew: false, branch: '' })} /> // into 52: on the live branch
  );

  const onGitHub = isDestination(host) && host !== 'cloudflare';
  const ghBadge: StateBadge | null = !onGitHub || !linked || !s.user || !deploy || offLive ? null
    : state === 'success' ? { label: 'Live', variant: 'success' }
    : state === 'failure' ? { label: 'Build failed', variant: 'error' }
    : state === 'pending' ? { label: 'Building', variant: 'info' }
    // GitHub reports no build for this version: Netlify/Vercel wait for their connection; Pages builds only after our push.
    : destination(host).connectUrl ? { label: 'Waiting', variant: 'warning' }
    : justPushed ? { label: 'Building', variant: 'info' } : null;
  // What stays when Publish moves the site (cases 30/45, Cloudflare 46).
  const stays = current || !isDestination(host) ? null
    : host === 'cloudflare' ? 'Your Cloudflare site stays online.'
    : host === 'pages' ? 'GitHub Pages stays online.'
    : `${destination(host).title} keeps building the repository.`;

  const info = destination(pick);
  const signedIn = !!s.user;
  const main = deploy?.defaultBranch ?? null;
  const site = deploy?.liveBranch ?? null;
  const ours = pick === 'pages' && !s.pagesWorkflow;
  const ref = choosing ? (signedIn ? chosenRef(chooser.c, login) : null) : gh;
  const liveUrl = live ? deploy?.liveUrl ?? null : null;
  const predicted = pick === 'pages' && ref ? pagesAddress(ref.owner, ref.repo) : null; // GitHub Pages' address is known up front
  // The site's address as a row (owner 2026-11-30): a globe, the state in words over the address
  const up = live && state === 'success';
  const address = liveUrl ? <SiteRow title="Live at" address={bare(liveUrl)} href={liveUrl} live />
    : live && state === 'success' && deploy?.url && pick !== 'pages' // case 28: the host reports success, no address known
      ? <SiteRow title={`Live on ${info.title}`} address="View deploy" href={deploy.url} live />
    : live && predicted ? <SiteRow title={up ? 'Live at' : 'Will be at'} address={predicted} href={`https://${predicted}`} live={up} />
    : <SiteRow title="Will be at" address={predicted ?? (live ? 'its address after the first build' : `a free address on ${info.free}`)} />;
  const workflow = pick === 'pages' ? (choosing ? into?.pagesWorkflow : s.pagesWorkflow) ?? null : null; // into 37: the repo's own
  const pr = gh && main && s.branch !== main ? `https://github.com/${gh.owner}/${gh.repo}/compare/${main}...${s.branch}?expand=1` : null; // E6/53
  // The site branch (B4, site ledger 1–8, 48): Starquix's own Pages workflow, always shown (owner 2026-10-20: "can't select
  // anything" when it hid) as a dropdown field (owner 2026-10-21: "why site branch has no chevron?"). Its menu lists the
  // default branch and the one you are on (only those can be published there), the shown one checked — re-pickable only while
  // GitHub refuses it. Pages never runs the site's own astro check (prepublish ledger 3), so the switch publishes without it.
  const blocked = !!deploy?.siteBlocked;
  const siteTo = busy?.startsWith('site:') ? busy.slice(5) : null;
  const toSite = (to: string) => { setSiteMenu(false); void run(`site:${to}`, async () => { await client.pagesBranch(to, stamp()); pushed(); }); };
  const toggleSiteMenu = () => setSiteMenu(o => !o);
  const siteRow = live && ours && site && main && (
    <Prop label="Site branch" value={short(site)} testId="site-branch" onOpen={busy || s.merging ? undefined : toggleSiteMenu}
      caption={siteTo ? `Switching to ${short(siteTo)}…` : blocked ? "GitHub won't deploy it yet" : null}
      icons={<Button ref={siteRef} variant="ghost" size="sm" iconOnly aria-label="Site branch options" title="Site branch options"
        disabled={!!busy || s.merging} icon={<ChevronDownIcon className="w-4 h-4" />} onClick={toggleSiteMenu} />} />
  );
  // GitHub has versions the project doesn't (cases 34/61/62): the status says so (fetched on open; a refused push fetches),
  // so it is GitHub's item — one line in ink (not a dimmed label), its action 4px under it (owner 2026-12-01), the gating
  // primary (Law 5): Publish waits. Get latest's conflicts open a merge (s.merging).
  const ghLine = (text: string, action: ReactNode) => <div className="flex flex-col items-start gap-1"><span className="text-xs text-text">{text}</span>{action}</div>;
  const newer = s.merging ? ghLine('Some files changed both here and on GitHub',
      <Button variant="primary" size="md" label="Resolve in Versions" onClick={onOpenVersions} />)
    : linked && !switching && s.behind > 0 ? ghLine(`GitHub has ${s.behind} newer version${s.behind === 1 ? '' : 's'}`,
      <Button variant="primary" size="md" label="Get latest" loading={busy === 'pull'} disabled={!!busy} onClick={() => void run('pull', client.pull)} />)
    : null;
  const notice = error && noticeFor(error);
  const unpublished = s.changed > 0 || s.ahead > 0 || s.pagesStale; // case 48: a stale Pages setup is repaired by publishing
  const ghHost = pick === 'cloudflare' ? null : pick; // Cloudflare links a repository the Back up way: no host
  const ready = signedIn && (!choosing || chooserReady(chooser.c, ghHost)) && !newer; // Law 5: Get latest first, Publish waits
  const ghNote = (choosing && chooserNote(chooser.c, ghHost)) || (switching && gh ? `${gh.owner}/${gh.repo} stays on GitHub as it is.` : null); // R3
  const status = checking ? 'Checking the site…' : busy === 'publish' ? 'Pushing to GitHub…' : ghNote || (live ? (unpublished ? 'Unpublished changes' : 'Everything is published') : stays);
  const close = (fn: () => void) => () => { setRepoMenu(false); fn(); };
  const toggleRepoMenu = () => setRepoMenu(o => !o);
  const locked = !!busy || cfBusy;
  const cancelSwitch = () => { reset(); setError(null); };

  /** Push to GitHub (the toggle): on → Log in, then the repository; off → only Cloudflare publishes without GitHub, and a
   *  linked repository is disconnected at once (R9: it stays on GitHub; turning this on connects it again). */
  const pushToGitHub = (on: boolean) => {
    setError(null); setTypeErrors(null); setPendingSwitch(null); setGhWanted(on); setProgress({});
    if (on) return;
    reset();
    setPick('cloudflare');
    if (linked) void run('disconnect', client.disconnect);
  };
  const choose = (d: Destination) => { setPick(d); setError(null); setTypeErrors(null); setSwitching(false); setProgress({}); if (d !== 'cloudflare') setGhWanted(true); };
  /** The Branch dropdown = the branch you're on (what Publish pushes): unsaved changes ask first, as in Versions. */
  const switchTo = (b: string) => {
    if (b === s.branch) return;
    if (s.changed) setPendingSwitch(b); else switchBranch(() => client.switchBranch(b));
  };
  /** Another branch's build is not the one this window pushed: it is never counted and never shows the first-publish note. */
  const switchBranch = (op: () => Promise<unknown>) => { awaitingBuild.current = false; void run('switch', op); };
  const confirm = pendingSwitch ? (
    <SwitchConfirm client={client} changed={s.changed} to={pendingSwitch} size="lg" cancel={<Cancel onClick={() => setPendingSwitch(null)} />}
      onSwitch={op => { setPendingSwitch(null); switchBranch(op); }} />
  ) : null;

  const options = [...new Set([s.branch, ...branches])].map(b => ({ value: b, label: short(b) }));
  const builds = pick !== 'cloudflare' && live && !ours && offLive ? `${info.title} builds ${deploy?.liveBranch}` : null; // the live site follows another branch
  const repository = linked && !switching && ( // signed out too: the repository is known here (43)
      <InputGroup layout="dual" gap={2}>
        <Prop label="Repository" value={gh ? `${gh.owner}/${gh.repo}` : s.remote} onOpen={locked || s.merging ? undefined : toggleRepoMenu}
          icons={<Button ref={menuRef} variant="ghost" size="sm" iconOnly aria-label="Repository options" title="Repository options"
            disabled={locked || s.merging} icon={<ChevronDownIcon className="w-4 h-4" />} onClick={toggleRepoMenu} />} />
        <Labeled label="Branch" caption={builds}>
          <Field as="select" size="lg" value={s.branch} onChange={switchTo} options={options} aria-label="Branch" disabled={locked || s.merging} />
        </Labeled>
      </InputGroup>
  );
  // Owner 2026-11-29: the account is the layer's subline — "Logged in as oleg", Log out on hover; logged out, Log in (the
  // window's gating primary) is the first item.
  const ghAccount = signedIn && <LoggedIn name={login} busy={locked} onLogOut={() => void run('signOut', client.signOut)} />;
  const github = ghOn && (<>
    {!signedIn && <GitHubSignIn labeled label={null} client={client} onSignedIn={() => void refresh()} />}
    {signedIn && choosing
      ? <RepoRows client={client} chooser={chooser} login={login} branch={s.branch} host={ghHost} exclude={switching ? gh : null} disabled={locked}
          noticeFor={noticeFor} onUseHost={h => { if (isDestination(h)) choose(h); }} />
      : repository}
  </>);
  // The circles (owner 2026-11-30): spinning while their step runs, filled with a check once it went out.
  const ghStep: StepState = progress.github ?? (linked ? 'done' : 'idle');
  // The Deploy circle shows the site's state (owner 2026-11-30: "circle only"): Live = done, Building / Going live = running,
  // Build failed = failed, else (Waiting, Offline, nothing yet) dimmed; the words are its name and tooltip.
  const hostState = pick !== host ? null : host === 'cloudflare' ? cfBadge : ghBadge;
  const STATE_STEP: Record<string, StepState> = { Live: 'done', Building: 'running', 'Going live': 'running', 'Build failed': 'failed' };
  const deployStep = (cf: 'running' | 'failed' | null): StepState => progress.deploy ?? cf ?? (hostState && STATE_STEP[hostState.label]) ?? 'idle';
  const layers = (items: ReactNode, account?: ReactNode, cf: 'running' | 'failed' | null = null) => (
    <Layers>
      <Layer name="GitHub" on={ghOn} step={ghStep} title="Push to GitHub" account={ghOn ? ghAccount : RECOMMENDED}
        right={[{ type: 'toggle', value: ghOn, onChange: pushToGitHub, labels: ['Off', 'On'], 'aria-label': 'Push to GitHub', disabled: locked || s.merging }]}>
        {github}
        {newer}
        {pick === 'cloudflare' && notice && <NoticeView notice={notice} />}
      </Layer>
      <Layer name={info.title} step={deployStep(cf)} stateLabel={hostState?.label} title={ghOn ? 'Then deploy to' : 'Deploy to'} account={account}
        control={<Field as="select" size="lg" value={pick} onChange={v => choose(v as Destination)} aria-label="Deploy to" disabled={locked}
          options={DESTINATIONS.map(d => ({ value: d.value, label: d.title }))} />}>
        {items}
      </Layer>
      <Menu isOpen={repoMenu} onClose={() => setRepoMenu(false)} triggerRef={menuRef} placement="bottom-end">
        {gh && <MenuItem label="Open on GitHub" onSelect={close(() => open(`https://github.com/${gh.owner}/${gh.repo}`))} />}
        {pr && <MenuItem label="Open pull request" onSelect={close(() => open(pr))} />}
        <MenuItem label="Use another repository" onSelect={close(() => { setError(null); setTypeErrors(null); chooser.reset(); setSwitching(true); })} />
      </Menu>
    </Layers>
  );

  if (pick === 'cloudflare') {
    /** With GitHub on, a Cloudflare publish pushes too: a repository still to choose is linked first (it saves and pushes —
     *  Back up's way, no host), a linked one gets the uploaded version pushed after the upload. */
    const step: GitHubStep | null = !ghOn ? null : {
      ready, due: choosing || s.ahead > 0, note: ghNote, cancel: switching ? cancelSwitch : undefined, confirm,
      // "Try again" (moved) belongs to the GitHub hosts' publish: here Publish is the retry
      noticeFor: e => (e.code === 'moved' ? { ...noticeFor(e), action: undefined } : noticeFor(e)),
      // GitHub first, then Cloudflare (owner 2026-11-30: the circles' order): a repository still to choose is linked (it saves
      // and pushes), a linked one gets the edits saved as a version and pushed; then the upload.
      publish: async upload => {
        setProgress({ github: 'running', deploy: 'idle' }); // Deploy waits its turn, dimmed
        try {
          if (choosing) {
            if (!(await linkFirst(null))) { setProgress({}); return false; }
            reset();
          } else {
            if (s.changed) await client.save(stamp());
            await client.push();
          }
        } catch (e) { setProgress({ github: 'failed' }); if (newerError(parseGitError(e))) return false; throw e; } // GitHub's layer says so
        setProgress({ github: 'done', deploy: 'running' });
        try { await upload(); } catch (e) { setProgress({ github: 'done', deploy: 'failed' }); throw e; }
        setProgress({ github: 'done', deploy: 'done' });
        return true;
      },
    };
    return (
      <CloudflarePublish client={client} status={s} projectName={projectName} check={check} layers={layers} current={host === 'cloudflare'}
        stays={stays} github={step} onBadge={setCfBadge} onChanged={() => void refresh().catch(() => {})} onBusy={setCfBusy} />
    );
  }

  return (<>
    <Pane footer={confirm || (<>
      <Status working={checking || busy === 'publish'}>{status}</Status>
      {live && signedIn && !polling && !settled && !offLive && (
        <Button variant="ghost" size="lg" label="Check again" disabled={!!busy} onClick={() => { watch(); void refresh().catch(() => {}); }} />
      )}
      {typeErrors && <Button variant="ghost" size="lg" label="Publish anyway" disabled={!!busy} onClick={() => void publish(true)} />}
      {/* R2: while switching repositories, Cancel keeps the repo; otherwise it closes the window */}
      {switching && <Cancel disabled={!!busy} onClick={cancelSwitch} />}{/* only to cancel a repository switch: the ✕ closes the window */}
      <Button variant="primary" size="lg" label={choosing ? chooserLabel(chooser.c, pick) : current ? 'Publish' : `Publish to ${info.title}`}
        loading={busy === 'publish'} disabled={!!busy || !ready || (live && !switching && !unpublished)} onClick={() => void publish()} />
    </>)}>
      {layers(<>
        {live && state === 'none' && info.connectUrl && gh && ( // 26/27: connect the repository once on the host (its account: first)
          <Prop label={info.title} caption="Not connected yet" tooltip={`On ${info.title}, choose GitHub, then pick ${gh.owner}/${gh.repo}. Build settings are detected.`}
            actions={<Button variant="outline" size="md" label="Connect" onClick={() => open(info.connectUrl!)} />} />
        )}
        {address}
        {workflow && <Prop label="Workflow" value={workflow} tooltip="The repository's own workflow publishes it." />}
        {siteRow}
        {note && <FirstPublishNote />}
        <Notices flush>
          {typeErrors && <TypeErrors check={typeErrors} />}
          {live && state === 'failure' && ( // 21
            <NoticeView notice={{ title: 'The last build failed.', detail: pick === 'pages' ? 'GitHub Pages keeps the last good version online.' : undefined,
              links: deploy?.url ? [{ href: deploy.url, label: 'Build log' }] : undefined }} />
          )}
          {live && pick === 'pages' && state === 'none' && !offLive && pushedAt !== null && now - pushedAt > SILENT_MS && gh && ( // 22
            <NoticeView notice={{ title: "GitHub hasn't started the build yet.", links: [{ href: `https://github.com/${gh.owner}/${gh.repo}/actions`, label: 'Open Actions' }] }} />
          )}
          {notice && <NoticeView notice={notice} />}
        </Notices>
      </>)}
      {siteRow && (
        <Menu isOpen={siteMenu} onClose={() => setSiteMenu(false)} triggerRef={siteRef} placement="bottom-end">
          {[...new Set([main!, s.branch, site!])].map(b => (
            <MenuItem key={b} label={short(b)} title={b} selected={b === site} onSelect={() => toSite(b)}
              caption={b === main ? 'The default branch' : b === s.branch ? "The branch you're on" : undefined}
              disabled={!(b === main || b === s.branch) || (b === site && !blocked)} />
          ))}
        </Menu>
      )}
    </Pane>
  </>);
}
