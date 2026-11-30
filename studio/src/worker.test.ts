import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { same, siteConfig } from './worker';

const env = { WEBHOOK_SECRET: 'hook', ADMIN_SECRET: 'admin' } as any; // the DOs are never reached by these requests

describe('worker auth', () => {
  it('rejects a webhook without the secret header', async () => {
    const r = await worker.fetch(new Request('https://s/tg', { method: 'POST', body: '{}', headers: { 'x-telegram-bot-api-secret-token': 'nope' } }), env);
    expect(r.status).toBe(403);
  });
  it('rejects admin calls without the bearer secret', async () => {
    const r = await worker.fetch(new Request('https://s/admin/owner', { method: 'POST', headers: { authorization: 'Bearer wrong' } }), env);
    expect(r.status).toBe(401);
  });
  it('GET /admin/owner says whether the owner has sent their code, and from which app (the wizard waits for it)', async () => {
    let owner: unknown = null;
    const dir = { idFromName: () => 'd', get: () => ({ fetch: async () => Response.json({ owner }) }) };
    const get = async () => (await worker.fetch(new Request('https://s/admin/owner', { headers: { authorization: 'Bearer admin' } }), { ...env, DIRECTORY: dir }, {} as any)).json();
    expect(await get()).toEqual({ owner: null });
    owner = { user: 'U1', chat: 'D1', name: 'Jane' };
    expect(await get()).toEqual({ owner: { name: 'Jane', app: 'slack' } });
    owner = { user: 7, chat: 7, name: 'Jane' };
    expect(await get()).toEqual({ owner: { name: 'Jane', app: 'telegram' } });
  });
  it('same() compares whole strings', () => {
    expect(same('abc', 'abc')).toBe(true);
    expect(same('abc', 'abcd')).toBe(false);
    expect(same(null, 'abc')).toBe(false);
    expect(same('', '')).toBe(false); // an unset secret never matches
  });
});

describe('siteConfig', () => {
  const ok = { id: 'acme', name: 'Acme', repo: 'oleg/acme', installation: 187568912, liveUrl: 'https://acme.com/', previewHost: 'acme.oleg.workers.dev', clients: true };
  it('accepts a full config, trims the live URL, keeps the branch (default main)', () => {
    expect(siteConfig(ok)).toEqual({ ...ok, liveUrl: 'https://acme.com', branch: 'main' });
    expect(siteConfig({ ...ok, branch: 'trunk' })).toMatchObject({ branch: 'trunk' });
  });
  it('refuses bad ids, repos, branches, installations and non-https URLs', () => {
    expect(siteConfig({ ...ok, id: '../x' })).toMatch(/^id/);
    expect(siteConfig({ ...ok, repo: 'acme' })).toBe('repo: owner/name');
    expect(siteConfig({ ...ok, branch: '../x' })).toBe('branch: a git branch name');
    expect(siteConfig({ ...ok, branch: '-x' })).toBe('branch: a git branch name');
    expect(siteConfig({ ...ok, installation: 'x' })).toBe('installation: a GitHub installation id');
    expect(siteConfig({ ...ok, previewHost: '' })).toBe('previewHost required');
    expect(siteConfig({ ...ok, liveUrl: 'http://acme.com' })).toBe('liveUrl must be https');
  });
  it('needs clients as true/false and an id of at most 48 characters (button data fits 64 bytes)', () => {
    expect(siteConfig({ ...ok, clients: 'yes' })).toBe('clients must be true or false');
    expect(siteConfig({ ...ok, id: 'a'.repeat(49) })).toMatch(/^id/);
    expect(siteConfig({ ...ok, id: 'a'.repeat(48) })).toMatchObject({ id: 'a'.repeat(48) });
  });
});

describe('GitHub setup pages', () => {
  it('a setup page without a live setup link is refused (only the app starts one)', async () => {
    const dir = { get: () => ({ fetch: async () => new Response(JSON.stringify({ ok: false })) }), idFromName: () => 'd' };
    const r = await worker.fetch(new Request('https://s/github/setup?state=forged'), { ...env, DIRECTORY: dir });
    expect(r.status).toBe(404);
  });
  it('the setup page sends GitHub a manifest: contents write, no webhook, back to this bot', async () => {
    const dir = { get: () => ({ fetch: async () => new Response(JSON.stringify({ ok: true })) }), idFromName: () => 'd' };
    const html = await (await worker.fetch(new Request('https://bot.example/github/setup?state=S1'), { ...env, DIRECTORY: dir })).text();
    expect(html).toContain('action="https://github.com/settings/apps/new?state=S1"');
    const manifest = JSON.parse(/value='([^']+)'/.exec(html)![1].replace(/&#39;/g, "'"));
    expect(manifest).toMatchObject({ public: false, redirect_url: 'https://bot.example/github/callback', setup_url: 'https://bot.example/github/installed',
      hook_attributes: { active: false }, default_permissions: { contents: 'write', metadata: 'read' } });
  });
});

describe('Slack endpoints (F2, F5, F6)', () => {
  const SECRET = '8f742231b10e8888abcd99yyyzzz85a5';
  const now = () => Math.floor(Date.now() / 1000);
  const signed = (path: string, body: string, ts = now(), secret = SECRET) => new Request(`https://bot.example${path}`, { method: 'POST', body, headers: {
    'x-slack-request-timestamp': String(ts), 'x-slack-signature': `v0=${createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}` } });
  /** A Directory that records what it is asked to route, and a ctx whose waitUntil work the test awaits. */
  function world(secret: string | null = SECRET) {
    const routed: any[] = []; const later: Promise<unknown>[] = [];
    const stub = (route: unknown) => ({ idFromName: () => 'd', get: () => ({ fetch: async (url: string, init: RequestInit) => {
      routed.push({ path: new URL(url).pathname, body: JSON.parse(String(init.body)) });
      return Response.json(route);
    } }) });
    const dir = stub({ kind: 'site', site: 'acme', role: 'client' });
    vi.stubGlobal('fetch', async () => Response.json({ ok: true, user: { real_name: 'Ann Lee' } })); // Slack's users.info
    return { routed, later, env: { ...env, DIRECTORY: dir, SITE: stub({ ok: true }), SLACK_SIGNING_SECRET: secret ?? undefined, SLACK_BOT_TOKEN: 'xoxb-1' },
      ctx: { waitUntil: (p: Promise<unknown>) => void later.push(p) } };
  }
  afterEach(() => { vi.unstubAllGlobals(); });
  const dm = JSON.stringify({ type: 'event_callback', event_id: 'Ev1', event: { type: 'message', channel_type: 'im', user: 'U7', channel: 'D7', text: 'Change the title' } });

  it('a bad signature or an old timestamp is refused', async () => {
    const w = world();
    expect((await worker.fetch(signed('/slack/events', dm, now(), 'wrong'), w.env as any, w.ctx as any)).status).toBe(401);
    expect((await worker.fetch(signed('/slack/events', dm, now() - 301), w.env as any, w.ctx as any)).status).toBe(401);
    expect((await worker.fetch(signed('/slack/actions', 'payload=%7B%7D', now(), 'wrong'), w.env as any, w.ctx as any)).status).toBe(401);
    expect(w.routed).toEqual([]);
  });
  it('a message is acknowledged at once and routed afterwards; a client’s request gets the sender’s name', async () => {
    const w = world();
    const r = await worker.fetch(signed('/slack/events', dm), w.env as any, w.ctx as any);
    expect(r.status).toBe(200);
    await Promise.all(w.later);
    expect(w.routed[0]).toEqual({ path: '/route', body: { event: 'Ev1', user: 'U7', chat: 'D7', name: '', text: 'Change the title', photos: [] } });
    expect(w.routed[1]).toEqual({ path: '/update', body: { msg: { event: 'Ev1', user: 'U7', chat: 'D7', name: 'Ann Lee', text: 'Change the title', photos: [] }, paired: false, role: 'client' } });
  });
  it('a button tap (form-encoded payload) is routed as a tap', async () => {
    const w = world();
    const payload = { type: 'block_actions', user: { id: 'U1' }, channel: { id: 'D1' }, response_url: 'https://hooks.slack.com/actions/x',
      actions: [{ action_id: 'b0', value: 'p:abc:acme', action_ts: '1.2' }] };
    const r = await worker.fetch(signed('/slack/actions', `payload=${encodeURIComponent(JSON.stringify(payload))}`), w.env as any, w.ctx as any);
    expect(r.status).toBe(200);
    await Promise.all(w.later);
    expect(w.routed[0].body).toMatchObject({ user: 'U1', chat: 'D1', tap: { data: 'p:abc:acme' } });
  });
  it('the address check is answered; before the secret is known, only that', async () => {
    const challenge = JSON.stringify({ type: 'url_verification', challenge: 'xyz' });
    const w = world();
    expect(await (await worker.fetch(signed('/slack/events', challenge), w.env as any, w.ctx as any)).text()).toBe('xyz');
    const fresh = world(null); // Slack checks the address when the app is created, before Starquix has its signing secret
    expect(await (await worker.fetch(signed('/slack/events', challenge, now(), 'any'), fresh.env as any, fresh.ctx as any)).text()).toBe('xyz');
    expect((await worker.fetch(signed('/slack/events', dm, now(), 'any'), fresh.env as any, fresh.ctx as any)).status).toBe(401);
  });
  it('/slack/setup opens Slack’s create-app page with this bot’s manifest', async () => {
    const r = await worker.fetch(new Request('https://bot.example/slack/setup'), env, {} as any);
    expect(r.status).toBe(302);
    const to = new URL(r.headers.get('location')!);
    expect(`${to.origin}${to.pathname}`).toBe('https://api.slack.com/apps');
    expect(to.searchParams.get('new_app')).toBe('1');
    expect(JSON.parse(to.searchParams.get('manifest_json')!).settings.event_subscriptions.request_url).toBe('https://bot.example/slack/events');
  });
});
