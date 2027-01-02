// Agent (PROTOTYPE, owner 2026-11-30, experiment/agent-tab; plan M4.2–M4.4): installs the Telegram bot (studio/) on the
// owner's Cloudflare with Starquix's own sign-in (spike J-S4: the current scopes are enough), points their Telegram bot
// at it, and makes the one-time code that registers them as its owner. One bot per account.
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse } from '@babel/parser';
import { COMPATIBILITY_DATE, siteSlug } from './cloudflare.mjs';

export const AGENT_WORKER = 'starquix-agent';
const fail = (code, message) => Object.assign(new Error(message), { code });
const secret = () => randomBytes(32).toString('base64url');
const sha256 = data => createHash('sha256').update(data).digest('hex');
/** The bot's identity: the name and bytes of every module. */
const hash = modules => sha256(JSON.stringify(modules.map(m => [m.name, sha256(m.data)])));

const MAIN = 'worker.js';
const TYPES = { '.js': 'application/javascript+module', '.wasm': 'application/wasm' };
/** The bot in `dir` (studio's wrangler bundle): worker.js, then every module it statically imports by a `./` name.
 *  Rejects when one is missing. Parsed, not searched: the bundle has `import('./get')` in a comment. */
export async function readAgentBundle(dir) {
  const read = async name => {
    const type = TYPES[path.extname(name)];
    if (!type) throw new Error(`${name}: no upload type for this module`);
    return { name, type, data: await readFile(path.join(dir, name)) };
  };
  const main = await read(MAIN);
  const imports = parse(main.data.toString('utf8'), { sourceType: 'module' }).program.body.map(n => n.source?.value);
  const names = new Set(imports.filter(s => s?.startsWith('./')).map(s => s.slice(2)));
  names.delete(MAIN);
  return [main, ...await Promise.all([...names].map(read))];
}

/** An upload's form: Cloudflare's `meta` and the bot's modules, each part named as worker.js imports it. */
function form(meta, modules) {
  const f = new FormData();
  f.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  for (const { name, type, data } of modules) f.append(name, new Blob([data], { type }), name);
  return f;
}
/** After an upload, workers.dev serves Cloudflare's own 404 page for a few seconds (J-S4: 7 s) before the bot answers. */
const WAIT_TRIES = 45; const WAIT_MS = 2000;
const timeout = ms => ({ signal: AbortSignal.timeout(ms) }); // a hung connection must not hold Set up Agent forever

/** store/crypto: like the sign-ins (keychain-encrypted file in userData). bundle: the bot's modules (readAgentBundle). */
export function createAgent({ cloudflare, store, crypto, bundle, fetch = globalThis.fetch, wait = ms => new Promise(r => setTimeout(r, ms)) }) {
  const load = async () => { const b = await store.read(); try { return b ? JSON.parse(crypto.decrypt(b)) : null; } catch { return null; } };
  const save = s => store.write(crypto.encrypt(JSON.stringify(s)));
  const scripts = a => cloudflare.call(`/accounts/${a}/workers/scripts`);
  const code = () => bundle().catch(() => { throw fail('not-configured', "This build doesn't include the bot"); });
  /** What this app put on Cloudflare: its bot's hash and the etag Cloudflare gave that upload (Cloudflare's hash of it). */
  const shipped = async (a, modules) => ({ code: hash(modules), etag: (await scripts(a)).body.result?.find(w => w.id === AGENT_WORKER)?.etag ?? null });
  /** `{ modules }` = this app's bot, when the bot on account `a` is another one (an older app's, another build's, an upload by
   *  hand); null when it is this app's, or there is none here (not installed, or on another account). */
  async function stale(a) {
    const s = await load();
    if (!s) return null;
    const [{ body }, modules] = await Promise.all([scripts(a), code()]);
    const live = body.result?.find(w => w.id === AGENT_WORKER);
    return live && (s.shipped?.code !== hash(modules) || s.shipped.etag !== (live.etag ?? null)) ? { modules } : null;
  }
  let updating = null;
  async function telegram(token, method, body) {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}), ...timeout(10_000) });
    const j = await r.json().catch(() => ({}));
    if (j.ok) return j.result;
    throw method === 'getMe' ? fail('invalid', "Telegram didn't accept that token") : fail('error', `Telegram ${method}: ${j.description ?? r.status}`);
  }

  /** The bot's admin API: the app is its only caller (its secret is in agent.bin). */
  async function admin(path, init = {}) {
    const s = await load();
    if (!s) throw fail('invalid', 'Install Agent first');
    const r = await fetch(`${s.url}${path}`, { ...init, headers: { authorization: `Bearer ${s.admin}`, 'content-type': 'application/json' }, ...timeout(10_000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw fail(r.status === 409 ? 'invalid' : 'error', j.error ?? `Agent answered ${r.status}`);
    return j;
  }

  return {
    /** `link` = connected: the owner's Open Telegram link (its one-time code). */
    async status() { const s = await load(); return s ? { bot: s.bot, link: s.link ?? null } : null; },

    /** The Cloudflare step on account `a`: upload the bot (its secrets kept across re-installs), turn on workers.dev, wait. */
    async deploy(a, token) {
      const me = await telegram(token, 'getMe');
      const [prev, list, modules, existingSub] = await Promise.all([load(), scripts(a), code(), cloudflare.subdomain(a)]);
      // 19: an account without a workers.dev address gets one, as a first publish does
      const sub = existingSub ?? await cloudflare.createSubdomain(a, siteSlug(me.username));
      const admin = prev?.admin ?? secret(); const webhook = prev?.webhook ?? secret();
      const existing = list.body.result?.find(w => w.id === AGENT_WORKER);
      const meta = { main_module: MAIN, compatibility_date: COMPATIBILITY_DATE, compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
        limits: { cpu_ms: 300000 }, observability: { enabled: true },
        ...(existing?.migration_tag ? {} : { migrations: { new_tag: 'v1', new_sqlite_classes: ['Site', 'Directory'] } }),
        // shortcut: studio/wrangler.jsonc by hand, without its Artifacts binding (sites move to GitHub with plan M2)
        bindings: [
          { type: 'durable_object_namespace', name: 'SITE', class_name: 'Site' },
          { type: 'durable_object_namespace', name: 'DIRECTORY', class_name: 'Directory' },
          { type: 'ai', name: 'AI' }, { type: 'browser', name: 'BROWSER' },
          { type: 'secret_text', name: 'BOT_TOKEN', text: token }, { type: 'secret_text', name: 'WEBHOOK_SECRET', text: webhook },
          { type: 'secret_text', name: 'ADMIN_SECRET', text: admin },
          { type: 'plain_text', name: 'MODEL', text: '@cf/zai-org/glm-5.3' }, { type: 'plain_text', name: 'DAILY_TOKENS', text: '2000000' }] };
      await cloudflare.call(`/accounts/${a}/workers/scripts/${AGENT_WORKER}`, { method: 'PUT', body: form(meta, modules) });
      await cloudflare.enableWorkersDev(a, AGENT_WORKER);
      const url = `https://${AGENT_WORKER}.${sub}.workers.dev`;
      for (let i = 0; ; i++) {
        const r = await fetch(`${url}/`, timeout(5000)).catch(() => null);
        if (r?.status === 404 && (await r.text()).trim() === 'not found') break; // the bot's own answer
        await r?.body?.cancel?.();
        if (i >= WAIT_TRIES) throw fail('not-answering', "The bot was uploaded but doesn't answer yet. Try again in a minute.");
        await wait(WAIT_MS);
      }
      await save({ token, bot: me.username, admin, webhook, url, shipped: await shipped(a, modules) });
      return { bot: me.username };
    },

    /** This app's bot onto an installed Agent whose bot on Cloudflare is another one: `{ outdated }`; `check` only says.
     *  Code only (Cloudflare's content upload), so the bot's bindings, secrets and storage stay — no Telegram token needed.
     *  shortcut: a bot that needs a new binding or storage class needs Install again; upgrade to a settings upload then. */
    update(a, check = false) {
      if (check) return stale(a).then(o => ({ outdated: !!o }));
      return updating ??= stale(a).then(async o => {
        if (!o) return { outdated: false };
        await cloudflare.call(`/accounts/${a}/workers/scripts/${AGENT_WORKER}/content`, { method: 'PUT', body: form({ main_module: MAIN }, o.modules) });
        await save({ ...(await load()), shipped: await shipped(a, o.modules) });
        return { outdated: true };
      }).finally(() => { updating = null; });
    },

    /** The Telegram step: the bot's updates go to the Worker; the owner's one-time code rides on the Open Telegram link. */
    async connect(name) {
      const s = await load();
      if (!s) throw fail('invalid', 'Set up Agent first');
      await telegram(s.token, 'setWebhook', { url: `${s.url}/tg`, secret_token: s.webhook, allowed_updates: ['message', 'callback_query'],
        max_connections: 1, drop_pending_updates: true });
      const { code } = await admin('/admin/owner', { method: 'POST', body: JSON.stringify({ name }) });
      const link = `https://t.me/${s.bot}?start=${code}`;
      await save({ ...s, link });
      return { link };
    },

    /** Allow access: the one-time link that has GitHub create Agent's app, then install it (studio worker.ts). */
    githubStart: () => admin('/admin/github/start', { method: 'POST' }),
    /** `{ app: slug | null, installation: id | null }` — Allow access is done once there is an installation. */
    github: () => admin('/admin/github'),
    /** Connect a site (plan M4.6): repo, branch, installation, live and preview addresses. */
    addSite: cfg => admin('/admin/sites', { method: 'POST', body: JSON.stringify(cfg) }),
    /** The commit Cloudflare's last build of `url` came from (the build writes sq-build.txt), or null: no build yet. */
    async built(url) {
      const r = await fetch(`${url}/sq-build.txt?t=${Date.now()}`, { headers: { 'cache-control': 'no-cache' }, ...timeout(10_000) }).catch(() => null);
      return r?.ok ? ((await r.text()).trim() || null) : null;
    },
  };
}
