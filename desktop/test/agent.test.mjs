// Agent install (prototype, owner 2026-11-30; plan M4.2–M4.4, spike J-S4): the bot uploaded with Starquix's own Cloudflare
// sign-in, the Telegram bot pointed at it, the owner's one-time code.
import { describe, expect, it, vi } from 'vitest';
import { AGENT_WORKER, createAgent } from '../src/agent.mjs';

const TOKEN = '7731906145:AAFk2Jx9QwErTyUiOpAsDfGhJkLzXcVbNm1';
const URL_ = `https://${AGENT_WORKER}.oleg.workers.dev`;
const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

/** Telegram answers getMe/setWebhook; the Worker answers its own 404 after `warmup` Cloudflare pages. */
function world({ slackReady = true, slackMe = { ok: true, team: 'Acme', user: 'agent', team_id: 'T1', user_id: 'U1', bot_id: 'B1' }, me = { ok: true, result: { username: 'acme_bot' } }, warmup = 1, migrationTag = null, saved = null, sub = 'oleg', bundle = async () => 'export default {}' } = {}) {
  const calls = []; let pages = warmup; let blob = saved && JSON.stringify(saved);
  const fetch = vi.fn(async (url, init = {}) => {
    calls.push({ url, init });
    if (url.includes('/getMe')) return res(me);
    if (url.includes('api.telegram.org')) return res({ ok: true, result: true });
    if (url === `${URL_}/`) return pages-- > 0 ? res('<!DOCTYPE html>', 404) : res('not found', 404);
    if (url === `${URL_}/admin/owner`) return init.method === 'POST' ? res({ code: 'OWNERCODE' }) : res({ owner: { name: 'Oleg', app: 'slack' } });
    if (url === `${URL_}/slack/setup`) return slackReady ? res('', 302) : res('not found', 404);
    if (url === 'https://slack.com/api/auth.test') return res(slackMe);
    if (url === 'https://slack.com/api/bots.info') return res({ ok: true, bot: { id: 'B1', app_id: 'A1' } });
    if (url === `${URL_}/admin/github/start`) return res({ url: `${URL_}/github/setup?state=S` });
    if (url === `${URL_}/admin/github`) return res({ app: 'starquix-agent-abc', installation: 42 });
    if (url === `${URL_}/admin/sites`) return init.body.includes('"repo":"oleg/acme"') ? res({ code: null }) : res({ error: 'repo: owner/name' }, 400);
    if (url.startsWith('https://acme.oleg.workers.dev/sq-build.txt')) return res('abc123\n');
    if (url.startsWith('https://new.oleg.workers.dev/sq-build.txt')) return res('Not found', 404);
    throw new Error(`unexpected ${url}`);
  });
  const cloudflare = {
    call: vi.fn(async (path, init = {}) => {
      calls.push({ url: path, init });
      if (path === '/accounts/a1/workers/scripts' && !init.method) return { status: 200, body: { result: migrationTag ? [{ id: AGENT_WORKER, migration_tag: migrationTag }] : [] } };
      return { status: 200, body: { success: true, result: {} } };
    }),
    enableWorkersDev: vi.fn(async () => {}),
    subdomain: vi.fn(async () => sub),
    createSubdomain: vi.fn(async () => 'oleg'),
  };
  const store = { read: async () => blob, write: async v => { blob = v; }, clear: async () => { blob = null; } };
  const agent = createAgent({ cloudflare, store, crypto: { encrypt: s => s, decrypt: s => s }, bundle, fetch, wait: async () => {} });
  return { agent, calls, cloudflare, blob: () => (blob ? JSON.parse(blob) : null) };
}
const metadata = async call => JSON.parse(await call.init.body.get('metadata').text());

describe('agent install', () => {
  it('deploy: asks Telegram who the bot is, uploads it with its storage, AI, browser and secrets, waits for it to answer', async () => {
    const w = world({ warmup: 2 });
    expect(await w.agent.status()).toBeNull();
    expect(await w.agent.deploy('a1', TOKEN)).toEqual({ bot: 'acme_bot' });
    const put = w.calls.find(c => c.init.method === 'PUT');
    expect(put.url).toBe(`/accounts/a1/workers/scripts/${AGENT_WORKER}`);
    const meta = await metadata(put);
    expect(meta.main_module).toBe('worker.js');
    expect(meta.migrations).toEqual({ new_tag: 'v1', new_sqlite_classes: ['Site', 'Directory'] });
    const types = Object.fromEntries(meta.bindings.map(b => [b.name, b.type]));
    expect(types).toMatchObject({ SITE: 'durable_object_namespace', DIRECTORY: 'durable_object_namespace', AI: 'ai', BROWSER: 'browser',
      BOT_TOKEN: 'secret_text', WEBHOOK_SECRET: 'secret_text', ADMIN_SECRET: 'secret_text', MODEL: 'plain_text' });
    expect(meta.bindings.find(b => b.name === 'BOT_TOKEN').text).toBe(TOKEN);
    expect(w.cloudflare.enableWorkersDev).toHaveBeenCalledWith('a1', AGENT_WORKER);
    expect(w.calls.filter(c => c.url === `${URL_}/`)).toHaveLength(3); // two Cloudflare pages, then the bot itself
    expect(await w.agent.status()).toEqual({ bot: 'acme_bot', link: null, url: URL_, slack: null }); // uploaded, not connected yet
    expect(w.blob()).toMatchObject({ token: TOKEN, bot: 'acme_bot', url: URL_ });
  });

  it('deploy refuses a token Telegram does not know, before touching Cloudflare', async () => {
    const w = world({ me: { ok: false, description: 'Unauthorized' } });
    await expect(w.agent.deploy('a1', TOKEN)).rejects.toMatchObject({ code: 'invalid' });
    expect(w.cloudflare.call).not.toHaveBeenCalled();
  });

  it('a build without the bot says so; an account without workers.dev gets an address first', async () => {
    await expect(world({ bundle: async () => { throw new Error('ENOENT'); } }).agent.deploy('a1', TOKEN)).rejects.toMatchObject({ code: 'not-configured' });
    const w = world({ sub: null });
    await w.agent.deploy('a1', TOKEN);
    expect(w.cloudflare.createSubdomain).toHaveBeenCalledWith('a1', 'acme-bot');
  });

  it('a second deploy keeps its secrets and skips the storage migration the bot already has', async () => {
    const w = world();
    await w.agent.deploy('a1', TOKEN);
    const first = w.blob();
    const w2 = world({ migrationTag: 'v1', saved: first }); // the same saved state, a bot that already exists
    await w2.agent.deploy('a1', TOKEN);
    const meta = await metadata(w2.calls.find(c => c.init.method === 'PUT'));
    expect(meta.migrations).toBeUndefined();
    const secret = n => meta.bindings.find(b => b.name === n).text;
    expect([secret('ADMIN_SECRET'), secret('WEBHOOK_SECRET')]).toEqual([first.admin, first.webhook]);
  });

  it('connect: points the Telegram bot at it and keeps the owner link with a one-time code', async () => {
    const w = world();
    await w.agent.deploy('a1', TOKEN);
    expect(await w.agent.connect('Oleg')).toEqual({ link: 'https://t.me/acme_bot?start=OWNERCODE' });
    const hook = w.calls.find(c => c.url.endsWith('/setWebhook'));
    expect(JSON.parse(hook.init.body)).toMatchObject({ url: `${URL_}/tg`, secret_token: w.blob().webhook, allowed_updates: ['message', 'callback_query'] });
    const owner = w.calls.find(c => c.url === `${URL_}/admin/owner`);
    expect(owner.init.headers.authorization).toBe(`Bearer ${w.blob().admin}`);
    expect(JSON.parse(owner.init.body)).toEqual({ name: 'Oleg' });
    expect(await w.agent.status()).toMatchObject({ bot: 'acme_bot', link: 'https://t.me/acme_bot?start=OWNERCODE' }); // every project sees it
  });

  it('Allow access and connecting a site go through the bot\'s admin API with its secret', async () => {
    const w = world();
    await w.agent.deploy('a1', TOKEN);
    expect(await w.agent.githubStart()).toEqual({ url: `${URL_}/github/setup?state=S` });
    expect(await w.agent.github()).toEqual({ app: 'starquix-agent-abc', installation: 42 });
    expect(await w.agent.addSite({ id: 'acme', repo: 'oleg/acme' })).toEqual({ code: null });
    await expect(w.agent.addSite({ id: 'acme', repo: 'acme' })).rejects.toThrow('repo: owner/name');
    const admin = w.calls.filter(c => c.url.startsWith(`${URL_}/admin/`));
    expect(admin.every(c => c.init.headers.authorization === `Bearer ${w.blob().admin}`)).toBe(true);
  });

  it('built: the commit Cloudflare last built (sq-build.txt), or null before its first build', async () => {
    const w = world();
    expect(await w.agent.built('https://acme.oleg.workers.dev')).toBe('abc123');
    expect(await w.agent.built('https://new.oleg.workers.dev')).toBeNull();
  });

  it('before an install the admin API says so', async () => {
    await expect(world().agent.github()).rejects.toMatchObject({ code: 'invalid', message: 'Install Agent first' });
  });

  it('deploy without a Telegram bot (the Slack path): no Telegram secret; a new workers.dev address is named after the owner', async () => {
    const w = world({ sub: null });
    expect(await w.agent.deploy('a1', null, 'Oleg May')).toEqual({ bot: null });
    const meta = await metadata(w.calls.find(c => c.init.method === 'PUT'));
    expect(meta.bindings.map(b => b.name)).not.toContain('BOT_TOKEN');
    expect(w.cloudflare.createSubdomain).toHaveBeenCalledWith('a1', 'oleg-may');
    expect(await w.agent.status()).toEqual({ bot: null, link: null, url: URL_, slack: null });
  });
});

describe('agent on Slack (plan M5.5, ledger F1, F3)', () => {
  const XOXB = 'xoxb-1234-5678-AbCdEfGhIjKlMnOpQrStUv';
  const SECRET = '8f742231b10e8888abcd99eeeddd85a5';
  it('checks the token with Slack, puts both values on the bot, keeps the owner code to send it', async () => {
    const w = world();
    await w.agent.deploy('a1', null, 'Oleg');
    const first = w.blob();
    expect((await w.agent.slack('a1', XOXB, SECRET, 'Oleg')).slack).toEqual({ team: 'Acme', bot: 'agent', code: 'OWNERCODE', open: 'https://slack.com/app_redirect?app=A1&team=T1' });
    const auth = w.calls.find(c => c.url === 'https://slack.com/api/auth.test');
    expect(auth.init.headers.authorization).toBe(`Bearer ${XOXB}`);
    const meta = await metadata(w.calls.filter(c => c.init.method === 'PUT').at(-1));
    const secret = n => meta.bindings.find(b => b.name === n)?.text;
    expect([secret('SLACK_BOT_TOKEN'), secret('SLACK_SIGNING_SECRET'), secret('ADMIN_SECRET')]).toEqual([XOXB, SECRET, first.admin]);
    expect(JSON.parse(w.calls.find(c => c.url === `${URL_}/admin/owner`).init.body)).toEqual({ name: 'Oleg' });
    expect((await w.agent.status()).slack).toEqual({ team: 'Acme', bot: 'agent', code: 'OWNERCODE', open: 'https://slack.com/app_redirect?app=A1&team=T1' });
  });
  it('refuses a value that is not Slack’s, before touching Cloudflare', async () => {
    const w = world({ slackMe: { ok: false, error: 'invalid_auth' } });
    await w.agent.deploy('a1', null, 'Oleg');
    const puts = () => w.calls.filter(c => c.init.method === 'PUT').length;
    await expect(w.agent.slack('a1', 'xoxp-user-token', SECRET, 'Oleg')).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('xoxb-') });
    await expect(w.agent.slack('a1', XOXB, 'not-a-secret', 'Oleg')).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('Signing Secret') });
    await expect(w.agent.slack('a1', XOXB, SECRET, 'Oleg')).rejects.toMatchObject({ code: 'invalid', message: "Slack didn't accept that token" });
    expect(puts()).toBe(1); // only the install
  });
  it('a later Telegram install keeps Slack', async () => {
    const w = world();
    await w.agent.deploy('a1', null, 'Oleg');
    await w.agent.slack('a1', XOXB, SECRET, 'Oleg');
    await w.agent.deploy('a1', TOKEN);
    const meta = await metadata(w.calls.filter(c => c.init.method === 'PUT').at(-1));
    expect(meta.bindings.map(b => b.name)).toEqual(expect.arrayContaining(['BOT_TOKEN', 'SLACK_BOT_TOKEN', 'SLACK_SIGNING_SECRET']));
  });
  it('slackSetup: the create-app link; a bot installed before Slack support is uploaded again first, its secrets kept', async () => {
    const old = world({ slackReady: false });
    await old.agent.deploy('a1', TOKEN);
    const before = old.blob();
    expect(await old.agent.slackSetup('a1')).toEqual({ url: `${URL_}/slack/setup` });
    const puts = old.calls.filter(c => c.init.method === 'PUT');
    expect(puts).toHaveLength(2);
    const meta = await metadata(puts[1]);
    expect(meta.bindings.find(b => b.name === 'BOT_TOKEN').text).toBe(TOKEN);
    expect(meta.bindings.find(b => b.name === 'ADMIN_SECRET').text).toBe(before.admin);
    const current = world();
    await current.agent.deploy('a1', null, 'Oleg');
    await current.agent.slackSetup('a1');
    expect(current.calls.filter(c => c.init.method === 'PUT')).toHaveLength(1); // already serves it: nothing to upload
  });
  it('owner: whether the owner has sent the code yet, and from which app', async () => {
    const w = world();
    await w.agent.deploy('a1', null, 'Oleg');
    expect(await w.agent.owner()).toEqual({ owner: { name: 'Oleg', app: 'slack' } });
  });
});

