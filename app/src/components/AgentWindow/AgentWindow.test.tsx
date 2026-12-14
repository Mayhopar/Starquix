import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AgentWindow, useAgentPull } from './AgentWindow';
import { GitError, type CloudflareStatus, type GitClient, type GitStatus } from '@/services/git/gitClient';

const USER = { login: 'oleg', name: 'Oleg', email: null, avatarUrl: '', id: 7 };
const TOKEN = '7731906145:AAFk2Jx9QwErTyUiOpAsDfGhJkLzXcVbNm1';
const LINK = 'https://t.me/acme_bot?start=OWNERCODE';
const SITE = { id: 'acme-site', account: 'a1', worker: 'acme-site', repo: 'oleg/acme-site', liveUrl: 'https://acme-site.oleg.workers.dev', wrote: true };

/** A world that changes as the steps run: logins, the repo, the installed bot, GitHub access, Cloudflare's builds. */
function world(over: { cf?: boolean; user?: boolean; repo?: boolean; installed?: boolean; installation?: boolean; built?: boolean } = {}) {
  const w = { cf: over.cf ?? true, user: over.user ?? true, repo: over.repo ?? true, link: over.installed ? LINK : null as string | null,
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
    agentStatus: vi.fn(async () => (w.link ? { bot: 'acme_bot', link: w.link } : null)),
    agentDeploy: vi.fn(async () => ({ bot: 'acme_bot' })),
    agentConnect: vi.fn(async () => { w.link = LINK; return { link: LINK }; }),
    agentGitHub: vi.fn(async () => ({ app: w.installation ? 'starquix-agent-abc' : null, installation: w.installation ? 42 : null })),
    agentGitHubStart: vi.fn(async () => ({ url: 'https://starquix-agent.oleg.workers.dev/github/setup?state=S' })),
    agentSite: vi.fn(async (_n: string, clients?: boolean) => ({ ...SITE, invite: clients ? 'https://t.me/acme_bot?start=CLIENTCODE' : null })),
    agentBuilt: vi.fn(async () => ({ commit: w.built ? 'abc123' : null })),
    agentKick: vi.fn(async () => ({ wrote: false })),
    agentUpdate: vi.fn(async (_check?: boolean) => ({ outdated: false })),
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
    expect(await screen.findByText('Enable Preview builds')).toBeInTheDocument(); // connected: on to Cloudflare's builds
  });

  it('a push GitHub refuses (its sign-in was revoked: 401) asks to sign in again, as Publish does; Sign in again signs out (owner 2026-12-01)', async () => {
    seed({ ...CHECKED, site: SITE, cloudflareOpened: true });
    const { w, client } = world({ installed: true, installation: true });
    client.agentKick.mockRejectedValueOnce(new Error(`sq-git:${JSON.stringify({ code: 'signed-out', message: 'HTTP Error: 401 Unauthorized' })}`));
    client.signOut.mockImplementation(async () => { w.user = false; });
    open(client);
    fireEvent.click(await button("I've connected it"));
    expect(await screen.findByText('Sign in to GitHub again.')).toBeInTheDocument();
    expect(screen.queryByText(/401/)).toBeNull(); // never the raw error
    fireEvent.click(await button('Sign in again'));
    await waitFor(() => expect(client.signOut).toHaveBeenCalled());
    expect(await button('Log in')).toBeInTheDocument(); // the GitHub step asks again (Cloudflare is still logged in)
  });

  it('while Cloudflare builds after "I\'ve connected it", the step spins until the build lands (owner 2026-12-01: "nothing suggests it\'s working")', async () => {
    seed({ ...CHECKED, site: SITE, cloudflareOpened: true, opened: true });
    const { w, client } = world({ installed: true, installation: true });
    open(client);
    fireEvent.click(await button("I've connected it"));
    await waitFor(() => expect(client.agentKick).toHaveBeenCalled());
    await new Promise(r => setTimeout(r, 50)); // the kick's own spinner is over
    expect(screen.getAllByRole('status', { name: 'Loading' })).toHaveLength(1); // the builds step's circle
    w.built = true;
    expect(await screen.findByText(/Agent is set up/, {}, { timeout: 15_000 })).toBeInTheDocument(); // the next build check (10 s)
    expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull();
  }, 20_000);

  it('a Cloudflare or GitHub read that failed is asked again: the window never sits without a way on (owner 2026-12-01)', async () => {
    seed({ ...CHECKED, site: SITE, opened: true });
    const { client } = world({ installed: true, installation: true });
    client.cloudflareStatus.mockRejectedValueOnce(new Error('not ready'));
    client.status.mockRejectedValueOnce(new Error('not ready'));
    open(client);
    expect(await screen.findByText(/Oleg|Mine/, {}, { timeout: 8000 })).toBeInTheDocument(); // Cloudflare's account: answered on the retry
    expect(client.cloudflareStatus.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect((await screen.findAllByText('oleg/acme-site', {}, { timeout: 8000 })).length).toBe(2); // GitHub's repo too (and Agent's access)
  }, 20_000);

  it('an old failure does not greet you: opening the window again starts clean (owner 2026-12-01: "this doesn\'t go away")', async () => {
    seed({ ...CHECKED, site: SITE, cloudflareOpened: true });
    const { client } = world({ installed: true, installation: true });
    client.agentKick.mockRejectedValueOnce(new GitError('rate-limited', 'Cloudflare is busy'));
    const props = { onClose: () => {}, client, projectId: 'p1', projectName: 'Acme Site' };
    const view = render(<AgentWindow isOpen {...props} />);
    fireEvent.click(await button("I've connected it"));
    expect(await screen.findByText('Cloudflare is busy')).toBeInTheDocument();
    view.rerender(<AgentWindow isOpen={false} {...props} />);
    view.rerender(<AgentWindow isOpen {...props} />);
    await waitFor(() => expect(screen.queryByText('Cloudflare is busy')).toBeNull());
  });

  it('Cloudflare builds stays done once seen, even when the live site later lacks a build stamp (an app Publish uploads none)', async () => {
    seed({ ...CHECKED, site: SITE, cloudflareOpened: true, opened: true });
    const first = world({ installed: true, installation: true, built: true });
    const view = open(first.client);
    expect(await screen.findByText(/Agent is set up/)).toBeInTheDocument();
    view.unmount();
    open(world({ installed: true, installation: true, built: false }).client);
    expect(await screen.findByText(/Agent is set up/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start the build again' })).toBeNull();
  });

  it('step 6: Cloudflare opened on the site; done once Cloudflare has built it; step 7 opens Telegram as the owner', async () => {
    seed({ ...CHECKED, site: SITE });
    const { w, client } = world({ installed: true, installation: true });
    open(client);
    expect(await screen.findByText(/Leave the rest as Cloudflare fills it in/)).toBeInTheDocument(); // the repo's config stamps each build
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
    client.agentDeploy.mockRejectedValueOnce(new GitError('rate-limited', 'Cloudflare is busy.'));
    open(client);
    fireEvent.click(await button('Install'));
    expect(await screen.findByText('Cloudflare is busy.')).toBeInTheDocument();
    expect(client.agentConnect).not.toHaveBeenCalled();
    fireEvent.click(await button('Install'));
    expect(await button('Allow access')).toBeInTheDocument();
  });

  it.each([
    ['Telegram\'s own words', new GitError('error', 'Telegram setWebhook: Unauthorized'), "That didn't work."],
    ['GitHub\'s bare status', new GitError('github', 'GitHub answered 403'), "That didn't work."],
    ['a bare Cloudflare status', new GitError('cloudflare', 'Cloudflare answered 500', { status: 500 }), "Cloudflare didn't accept this."],
  ])('a step that fails with %s says it in plain words, never the raw text (owner 2026-12-13)', async (_, e, title) => {
    seed(CHECKED);
    const { client } = world();
    client.agentDeploy.mockRejectedValueOnce(e);
    open(client);
    fireEvent.click(await button('Install'));
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByText(/setWebhook|answered/)).toBeNull();
  });

  it('an installed Agent older than this app\'s is updated when the window opens: "Updating Agent…" on the Install step (owner 2026-12-01)', async () => {
    seed({ ...CHECKED, site: SITE, opened: true });
    const { client } = world({ installed: true, installation: true, built: true });
    let uploaded = () => {};
    client.agentUpdate.mockImplementation(async (check?: boolean) => {
      if (!check) await new Promise<void>(r => { uploaded = r; });
      return { outdated: true };
    });
    open(client);
    expect(await screen.findByText('Updating Agent…')).toBeInTheDocument();
    expect(client.agentUpdate.mock.calls).toEqual([[true], []]); // asked quietly first, then uploaded
    expect(screen.getAllByRole('status', { name: 'Loading' })).toHaveLength(1); // the Install step's circle spins
    uploaded();
    expect(await screen.findByText(/Agent is set up/)).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull();
  });

  it('the same bot as this app\'s: nothing uploaded, nothing shown; Agent off: not even asked', async () => {
    seed({ ...CHECKED, site: SITE, opened: true });
    const { client } = world({ installed: true, installation: true, built: true });
    const view = open(client);
    await waitFor(() => expect(client.agentUpdate).toHaveBeenCalledWith(true));
    expect(await screen.findByText(/Agent is set up/)).toBeInTheDocument();
    expect(client.agentUpdate).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Updating Agent…')).toBeNull();
    view.unmount();
    seed({ ...CHECKED, on: false, site: SITE, opened: true });
    const off = world({ installed: true, installation: true, built: true }).client;
    open(off);
    await waitFor(() => expect(off.agentStatus).toHaveBeenCalled());
    await new Promise(r => setTimeout(r, 50));
    expect(off.agentUpdate).not.toHaveBeenCalled();
  });

  it('signed out of GitHub: Log in right in the GitHub step', async () => {
    seed(CHECKED);
    const { client } = world({ user: false });
    open(client);
    fireEvent.click(within(await screen.findByRole('group', { name: 'GitHub settings' })).getByRole('button', { name: 'Log in' }));
    expect(await screen.findByDisplayValue('ABCD-1234')).toBeInTheDocument();
  });

  describe('opening the project brings in what Agent published', () => {
    const repoClient = (over: { ahead?: number; behind?: number; changed?: number } = {}) => ({
      refresh: vi.fn(async () => ({ ahead: over.ahead ?? 0, behind: over.behind ?? 1 })),
      status: vi.fn(async () => ({ changed: over.changed ?? 0 })),
      pull: vi.fn(async () => ({ conflicts: [] })),
      agentUpdate: vi.fn(async () => ({ outdated: false })),
    }) as unknown as GitClient & Record<string, ReturnType<typeof vi.fn>>;
    it('pulls when GitHub is ahead and this copy has nothing of its own', async () => {
      seed({ on: true, site: SITE });
      const client = repoClient();
      renderHook(() => useAgentPull(client, 'p1'));
      await waitFor(() => expect(client.pull).toHaveBeenCalledTimes(1));
    });
    it('with Agent on, this app\'s bot goes up quietly when it is newer than the installed one; off, it is left alone', async () => {
      seed({ on: true, site: SITE });
      const client = repoClient();
      renderHook(() => useAgentPull(client, 'p1'));
      await waitFor(() => expect(client.agentUpdate).toHaveBeenCalledWith());
      seed({ on: false, site: SITE });
      const off = repoClient();
      renderHook(() => useAgentPull(off, 'p1'));
      await waitFor(() => expect(off.refresh).toHaveBeenCalled());
      expect(off.agentUpdate).not.toHaveBeenCalled();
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
