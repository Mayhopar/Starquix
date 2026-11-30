import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AgentWindow, useAgentPull } from './AgentWindow';
import { GitError, type CloudflareStatus, type GitClient, type GitStatus } from '@/services/git/gitClient';

const USER = { login: 'oleg', name: 'Oleg', email: null, avatarUrl: '', id: 7 };
const TOKEN = '7731906145:AAFk2Jx9QwErTyUiOpAsDfGhJkLzXcVbNm1';
const LINK = 'https://t.me/acme_bot?start=OWNERCODE';
const BOT_URL = 'https://starquix-agent.oleg.workers.dev';
const SLACK = { team: 'Acme', bot: 'agent', code: 'OWNERCODE', open: 'https://slack.com/app_redirect?app=A1&team=T1' };
const XOXB = 'xoxb-1234-5678-AbCdEfGhIjKlMnOp';
const SIGNING = '8f742231b10e8888abcd99eeeddd85a5';
const SITE = { id: 'acme-site', account: 'a1', worker: 'acme-site', repo: 'oleg/acme-site', liveUrl: 'https://acme-site.oleg.workers.dev', wrote: true };

/** A world that changes as the steps run: logins, the repo, the installed bot, GitHub access, Cloudflare's builds. */
function world(over: { cf?: boolean; user?: boolean; repo?: boolean; installed?: boolean; slack?: boolean; installation?: boolean; built?: boolean } = {}) {
  const w = { cf: over.cf ?? true, user: over.user ?? true, repo: over.repo ?? true, link: over.installed ? LINK : null as string | null,
    up: !!(over.installed || over.slack), slack: over.slack ? SLACK : null, owner: null as { name: string; app: string } | null,
    installation: over.installation ?? false, built: over.built ?? false, worker: over.installed ? 'acme-site' : null as string | null };
  const status = (): GitStatus => ({ initialized: true, branch: 'main', changed: 0, files: [], merging: false, conflicts: null,
    remote: w.repo ? 'https://github.com/oleg/acme-site.git' : null, github: w.repo ? { owner: 'oleg', repo: 'acme-site' } : null,
    ahead: 0, behind: 0, user: w.user ? USER : null, host: null, pagesStale: false, pagesWorkflow: null });
  const cf = (): CloudflareStatus => ({ connected: w.cf, account: w.cf ? { id: 'a1', name: 'Mine' } : null, accounts: [],
    worker: w.worker ? { name: w.worker, url: 'https://acme-site.oleg.workers.dev', reachable: true } : null, published: !!w.worker, domain: null, offline: null });
  const client = {
    cloudflareStatus: vi.fn(async () => cf()),
    cloudflareConnect: vi.fn(async () => { w.cf = true; }),
    cloudflareDisconnect: vi.fn(async () => { w.cf = false; }),
    cloudflarePublish: vi.fn(async () => { w.worker = 'acme-site'; return { wrote: false }; }),
    status: vi.fn(async () => status()),
    publish: vi.fn(async () => { w.repo = true; return { owner: 'oleg', repo: 'acme-site', htmlUrl: '' }; }),
    signIn: vi.fn(async () => ({ userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device' })),
    signInWait: vi.fn(() => new Promise(() => {})), signInCancel: vi.fn(async () => {}), signOut: vi.fn(async () => {}), user: vi.fn(async () => USER),
    agentStatus: vi.fn(async () => (w.up ? { bot: w.link ? 'acme_bot' : null, link: w.link, url: BOT_URL, slack: w.slack } : null)),
    agentDeploy: vi.fn(async (token: string | null) => { w.up = true; return { bot: token ? 'acme_bot' : null }; }),
    agentSlack: vi.fn(async () => { w.slack = SLACK; return { bot: null, link: w.link, url: BOT_URL, slack: SLACK }; }),
    agentOwner: vi.fn(async () => ({ owner: w.owner })),
    agentSlackSetup: vi.fn(async () => ({ url: `${BOT_URL}/slack/setup` })),
    agentConnect: vi.fn(async () => { w.link = LINK; return { link: LINK }; }),
    agentGitHub: vi.fn(async () => ({ app: w.installation ? 'starquix-agent-abc' : null, installation: w.installation ? 42 : null })),
    agentGitHubStart: vi.fn(async () => ({ url: 'https://starquix-agent.oleg.workers.dev/github/setup?state=S' })),
    agentSite: vi.fn(async (_n: string, clients?: boolean) => ({ ...SITE, code: clients ? 'CLIENTCODE' : null })),
    agentBuilt: vi.fn(async () => ({ commit: w.built ? 'abc123' : null })),
    agentKick: vi.fn(async () => ({ wrote: false })),
  };
  return { w, client: client as unknown as GitClient & Record<string, ReturnType<typeof vi.fn>> };
}
const open = (client: GitClient) => render(<AgentWindow isOpen onClose={() => {}} client={client} projectId="p1" projectName="Acme Site" />);
const seed = (saved: object) => localStorage.setItem('sq-agent-setup:p1', JSON.stringify(saved));
const CHECKED = { on: true, token: TOKEN, bot: { token: TOKEN, name: 'acme_bot' } };
const button = (name: string | RegExp) => screen.findByRole('button', { name });

describe('Agent setup wizard (prototype)', () => {
  let opened: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    localStorage.clear();
    opened = vi.spyOn(window, 'open').mockReturnValue(null);
    // Telegram's getMe: the test token is the bot @acme_bot; any other token is refused
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.includes(TOKEN)
      ? { ok: true, result: { username: 'acme_bot' } } : { ok: false }))));
  });
  afterEach(() => { vi.unstubAllGlobals(); opened.mockRestore(); });

  it('is off by default: the steps show, dashed, and ask for nothing', async () => {
    open(world().client);
    expect(screen.getByRole('switch', { name: 'Agent for this site' })).toHaveAttribute('aria-checked', 'false');
    expect(await screen.findByText('Install Agent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).toBeNull();
  });

  it('steps 1–2: Cloudflare log in, then BotFather and the token Telegram checks', async () => {
    const { client } = world({ cf: false });
    open(client);
    fireEvent.click(screen.getByRole('switch', { name: 'Agent for this site' }));
    fireEvent.click(await button('Log in'));
    await waitFor(() => expect(client.cloudflareConnect).toHaveBeenCalled());
    fireEvent.click(await button('Open BotFather'));
    expect(opened).toHaveBeenCalledWith('https://t.me/BotFather', '_blank', 'noopener,noreferrer');
    fireEvent.change(screen.getByLabelText('Bot token'), { target: { value: '1234567:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } });
    expect(await screen.findByText(/That token didn't work/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Bot token'), { target: { value: TOKEN } });
    expect(await screen.findByText('@acme_bot')).toBeInTheDocument();
  });

  it('step 3: a site with no repository gets a private one; step 4 installs Agent', async () => {
    seed(CHECKED);
    const { client } = world({ repo: false });
    open(client);
    fireEvent.click(await button('Create private repository acme-site'));
    await waitFor(() => expect(client.publish).toHaveBeenCalledWith('acme-site', true, 'Back up to GitHub'));
    fireEvent.click(await button('Install'));
    await waitFor(() => expect(client.agentDeploy).toHaveBeenCalledWith(TOKEN));
    expect(client.agentConnect).toHaveBeenCalledWith('Oleg');
    expect(await button('Allow access')).toBeInTheDocument();
  });

  it('step 5: Allow access opens GitHub from here, waits for the install, publishes a never-published site, then connects it', async () => {
    seed(CHECKED);
    const { w, client } = world({ installed: true });
    w.worker = null;
    open(client);
    fireEvent.click(await button('Allow access'));
    await waitFor(() => expect(opened).toHaveBeenCalledWith('https://starquix-agent.oleg.workers.dev/github/setup?state=S', '_blank', 'noopener,noreferrer'));
    expect(await screen.findByText('Waiting for GitHub: Create, then Install…')).toBeInTheDocument();
    w.installation = true;
    await waitFor(() => expect(client.agentSite).toHaveBeenCalledWith('Acme Site'), { timeout: 5000 });
    expect(client.cloudflarePublish).toHaveBeenCalledWith('Acme Site', 'Publish for Agent');
    expect(await screen.findByText('Builds for non-production branches')).toBeInTheDocument(); // connected: on to Cloudflare's builds
  });

  it('step 6: Cloudflare opened on the site; done once Cloudflare has built it; step 7 opens Telegram as the owner', async () => {
    seed({ ...CHECKED, site: SITE });
    const { w, client } = world({ installed: true, installation: true });
    open(client);
    expect(await screen.findByText(/Leave the build and deploy commands/)).toBeInTheDocument(); // the repo's config stamps each build
    fireEvent.click(await button('Open Cloudflare'));
    expect(opened).toHaveBeenCalledWith('https://dash.cloudflare.com/a1/workers/services/view/acme-site/production/settings', '_blank', 'noopener,noreferrer');
    fireEvent.click(await button("I've connected it")); // Cloudflare builds on the next push: Starquix makes it
    await waitFor(() => expect(client.agentKick).toHaveBeenCalled());
    expect(await screen.findByText(/Waiting for Cloudflare's first build/)).toBeInTheDocument();
    w.built = true;
    fireEvent.click(await screen.findByRole('button', { name: 'Open Telegram' }, { timeout: 15_000 })); // the next build check (10 s)
    expect(opened).toHaveBeenLastCalledWith(LINK, '_blank', 'noopener,noreferrer');
    expect(await screen.findByText(/Agent is set up/)).toBeInTheDocument();
  }, 20_000);

  it('once set up, the client switch makes a one-time link to send; off takes it back', async () => {
    seed({ ...CHECKED, site: SITE, opened: true });
    const { client } = world({ installed: true, installation: true, built: true });
    open(client);
    fireEvent.click(await screen.findByRole('switch', { name: 'Allow client to ask Agent for changes' }));
    expect(await screen.findByDisplayValue('https://t.me/acme_bot?start=CLIENTCODE')).toBeInTheDocument();
    expect(client.agentSite).toHaveBeenLastCalledWith('Acme Site', true);
    fireEvent.click(screen.getByRole('switch', { name: 'Allow client to ask Agent for changes' }));
    await waitFor(() => expect(client.agentSite).toHaveBeenLastCalledWith('Acme Site', false));
    await waitFor(() => expect(screen.queryByDisplayValue(/CLIENTCODE/)).toBeNull());
  });

  it('a step that fails says why under it and can be run again', async () => {
    seed(CHECKED);
    const { client } = world();
    client.agentDeploy.mockRejectedValueOnce(new GitError('cloudflare', 'Cloudflare is busy.'));
    open(client);
    fireEvent.click(await button('Install'));
    expect(await screen.findByText('Cloudflare is busy.')).toBeInTheDocument();
    expect(client.agentConnect).not.toHaveBeenCalled();
    fireEvent.click(await button('Install'));
    expect(await button('Allow access')).toBeInTheDocument();
  });

  it('signed out of GitHub: Log in right in the GitHub step', async () => {
    seed(CHECKED);
    const { client } = world({ user: false });
    open(client);
    fireEvent.click(within(await screen.findByRole('group', { name: 'GitHub settings' })).getByRole('button', { name: 'Log in' }));
    expect(await screen.findByDisplayValue('ABCD-1234')).toBeInTheDocument();
  });

  describe('on Slack (plan M5.5, ledger F1, F3, F4)', () => {
    const pickSlack = async () => fireEvent.change(await screen.findByRole('combobox', { name: 'Chat app' }), { target: { value: 'slack' } });
    it('picked in the chat step; Install uploads Agent without a Telegram bot; then the Slack app from its own link, its two values pasted', async () => {
      seed({ on: true });
      const { client } = world();
      open(client);
      await pickSlack();
      fireEvent.click(await button('Install'));
      await waitFor(() => expect(client.agentDeploy).toHaveBeenCalledWith(null, 'Oleg'));
      expect(client.agentConnect).not.toHaveBeenCalled();
      fireEvent.click(await button('Create the Slack app')); // an Agent from before Slack is updated first (desktop)
      await waitFor(() => expect(opened).toHaveBeenCalledWith(`${BOT_URL}/slack/setup`, '_blank', 'noopener,noreferrer'));
      expect(client.agentSlackSetup).toHaveBeenCalled();
      fireEvent.change(screen.getByLabelText('Bot User OAuth Token'), { target: { value: XOXB } });
      fireEvent.change(screen.getByLabelText('Signing Secret'), { target: { value: SIGNING } });
      fireEvent.click(await button('Connect'));
      await waitFor(() => expect(client.agentSlack).toHaveBeenCalledWith(XOXB, SIGNING, 'Oleg'));
      expect(await button('Allow access')).toBeInTheDocument();
    });
    it('a value Slack refuses is said under the step', async () => {
      seed({ on: true, chat: 'slack' });
      const { client } = world({ slack: false });
      client.agentStatus.mockResolvedValue({ bot: null, link: null, url: BOT_URL, slack: null });
      client.agentSlack.mockRejectedValueOnce(new GitError('invalid', "Slack didn't accept that token"));
      open(client);
      fireEvent.click(await button('Create the Slack app'));
      fireEvent.change(await screen.findByLabelText('Bot User OAuth Token'), { target: { value: 'xoxb-wrong' } });
      fireEvent.change(screen.getByLabelText('Signing Secret'), { target: { value: SIGNING } });
      fireEvent.click(await button('Connect'));
      expect(await screen.findByText("Slack didn't accept that token")).toBeInTheDocument();
    });
    it('the last step: the owner sends the code to Agent in Slack; done when Agent has it', async () => {
      seed({ on: true, chat: 'slack', site: SITE });
      const { w, client } = world({ slack: true, installation: true, built: true });
      open(client);
      expect(await screen.findByDisplayValue('OWNERCODE')).toBeInTheDocument();
      fireEvent.click(await button('Open Slack'));
      expect(opened).toHaveBeenCalledWith(SLACK.open, '_blank', 'noopener,noreferrer');
      w.owner = { name: 'Oleg', app: 'slack' };
      expect(await screen.findByText(/Agent is set up/, {}, { timeout: 15_000 })).toBeInTheDocument(); // the next check (10 s)
    }, 20_000);
    it('a client gets a code to send Agent in Slack, not a link', async () => {
      seed({ on: true, chat: 'slack', site: SITE, opened: true });
      const { client } = world({ slack: true, installation: true, built: true });
      open(client);
      fireEvent.click(await screen.findByRole('switch', { name: 'Allow client to ask Agent for changes' }));
      expect(await screen.findByDisplayValue('CLIENTCODE')).toBeInTheDocument();
    });
  });

  describe('opening the project brings in what Agent published', () => {
    const repoClient = (over: { ahead?: number; behind?: number; changed?: number } = {}) => ({
      refresh: vi.fn(async () => ({ ahead: over.ahead ?? 0, behind: over.behind ?? 1 })),
      status: vi.fn(async () => ({ changed: over.changed ?? 0 })),
      pull: vi.fn(async () => ({ conflicts: [] })),
    }) as unknown as GitClient & Record<string, ReturnType<typeof vi.fn>>;
    it('pulls when GitHub is ahead and this copy has nothing of its own', async () => {
      seed({ on: true, site: SITE });
      const client = repoClient();
      renderHook(() => useAgentPull(client, 'p1'));
      await waitFor(() => expect(client.pull).toHaveBeenCalledTimes(1));
    });
    it('never touches unsaved or unpushed work, and does nothing for a project without Agent', async () => {
      seed({ on: true, site: SITE });
      for (const over of [{ changed: 2 }, { ahead: 1 }, { behind: 0 }]) {
        const client = repoClient(over);
        renderHook(() => useAgentPull(client, 'p1'));
        await waitFor(() => expect(client.refresh).toHaveBeenCalled());
        expect(client.pull).not.toHaveBeenCalled();
      }
      localStorage.clear();
      const client = repoClient();
      renderHook(() => useAgentPull(client, 'p1'));
      expect(client.refresh).not.toHaveBeenCalled();
    });
  });
});
