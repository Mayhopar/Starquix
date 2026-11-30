/** Agent setup (PROTOTYPE, owner 2026-11-30, experiment/agent-tab): its own window from the footer's Settings bar. A wizard
 *  of every real step a customer takes — nothing done behind their back, every outside page opened from here — so the
 *  owner can feel the whole setup and improve it. One switch above everything (off: every step dashed, nothing asked).
 *  Steps, one at a time, each with its own button (the window's one live primary):
 *   1 Cloudflare log in · 2 the chat app: a Telegram bot from @BotFather, or Slack · 3 the site on GitHub · 4 install Agent
 *   (upload, connect the Telegram bot) · on Slack, its app (made from Agent's manifest link, so after Install; two values
 *   pasted) · 5 Allow access (GitHub creates Agent's app, then installs it; publishes the site first if it never was) ·
 *   6 Cloudflare builds the site from GitHub (the owner connects it on Cloudflare) · 7 Telegram's Start, or the owner's
 *   code sent to Agent in Slack (that makes them the owner).
 *  The client switch ("Allow client to ask Agent for changes") comes back once clients pair through the bot (plan M4.6). */
import { useEffect, useState, type ReactNode } from 'react';
import { dash } from '@/components/DeployModal/CloudflareDomain';
import { Badge, Button, Field, Labeled, OperationNotice, type RowSlotSpec } from '@/components/ui';
import { parseGitError, type AgentStatus, type CloudflareStatus, type GitClient, type GitStatus } from '@/services/git/gitClient';
import { Layer, Layers, LoggedIn, open, Pane, Prop, slug, Status, Window, type StepState } from '@/components/DeployModal/publishParts';
import { GitHubSignIn } from '@/components/VersionPanel/GitHubSignIn';

type ChatApp = 'telegram' | 'slack';
type Step = 'cloudflare' | 'chat' | 'github' | 'install' | 'slack' | 'access' | 'builds' | 'start';
const STEPS: Record<ChatApp, Step[]> = {
  telegram: ['cloudflare', 'chat', 'github', 'install', 'access', 'builds', 'start'],
  slack: ['cloudflare', 'chat', 'github', 'install', 'slack', 'access', 'builds', 'start'], // Slack's app needs Agent's address
};
/** The shape @BotFather hands out: the bot's id, a colon, its secret (a looser match only asks Telegram less often). */
const TOKEN = /^\d{6,}:[\w-]{30,}$/;
type Site = { id: string; account: string; worker: string; repo: string; liveUrl: string };
/** shortcut: per-project state in localStorage (the token only while it's typed; the installed bot's copy is in agent.bin). */
interface Saved { on: boolean; chat?: ChatApp; token: string; bot?: { token: string; name: string | null }; site?: Site; opened?: boolean;
  cloudflareOpened?: boolean; kicked?: boolean; slackOpened?: boolean;
  /** Clients may ask too (their drafts come to the owner with Publish / Discard); `invite` = the link (Telegram) or the code
   *  (Slack: the client sends it to Agent) to send one. */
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

/** Opening the project brings in what Agent published (its edits land on GitHub, not in this folder), and so does coming
 *  back to the window. Only when this copy has nothing of its own: no unsaved changes, nothing unpushed — otherwise the
 *  Versions panel's Pull stays the way (it handles merges). */
export function useAgentPull(client: GitClient | undefined, projectId: string) {
  useEffect(() => {
    if (!client || !load(projectId).site) return;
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
  const [agent, setAgent] = useState<AgentStatus | null>(null);
  const [slackToken, setSlackToken] = useState(''); // Slack's two values: only while typed (Agent keeps them)
  const [slackSecret, setSlackSecret] = useState('');
  const [built, setBuilt] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ step: Step; status: string } | null>(null);
  const [error, setError] = useState<{ step: Step; message: string } | null>(null);
  const [waitingGitHub, setWaitingGitHub] = useState(false);
  const [copied, setCopied] = useState(false);
  const update = (patch: Partial<Saved>) => setSaved(s => ({ ...s, ...patch }));
  useEffect(() => { localStorage.setItem(key(projectId), JSON.stringify(saved)); }, [projectId, saved]);
  const readCf = () => client.cloudflareStatus().then(setCf, () => setCf(null));
  const readGit = () => client.status().then(setGit, () => setGit(null));
  useEffect(() => {
    if (!isOpen) return;
    void readCf(); void readGit(); void client.agentStatus().then(setAgent, () => setAgent(null));
  }, [isOpen, client]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const app = saved.chat ?? 'telegram'; const onSlack = app === 'slack';
  const ownerName = git?.user?.name || git?.user?.login || 'Owner';
  const done: Record<Step, boolean> = {
    cloudflare: !!cf?.connected, chat: onSlack || !!botName, github: !!git?.user && !!repo, install: onSlack ? !!agent : !!agent?.link,
    slack: !!agent?.slack, access: !!site, builds: !!built, start: !!saved.opened,
  };
  const current = STEPS[app].find(s => !done[s]) ?? null; // the one step that asks
  const step = (s: Step): StepState => (!on ? 'idle' : error?.step === s ? 'failed' : done[s] ? 'done' : busy?.step === s ? 'running' : 'idle');
  const asks = (s: Step) => on && current === s;
  const problem = (s: Step) => on && error?.step === s && <OperationNotice title={error.message} />;

  /** Runs one step's work: its circle spins, a failure shows under it, and the step can be tried again. */
  const run = async (s: Step, status: string, work: () => Promise<unknown>) => {
    setError(null); setBusy({ step: s, status });
    try { await work(); } catch (e) { setError({ step: s, message: parseGitError(e).message }); } finally { setBusy(null); }
  };
  const logIn = () => run('cloudflare', 'Logging in to Cloudflare…', async () => { await client.cloudflareConnect().catch(() => {}); await readCf(); });
  const createRepo = () => run('github', 'Creating the repository…', async () => { await client.publish(slug(projectName), true, 'Back up to GitHub'); await readGit(); });
  const install = () => run('install', 'Uploading Agent to Cloudflare…', async () => {
    if (onSlack) await client.agentDeploy(null, ownerName);
    else {
      await client.agentDeploy(token);
      setBusy({ step: 'install', status: 'Connecting your bot…' });
      await client.agentConnect(ownerName);
    }
    setAgent(await client.agentStatus());
  });
  const openSlackSetup = () => { open(`${agent?.url}/slack/setup`); update({ slackOpened: true }); };
  const connectSlack = () => run('slack', 'Connecting Slack…', async () => {
    await client.agentSlack(slackToken.trim(), slackSecret.trim(), ownerName);
    setAgent(await client.agentStatus());
  });
  useEffect(() => { // Start in Slack: done once Agent has the owner's code (they send it in Slack; nothing to click here)
    if (!isOpen || !on || !onSlack || current !== 'start') return;
    const check = () => void client.agentOwner().then(r => { if (r.owner?.app === 'slack') update({ opened: true }); }, () => {});
    check(); const t = setInterval(check, 3000);
    return () => clearInterval(t);
  }, [isOpen, on, onSlack, current]); // eslint-disable-line react-hooks/exhaustive-deps
  const connectSite = () => run('access', 'Connecting this site…', async () => {
    if (!cf?.worker) { // Agent edits a published site: publish it once if it never was (per project, unlike Install)
      setBusy({ step: 'access', status: 'Publishing this site on Cloudflare…' });
      await client.cloudflarePublish(projectName, 'Publish for Agent'); await readCf();
    }
    update({ site: await client.agentSite(projectName) });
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
    if (!isOpen || !on || !site || built) return;
    const check = () => void client.agentBuilt(site.liveUrl).then(r => setBuilt(r.commit), () => {});
    check(); const t = setInterval(check, 10_000);
    return () => clearInterval(t);
  }, [isOpen, on, site, built]); // eslint-disable-line react-hooks/exhaustive-deps
  const setClients = (v: boolean) => run('start', v ? 'Making a link for your client…' : 'Turning clients off…', async () => {
    const r = await client.agentSite(projectName, v); update({ clients: v, invite: onSlack ? r.code : r.invite });
  });
  const copy = (text: string) => void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {});
  const copyButton = (text: string) => <Button variant="outline" size="md" label={copied ? 'Copied' : 'Copy'} onClick={() => copy(text)} />;
  const openTelegram = () => { open(saved.opened || !agent?.link ? `https://t.me/${botName}` : agent.link); update({ opened: true }); };
  const primary = (label: string, onClick: () => void, s: Step) => (
    <div><Button variant="primary" size="md" label={label} loading={busy?.step === s} disabled={!!busy && busy.step !== s} onClick={onClick} /></div>
  );

  const status = !on ? null : busy ? <Status working>{busy.status}</Status>
    : waitingGitHub ? <Status working>Waiting for GitHub: Create, then Install…</Status>
    : current === 'builds' && saved.kicked ? <Status working>Waiting for Cloudflare's first build… You can close this window: every step is saved.</Status>
    : current === 'builds' && saved.cloudflareOpened ? <Status>Every step is saved: you can close this window and come back.</Status>
    : current === 'start' && onSlack ? <Status working>Waiting for your code in Slack…</Status>
    : !current ? <Status>Agent is set up. {onSlack ? 'Write to Agent in Slack.' : `Write to @${botName} in Telegram.`}</Status> : null;
  return (
    <Window isOpen={isOpen} onClose={onClose} title="Agent" closeButton control={toggle(on, 'Agent for this site', v => update({ on: v }))}>
      <Pane footer={status ?? undefined}>
        <Layers>
          <Layer name="Cloudflare" on={on} step={step('cloudflare')} title="Cloudflare"
            account={cf?.connected ? <LoggedIn name={cf.account?.name ?? 'Cloudflare'} onLogOut={() => void client.cloudflareDisconnect().finally(readCf)} /> : undefined}
            caption={asks('cloudflare') ? 'Agent runs in your Cloudflare account: $5/month, paid to Cloudflare.' : undefined}>
            {asks('cloudflare') && cf && primary('Log in', logIn, 'cloudflare')}
            {problem('cloudflare')}
          </Layer>

          <Layer name="Chat" on={on} step={step('chat')} title="Talks on" account={!onSlack && botName ? dim(`@${botName}`) : undefined}
            control={<Field as="select" size="lg" value={app} onChange={v => update({ chat: v as ChatApp })} aria-label="Chat app" disabled={!on || !!busy}
              options={[{ value: 'telegram', label: 'Telegram' }, { value: 'slack', label: 'Slack' }]} />}
            caption={asks('chat') ? 'Agent talks to you through your own Telegram bot.' : undefined}>
            {asks('chat') && howTo([<>In BotFather, send {b('/newbot')}.</>, 'Pick a name, then a username ending in “bot”.', 'Copy the token it sends and paste it below.'])}
            {asks('chat') && <div><Button variant="outline" size="md" label="Open BotFather" onClick={() => open('https://t.me/BotFather')} /></div>}
            {asks('chat') && (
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

          {onSlack && (
            <Layer name="Slack" on={on} step={step('slack')} title="Slack app" account={agent?.slack ? dim(agent.slack.team) : undefined}
              caption={asks('slack') ? 'Agent gets its own app in your Slack. Clients reach it as guests or in a shared channel.' : undefined}>
              {asks('slack') && howTo([
                <>Click {b('Create the Slack app')}: Slack opens with everything filled in.</>,
                <>Pick your workspace, then {b('Next')} → {b('Create')}.</>,
                <>Click {b('Install to Workspace')}, then {b('Allow')}.</>,
                <>In {b('OAuth & Permissions')}, copy the {b('Bot User OAuth Token')} and paste it below.</>,
                <>In {b('Basic Information')}, show the {b('Signing Secret')}, copy it and paste it below.</>])}
              {asks('slack') && !saved.slackOpened && primary('Create the Slack app', openSlackSetup, 'slack')}
              {asks('slack') && saved.slackOpened && (<>
                <Labeled label="Bot User OAuth Token">
                  <Field size="lg" type="password" value={slackToken} placeholder="xoxb-…" aria-label="Bot User OAuth Token" onChange={setSlackToken} />
                </Labeled>
                <Labeled label="Signing Secret">
                  <Field size="lg" type="password" value={slackSecret} placeholder="Paste the Signing Secret" aria-label="Signing Secret" onChange={setSlackSecret} />
                </Labeled>
                <div className="flex gap-2">
                  <Button variant="primary" size="md" label="Connect" loading={busy?.step === 'slack'} disabled={!!busy || !slackToken.trim() || !slackSecret.trim()} onClick={() => void connectSlack()} />
                  <Button variant="outline" size="md" label="Open Slack again" onClick={openSlackSetup} />
                </div>
              </>)}
              {problem('slack')}
            </Layer>
          )}

          <Layer name="Access" on={on} step={step('access')} title="Agent's access to GitHub" account={site ? dim(site.repo) : undefined}
            caption={asks('access') ? 'Agent gets its own GitHub app, allowed on this repository only.' : undefined}>
            {asks('access') && howTo([<>On GitHub, click {b('Create GitHub App')}.</>, <>Choose {b('Only select repositories')} → {b(repo ?? 'this repository')}.</>, <>Click {b('Install')}. Starquix notices by itself.</>])}
            {asks('access') && primary(waitingGitHub ? 'Open GitHub again' : 'Allow access', allowAccess, 'access')}
            {problem('access')}
          </Layer>

          <Layer name="Builds" on={on} step={step('builds')} title="Cloudflare builds from GitHub"
            caption={asks('builds') ? 'Cloudflare builds every change Agent makes, so you get a preview first.' : undefined}>
            {asks('builds') && site && howTo([
              <>On the Worker {b(site.worker)}: {b('Settings')} → {b('Build')} → {b('Connect')}.</>,
              <>Choose {b('GitHub')}, the account {b(site.repo.split('/')[0])}, then {b(site.repo)}, branch {b('main')}.</>,
              <>Not in the list? Cloudflare's GitHub app can't see it yet: {b('Let Cloudflare see it')} below, add {b(site.repo.split('/')[1])}, Save, then refresh Cloudflare's list.</>,
              <>Leave the build and deploy commands as Cloudflare fills them in.</>,
              <>Turn on {b('Builds for non-production branches')}, then {b('Connect')}.</>,
              <>Back here, click {b("I've connected it")}: Starquix starts Cloudflare's first build.</>])}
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

          <Layer name="Start" on={on} step={step('start')} title={onSlack ? 'Start in Slack' : 'Start in Telegram'}
            caption={asks('start') ? (onSlack ? 'Send Agent this code in a direct message: that makes you the owner.' : 'Press Start in Telegram: that makes you the owner.') : undefined}>
            {asks('start') && onSlack && agent?.slack && <Prop label="Your code" value={agent.slack.code} actions={copyButton(agent.slack.code)} />}
            {asks('start') && (onSlack ? agent?.slack && primary('Open Slack', () => open(agent.slack!.open), 'start') : primary('Open Telegram', openTelegram, 'start'))}
          </Layer>

          {!current && (
            <Layer name="Client" on={on && !!saved.clients} title="Allow client to ask Agent for changes"
              right={on ? [toggle(!!saved.clients, 'Allow client to ask Agent for changes', v => void setClients(v))] : undefined}
              caption={on && saved.clients ? `Their changes come to you in ${onSlack ? 'Slack' : 'Telegram'}: nothing goes live until you tap Publish.` : undefined}>
              {on && saved.clients && saved.invite && (onSlack ? (
                <Prop label="Send this code to your client" value={saved.invite} caption="It works once: in your Slack (as a guest or in a shared channel), they send it to Agent."
                  actions={copyButton(saved.invite)} />
              ) : (
                <Prop label="Send this link to your client" value={saved.invite} caption="It works once: your client opens it in Telegram and presses Start."
                  actions={copyButton(saved.invite)} />
              ))}
              {problem('start')}
            </Layer>
          )}

        </Layers>
      </Pane>
    </Window>
  );
}
