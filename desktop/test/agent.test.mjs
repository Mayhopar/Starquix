// Agent install (prototype, owner 2026-11-30; plan M4.2–M4.4, spike J-S4): the bot uploaded with Starquix's own Cloudflare
// sign-in, the Telegram bot pointed at it, the owner's one-time code.
import { describe, expect, it, vi } from 'vitest';
import { AGENT_WORKER, createAgent } from '../src/agent.mjs';

const TOKEN = '7731906145:AAFk2Jx9QwErTyUiOpAsDfGhJkLzXcVbNm1';
const URL_ = `https://${AGENT_WORKER}.oleg.workers.dev`;
const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

/** Telegram answers getMe/setWebhook; the Worker answers its own 404 after `warmup` Cloudflare pages. */
function world({ me = { ok: true, result: { username: 'acme_bot' } }, warmup = 1, migrationTag = null, saved = null, sub = 'oleg', bundle = async () => 'export default {}' } = {}) {
  const calls = []; let pages = warmup; let blob = saved && JSON.stringify(saved);
  // The bot on Cloudflare: each upload gives it a new etag (Cloudflare's hash of its code)
  let live = migrationTag ? { id: AGENT_WORKER, migration_tag: migrationTag, etag: 'theirs' } : null; let uploads = 0;
  const fetch = vi.fn(async (url, init = {}) => {
    calls.push({ url, init });
    if (url.includes('/getMe')) return res(me);
    if (url.includes('api.telegram.org')) return res({ ok: true, result: true });
    if (url === `${URL_}/`) return pages-- > 0 ? res('<!DOCTYPE html>', 404) : res('not found', 404);
    if (url === `${URL_}/admin/owner`) return res({ code: 'OWNERCODE' });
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
      if (path === '/accounts/a1/workers/scripts' && !init.method) return { status: 200, body: { result: live ? [{ ...live }] : [] } };
      if (init.method === 'PUT') live = { id: AGENT_WORKER, migration_tag: 'v1', etag: `e${++uploads}` };
      return { status: 200, body: { success: true, result: {} } };
    }),
    enableWorkersDev: vi.fn(async () => {}),
    subdomain: vi.fn(async () => sub),
    createSubdomain: vi.fn(async () => 'oleg'),
  };
  const store = { read: async () => blob, write: async v => { blob = v; }, clear: async () => { blob = null; } };
  const agent = createAgent({ cloudflare, store, crypto: { encrypt: s => s, decrypt: s => s }, bundle, fetch, wait: async () => {} });
  return { agent, calls, cloudflare, blob: () => (blob ? JSON.parse(blob) : null), worker: () => live };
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
    expect(await w.agent.status()).toEqual({ bot: 'acme_bot', link: null }); // uploaded, not connected yet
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
    expect(await w.agent.status()).toEqual({ bot: 'acme_bot', link: 'https://t.me/acme_bot?start=OWNERCODE' }); // every project sees it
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
});

describe('agent update: this app\'s bot onto an existing install', () => {
  // Installed by another build (2026-12-01: the live bot came from the parked Slack branch): this app never uploaded it
  const INSTALLED = { token: TOKEN, bot: 'acme_bot', admin: 'A', webhook: 'W', url: URL_, link: 'L' };
  const puts = w => w.calls.filter(c => c.init.method === 'PUT');

  it('replaces another bot\'s code only (bindings, secrets and storage stay), without the Telegram token; a check uploads nothing', async () => {
    const w = world({ migrationTag: 'v1', saved: INSTALLED });
    expect(await w.agent.update('a1', true)).toEqual({ outdated: true });
    expect(puts(w)).toHaveLength(0);
    expect(await w.agent.update('a1')).toEqual({ outdated: true });
    expect(puts(w).map(c => c.url)).toEqual([`/accounts/a1/workers/scripts/${AGENT_WORKER}/content`]);
    expect(await metadata(puts(w)[0])).toEqual({ main_module: 'worker.js' }); // no bindings: Cloudflare keeps them
    expect(await puts(w)[0].init.body.get('worker.js').text()).toBe('export default {}');
    expect(w.calls.some(c => String(c.url).includes('api.telegram.org'))).toBe(false);
    expect(w.blob()).toMatchObject(INSTALLED); // the install itself is kept
    expect(await w.agent.update('a1')).toEqual({ outdated: false }); // now the same bot
    expect(puts(w)).toHaveLength(1);
  });

  it('a newer bot in the app, or another upload to Cloudflare, makes it outdated again', async () => {
    let code = 'export default { v: 1 }';
    const w = world({ migrationTag: 'v1', saved: INSTALLED, bundle: async () => code });
    await w.agent.update('a1');
    code = 'export default { v: 2 }'; // the app was updated
    expect(await w.agent.update('a1')).toEqual({ outdated: true });
    expect(await puts(w)[1].init.body.get('worker.js').text()).toBe(code);
    w.worker().etag = 'hand-patched'; // someone uploaded another bot
    expect(await w.agent.update('a1', true)).toEqual({ outdated: true });
  });

  it('right after Install it is up to date: deploy records the bot it uploaded', async () => {
    const w = world();
    await w.agent.deploy('a1', TOKEN);
    expect(await w.agent.update('a1')).toEqual({ outdated: false });
    expect(puts(w)).toHaveLength(1); // the install's own upload
  });

  it('nothing to update before an install, or when this Cloudflare account has no bot (installed on another one)', async () => {
    expect(await world({ migrationTag: 'v1' }).agent.update('a1')).toEqual({ outdated: false });
    const w = world({ saved: INSTALLED });
    expect(await w.agent.update('a1')).toEqual({ outdated: false });
    expect(puts(w)).toHaveLength(0);
  });

  it('two at once (the window and the app\'s start) upload it once', async () => {
    const w = world({ migrationTag: 'v1', saved: INSTALLED });
    expect(await Promise.all([w.agent.update('a1'), w.agent.update('a1')])).toEqual([{ outdated: true }, { outdated: true }]);
    expect(puts(w)).toHaveLength(1);
  });
});
