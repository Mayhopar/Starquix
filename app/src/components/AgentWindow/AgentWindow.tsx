/** Agent setup (PROTOTYPE, owner 2026-11-30, experiment/agent-tab): its own window from the footer's Settings bar. A wizard
 *  of every real step a customer takes — nothing done behind their back, every outside page opened from here — so the
 *  owner can feel the whole setup and improve it. One switch above everything (off: every step dashed, nothing asked).
 *  Steps, one at a time, each with its own button (the window's one live primary):
 *   1 Cloudflare log in · 2 a Telegram bot from @BotFather · 3 the site on GitHub · 4 install Agent (upload, connect the
 *   bot; publishes the site first if it never was) · 5 Allow access (GitHub creates Agent's app, then installs it) ·
 *   6 Cloudflare builds the site from GitHub (the owner connects it on Cloudflare) · 7 Open Telegram (Start = owner).
 *  The client switch ("Allow client to ask Agent for changes") comes back once clients pair through the bot (plan M4.6). */
import { useEffect, useState, type ReactNode } from 'react';
import { dash } from '@/components/DeployModal/CloudflareDomain';
import { Badge, Button, Field, Labeled, type RowSlotSpec } from '@/components/ui';
import { parseGitError, type CloudflareStatus, type GitClient, type GitError, type GitErrorCode, type GitStatus } from '@/services/git/gitClient';
import { Layer, Layers, LoggedIn, NoticeView, open, Pane, Prop, slug, Status, unexpectedNotice, Window, type Notice, type StepState } from '@/components/DeployModal/publishParts';
import { GitHubSignIn } from '@/components/VersionPanel/GitHubSignIn';
import headerImage from '@/assets/images/windows/agent.webp';

const STEPS = ['cloudflare', 'telegram', 'github', 'install', 'access', 'builds', 'start'] as const;
type Step = typeof STEPS[number];
/** The shape @BotFather hands out: the bot's id, a colon, its secret (a looser match only asks Telegram less often). */
const TOKEN = /^\d{6,}:[\w-]{30,}$/;
type Site = { id: string; account: string; worker: string; repo: string; liveUrl: string };
/** shortcut: per-project state in localStorage (the token only while it's typed; the installed bot's copy is in agent.bin). */
interface Saved { on: boolean; token: string; bot?: { token: string; name: string | null }; site?: Site; opened?: boolean; cloudflareOpened?: boolean; kicked?: boolean;
  /** Cloudflare built the live site once: stays done, since an app Publish uploads it without a build stamp. */
  built?: boolean;
  /** Clients may ask too (their drafts come to the owner with Publish / Discard); `invite` = the link to send one. */
  clients?: boolean; invite?: string | null }
const OFF: Saved = { on: false, token: '' };
const key = (projectId: string) => `sq-agent-setup:${projectId}`; // setup v2: a fresh start after the one-form prototype
const load = (projectId: string): Saved => {
  try { return { ...OFF, ...JSON.parse(localStorage.getItem(key(projectId)) ?? '{}') }; } catch { return OFF; }
};
const toggle = (value: boolean, label: string, onChange: (v: boolean) => void): RowSlotSpec =>
  ({ type: 'toggle', value, onChange, labels: ['Off', 'On'], 'aria-label': label });
const dim = (text: ReactNode) => <span className="text-text-secondary">{text}</span>;
/** What to do on the outside page, one short line each (a step's caption is one line and would cut it off). */
const howTo = (lines: ReactNode[]) => (
  <ol className="list-decimal pl-4 space-y-1 text-xs text-text-secondary">{lines.map((l, i) => <li key={i}>{l}</li>)}</ol>
);
const b = (text: string) => <span className="text-text">{text}</span>;
/** Codes whose message main writes for people. Any other code's is raw (an HTTP status, Telegram's or the bot's own
 *  words, an exception) and gets plain copy, as in Publish (owner 2026-12-13). */
const PLAIN = new Set<GitErrorCode>(['invalid', 'not-configured', 'offline', 'rate-limited', 'cloudflare-signed-out', 'no-account', 'not-answering']);

/** Opening the project brings in what Agent published (its edits land on GitHub, not in this folder), and so does coming
 *  back to the window. Only when this copy has nothing of its own: no unsaved changes, nothing unpushed — otherwise the
 *  Versions panel's Pull stays the way (it handles merges). With Agent on, opening it also puts this app's bot on
 *  Cloudflare when the installed one is older (owner 2026-12-01: fixes never reached an existing install). */
export function useAgentPull(client: GitClient | undefined, projectId: string) {
  useEffect(() => {
    if (!client || !load(projectId).site) return;
    if (load(projectId).on) void client.agentUpdate().catch(() => {}); // offline or signed out: the window tries again
    let running = false;
    const pull = async () => {
      if (running) return; running = true;
      try {
        const { ahead, behind } = await client.refresh();
        if (behind && !ahead && !(await client.status()).changed) await client.pull();
      } catch { /* offline or signed out: Versions still offers Pull */ } finally { running = false; }
    };
    void pull();
    window.addEventListener('focus', pull);
    return () => window.removeEventListener('focus', pull);
  }, [client, projectId]);
}

export function AgentWindow({ isOpen, onClose, client, projectId, projectName }: {
  isOpen: boolean; onClose: () => void; client: GitClient; projectId: string; projectName: string;
}) {
  const [saved, setSaved] = useState(() => load(projectId));
  const [cf, setCf] = useState<CloudflareStatus | null>(null);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [agent, setAgent] = useState<{ bot: string; link: string | null } | null>(null);
  const [busy, setBusy] = useState<{ step: Step; status: string } | null>(null);
  const [error, setError] = useState<{ step: Step; e: GitError } | null>(null);
  const [waitingGitHub, setWaitingGitHub] = useState(false);
  const [copied, setCopied] = useState(false);
  const update = (patch: Partial<Saved>) => setSaved(s => ({ ...s, ...patch }));
  useEffect(() => { localStorage.setItem(key(projectId), JSON.stringify(saved)); }, [projectId, saved]);
  const readCf = () => client.cloudflareStatus().then(setCf, () => setCf(null));
  const readGit = () => client.status().then(setGit, () => setGit(null));
  useEffect(() => {
    if (!isOpen) return;
    setError(null); // the window stays mounted: an earlier try's failure must not greet the next opening
    void readCf(); void readGit(); void client.agentStatus().then(setAgent, () => setAgent(null));
  }, [isOpen, client]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // a read that failed (owner 2026-12-01: right after the app started) is asked again, never a window without a way on
    if (!isOpen || (cf && git)) return;
    const t = setInterval(() => { if (!cf) void readCf(); if (!git) void readGit(); }, 5000);
    return () => clearInterval(t);
  }, [isOpen, cf, git]); // eslint-disable-line react-hooks/exhaustive-deps

  const { on, site } = saved;
  const token = saved.token.trim();
  /** The bot's username; null = Telegram refused this token; undefined = not checked (yet). */
  const bot = saved.bot?.token === token ? saved.bot.name : undefined;
  useEffect(() => { // ask Telegram who this token is, once per token
    if (!isOpen || !TOKEN.test(token) || bot !== undefined) return;
    const abort = new AbortController();
    // shortcut: a quick check in the renderer (Telegram allows any origin); Install asks again in desktop main
    fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: abort.signal })
      .then(r => r.json())
      .then((b: { result?: { username: string } }) => update({ bot: { token, name: b.result?.username ?? null } }))
      .catch(() => {}); // offline or replaced: stays unchecked
    return () => abort.abort();
  }, [token, isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const repo = git?.github ? `${git.github.owner}/${git.github.repo}` : null;
  const botName = bot ?? agent?.bot; // once installed, the bot is known without its token
  const done: Record<Step, boolean> = {
    cloudflare: !!cf?.connected, telegram: !!botName, github: !!git?.user && !!repo, install: !!agent?.link,
    access: !!site, builds: !!saved.built, start: !!saved.opened,
  };
  const current = STEPS.find(s => !done[s]) ?? null; // the one step that asks
  /** Waiting on someone else — GitHub's install, Cloudflare's build: the circle spins as while the step runs (owner 2026-12-01). */
  const waiting: Partial<Record<Step, boolean>> = { access: waitingGitHub, builds: !!saved.kicked };
  const step = (s: Step): StepState => (!on ? 'idle' : error?.step === s ? 'failed' : busy?.step === s ? 'running' : done[s] ? 'done' : waiting[s] ? 'running' : 'idle');
  const asks = (s: Step) => on && current === s;
  // A GitHub sign-in GitHub no longer accepts (revoked: 401): sign out, and the GitHub step asks again — as Publish does
  const noticeFor = (e: GitError): Notice => e.code === 'signed-out'
    ? { title: 'Sign in to GitHub again.', action: { label: 'Sign in again', onClick: () => void run('github', 'Signing out of GitHub…', async () => { await client.signOut(); await readGit(); }) } }
    : e.code === 'cloudflare' ? { title: "Cloudflare didn't accept this.", detail: 'Try again in a minute.' }
    : PLAIN.has(e.code) ? { title: e.message } : unexpectedNotice(e);
  const problem = (s: Step) => on && error?.step === s && <NoticeView notice={noticeFor(error.e)} />;

  /** Runs one step's work: its circle spins, a failure shows under it, and the step can be tried again. */
  const run = async (s: Step, status: string, work: () => Promise<unknown>) => {
    setError(null); setBusy({ step: s, status });
    try { await work(); } catch (e) { setError({ step: s, e: parseGitError(e) }); } finally { setBusy(null); }
  };
  const logIn = () => run('cloudflare', 'Logging in to Cloudflare…', async () => { await client.cloudflareConnect().catch(() => {}); await readCf(); });
  const createRepo = () => run('github', 'Creating the repository…', async () => { await client.publish(slug(projectName), true, 'Back up to GitHub'); await readGit(); });
  const install = () => run('install', 'Uploading Agent to Cloudflare…', async () => {
    const { bot: name } = await client.agentDeploy(token);
    setBusy({ step: 'install', status: 'Connecting your bot…' });
    const { link } = await client.agentConnect(git?.user?.name || git?.user?.login || 'Owner');
    setAgent({ bot: name, link });
  });
  useEffect(() => { // an installed Agent gets this app's bot when the one on Cloudflare is older: asked quietly, updated on its step
    if (!isOpen || !on || !agent?.link) return;
    void client.agentUpdate(true).then(({ outdated }) => { if (outdated) void run('install', 'Updating Agent…', () => client.agentUpdate()); }, () => {});
  }, [isOpen, on, !!agent?.link]); // eslint-disable-line react-hooks/exhaustive-deps
  const connectSite = () => run('access', 'Connecting this site…', async () => {
    if (!cf?.worker) { // Agent edits a published site: publish it once if it never was (per project, unlike Install)
      setBusy({ step: 'access', status: 'Publishing this site on Cloudflare…' });
      await client.cloudflarePublish(projectName, 'Publish for Agent'); await readCf();
    }
    update({ site: await client.agentSite(projectName), built: false });
  });
  // Always through GitHub, even when the bot remembers an older app: the owner sees and picks what Agent may change
  const allowAccess = () => run('access', 'Opening GitHub…', async () => { open((await client.agentGitHubStart()).url); setWaitingGitHub(true); });
  useEffect(() => { // Allow access: wait for GitHub to say the app is installed, then connect the site
    if (!isOpen || !on || !waitingGitHub) return;
    const t = setInterval(() => void client.agentGitHub().then(g => {
      if (g.installation) { setWaitingGitHub(false); void connectSite(); }
    }, () => {}), 3000);
    return () => clearInterval(t);
  }, [isOpen, on, waitingGitHub]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // Cloudflare builds: done once the live site carries a build's commit
    if (!isOpen || !on || !site || saved.built) return;
    const check = () => void client.agentBuilt(site.liveUrl).then(r => { if (r.commit) update({ built: true }); }, () => {});
    check(); const t = setInterval(check, 10_000);
    return () => clearInterval(t);
  }, [isOpen, on, site, saved.built]); // eslint-disable-line react-hooks/exhaustive-deps
  const setClients = (v: boolean) => run('start', v ? 'Making a link for your client…' : 'Turning clients off…', async () => {
    const r = await client.agentSite(projectName, v); update({ clients: v, invite: r.invite });
  });
  const copyInvite = () => void navigator.clipboard?.writeText(saved.invite ?? '').then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {});
  const openTelegram = () => { open(saved.opened || !agent?.link ? `https://t.me/${botName}` : agent.link); update({ opened: true }); };
  const primary = (label: string, onClick: () => void, s: Step) => (
    <div><Button variant="primary" size="md" label={label} loading={busy?.step === s} disabled={!!busy && busy.step !== s} onClick={onClick} /></div>
  );

  const status = !on ? null : busy ? <Status working>{busy.status}</Status>
    : waitingGitHub ? <Status working>Waiting for GitHub: Create, then Install…</Status>
    : current === 'builds' && saved.kicked ? <Status working>Waiting for Cloudflare's first build… You can close this window: every step is saved.</Status>
    : current === 'builds' && saved.cloudflareOpened ? <Status>Every step is saved: you can close this window and come back.</Status>
    : !current ? <Status>Agent is set up. Write to @{botName} in Telegram.</Status> : null;
  return (
    <Window isOpen={isOpen} onClose={onClose} title="Agent" closeButton image={headerImage} imagePosition="center 65%" control={toggle(on, 'Agent for this site', v => update({ on: v }))}>
      <Pane footer={status ?? undefined}>
        <Layers>
          <Layer name="Cloudflare" on={on} step={step('cloudflare')} title="Cloudflare"
            account={cf?.connected ? <LoggedIn name={cf.account?.name ?? 'Cloudflare'} onLogOut={() => void client.cloudflareDisconnect().finally(readCf)} /> : undefined}
            caption={asks('cloudflare') ? 'Agent runs in your Cloudflare account: $5/month, paid to Cloudflare.' : undefined}>
            {asks('cloudflare') && cf && primary('Log in', logIn, 'cloudflare')}
            {problem('cloudflare')}
          </Layer>

          <Layer name="Telegram" on={on} step={step('telegram')} title="Telegram bot" account={botName ? dim(`@${botName}`) : undefined}
            caption={asks('telegram') ? 'Agent talks to you through your own Telegram bot.' : undefined}>
            {asks('telegram') && howTo([<>In BotFather, send {b('/newbot')}.</>, 'Pick a name, then a username ending in “bot”.', 'Copy the token it sends and paste it below.'])}
            {asks('telegram') && <div><Button variant="outline" size="md" label="Open BotFather" onClick={() => open('https://t.me/BotFather')} /></div>}
            {asks('telegram') && (
              <Labeled label="Bot token" error={bot === null ? "That token didn't work. Copy it again from BotFather." : undefined}>
                <Field size="lg" type="password" value={saved.token} placeholder="Paste the token" aria-label="Bot token" error={bot === null}
                  onChange={v => update({ token: v })} trailing={bot ? <Badge variant="success">@{bot}</Badge> : undefined} />
              </Labeled>
            )}
          </Layer>

          <Layer name="GitHub" on={on} step={step('github')} title="GitHub"
            account={repo ? dim(repo) : git?.user ? <LoggedIn name={git.user.login} onLogOut={() => void client.signOut().finally(readGit)} /> : undefined}
            caption={asks('github') ? (git?.user ? 'Agent changes the site through its repository. This site has none yet.' : 'Agent changes the site through GitHub.') : undefined}>
            {asks('github') && git && !git.user && <GitHubSignIn labeled label={null} client={client} onSignedIn={() => void readGit()} />}
            {asks('github') && git?.user && primary(`Create private repository ${slug(projectName)}`, createRepo, 'github')}
            {problem('github')}
          </Layer>

          <Layer name="Install" on={on} step={step('install')} title="Install Agent"
            caption={asks('install') ? 'Uploads Agent to your Cloudflare and connects your bot to it.' : undefined}>
            {asks('install') && primary('Install', install, 'install')}
            {problem('install')}
          </Layer>

          <Layer name="Access" on={on} step={step('access')} title="Agent's access to GitHub" account={site ? dim(site.repo) : undefined}
            caption={asks('access') ? 'Agent gets its own GitHub app, allowed on this repository only.' : undefined}>
            {asks('access') && howTo([<>On GitHub, click {b('Create GitHub App')}.</>, <>Choose {b('Only select repositories')} → {b(repo ?? 'this repository')}.</>, <>Click {b('Install')}. Starquix notices by itself.</>])}
            {asks('access') && primary(waitingGitHub ? 'Open GitHub again' : 'Allow access', allowAccess, 'access')}
            {problem('access')}
          </Layer>

          <Layer name="Builds" on={on} step={step('builds')} title="Cloudflare builds from GitHub"
            caption={asks('builds') ? 'Cloudflare builds every change Agent makes, so you get a preview first.' : undefined}>
            {/* As Cloudflare's Connect form reads (seen 2026-12-01): it fills in the branch, the three commands and ticks Enable Preview builds */}
            {asks('builds') && site && howTo([
              <>In Cloudflare, scroll to {b('Builds')} and click {b('Connect')} next to {b('Git repository')}.</>,
              <>{b('Git account')}: {b(site.repo.split('/')[0])}. Not there? Pick {b('New GitHub connection')}.</>,
              <>{b('Repository')}: {b(site.repo.split('/')[1])}. Not there? {b('Let Cloudflare see it')} below, add {b(site.repo.split('/')[1])}, Save, then reload Cloudflare and click {b('Connect')} again.</>,
              <>Leave the rest as Cloudflare fills it in ({b('Enable Preview builds')} stays ticked) and click {b('Connect')}.</>,
              <>Back here, click {b("I've connected it")}: Starquix starts the first build.</>])}
            {asks('builds') && site && (saved.cloudflareOpened ? (
              <div className="flex gap-2">
                <Button variant="primary" size="md" label={saved.kicked ? 'Start the build again' : "I've connected it"} loading={busy?.step === 'builds'} disabled={!!busy}
                  onClick={() => void run('builds', "Starting Cloudflare's first build…", async () => { await client.agentKick(); update({ kicked: true }); })} />
                <Button variant="outline" size="md" label="Open Cloudflare again" onClick={() => open(dash(site.account, `workers/services/view/${site.worker}/production/settings`))} />
                <Button variant="outline" size="md" label="Let Cloudflare see it" onClick={() => open('https://github.com/settings/installations')} />
              </div>
            ) : primary('Open Cloudflare', () => {
              open(dash(site.account, `workers/services/view/${site.worker}/production/settings`)); update({ cloudflareOpened: true });
            }, 'builds'))}
            {problem('builds')}
          </Layer>

          <Layer name="Start" on={on} step={step('start')} title="Start in Telegram"
            caption={asks('start') ? 'Press Start in Telegram: that makes you the owner.' : undefined}>
            {asks('start') && primary('Open Telegram', openTelegram, 'start')}
          </Layer>

          {!current && (
            <Layer name="Client" on={on && !!saved.clients} title="Allow client to ask Agent for changes"
              right={on ? [toggle(!!saved.clients, 'Allow client to ask Agent for changes', v => void setClients(v))] : undefined}
              caption={on && saved.clients ? 'Their changes come to you in Telegram: nothing goes live until you tap Publish.' : undefined}>
              {on && saved.clients && saved.invite && (
                <Prop label="Send this link to your client" value={saved.invite} caption="It works once: your client opens it in Telegram and presses Start."
                  actions={<Button variant="outline" size="md" label={copied ? 'Copied' : 'Copy'} onClick={copyInvite} />} />
              )}
              {problem('start')}
            </Layer>
          )}

        </Layers>
      </Pane>
    </Window>
  );
}
