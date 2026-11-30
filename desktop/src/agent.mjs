// Agent (PROTOTYPE, owner 2026-11-30, experiment/agent-tab; plan M4.2–M4.4): installs the Telegram bot (studio/) on the
// owner's Cloudflare with Starquix's own sign-in (spike J-S4: the current scopes are enough), points their Telegram bot
// at it or takes their Slack app's two values (plan M5.5), and makes the one-time code that registers them as its owner.
// One bot per account.
import { randomBytes } from 'node:crypto';
import { COMPATIBILITY_DATE, siteSlug } from './cloudflare.mjs';

export const AGENT_WORKER = 'starquix-agent';
const fail = (code, message) => Object.assign(new Error(message), { code });
const secret = () => randomBytes(32).toString('base64url');
/** After an upload, workers.dev serves Cloudflare's own 404 page for a few seconds (J-S4: 7 s) before the bot answers. */
const WAIT_TRIES = 45; const WAIT_MS = 2000;
const timeout = ms => ({ signal: AbortSignal.timeout(ms) }); // a hung connection must not hold Set up Agent forever

/** store/crypto: like the sign-ins (keychain-encrypted file in userData). bundle: the bot's module (studio's wrangler bundle). */
export function createAgent({ cloudflare, store, crypto, bundle, fetch = globalThis.fetch, wait = ms => new Promise(r => setTimeout(r, ms)) }) {
  const load = async () => { const b = await store.read(); try { return b ? JSON.parse(crypto.decrypt(b)) : null; } catch { return null; } };
  const save = s => store.write(crypto.encrypt(JSON.stringify(s)));
  async function telegram(token, method, body) {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}), ...timeout(10_000) });
    const j = await r.json().catch(() => ({}));
    if (j.ok) return j.result;
    throw method === 'getMe' ? fail('invalid', "Telegram didn't accept that token") : fail('error', `Telegram ${method}: ${j.description ?? r.status}`);
  }
  async function slackApi(token, method, args = {}) {
    const r = await fetch(`https://slack.com/api/${method}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: new URLSearchParams(args), ...timeout(10_000) });
    return r.json().catch(() => ({}));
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

  /** Upload the bot to account `a` with saved state `s` (every chat app's secrets: an upload replaces them all), turn on
   *  workers.dev, and wait for the bot itself to answer. */
  async function upload(a, s, hint) {
    const [list, code, existingSub] = await Promise.all([cloudflare.call(`/accounts/${a}/workers/scripts`),
      bundle().catch(() => { throw fail('not-configured', "This build doesn't include the bot"); }), cloudflare.subdomain(a)]);
    // 19: an account without a workers.dev address gets one, as a first publish does
    const sub = existingSub ?? await cloudflare.createSubdomain(a, siteSlug(hint));
    const existing = list.body.result?.find(w => w.id === AGENT_WORKER);
    const meta = { main_module: 'worker.js', compatibility_date: COMPATIBILITY_DATE, compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
      limits: { cpu_ms: 300000 }, observability: { enabled: true },
      ...(existing?.migration_tag ? {} : { migrations: { new_tag: 'v1', new_sqlite_classes: ['Site', 'Directory'] } }),
      // shortcut: studio/wrangler.jsonc by hand, without its Artifacts binding (sites move to GitHub with plan M2)
      bindings: [
        { type: 'durable_object_namespace', name: 'SITE', class_name: 'Site' },
        { type: 'durable_object_namespace', name: 'DIRECTORY', class_name: 'Directory' },
        { type: 'ai', name: 'AI' }, { type: 'browser', name: 'BROWSER' },
        ...(s.token ? [{ type: 'secret_text', name: 'BOT_TOKEN', text: s.token }] : []),
        ...(s.slack ? [{ type: 'secret_text', name: 'SLACK_BOT_TOKEN', text: s.slack.token }, { type: 'secret_text', name: 'SLACK_SIGNING_SECRET', text: s.slack.secret }] : []),
        { type: 'secret_text', name: 'WEBHOOK_SECRET', text: s.webhook }, { type: 'secret_text', name: 'ADMIN_SECRET', text: s.admin },
        { type: 'plain_text', name: 'MODEL', text: '@cf/zai-org/glm-5.3' }, { type: 'plain_text', name: 'DAILY_TOKENS', text: '2000000' }] };
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
    form.append('worker.js', new Blob([code], { type: 'application/javascript+module' }), 'worker.js');
    await cloudflare.call(`/accounts/${a}/workers/scripts/${AGENT_WORKER}`, { method: 'PUT', body: form });
    await cloudflare.enableWorkersDev(a, AGENT_WORKER);
    const url = `https://${AGENT_WORKER}.${sub}.workers.dev`;
    for (let i = 0; ; i++) {
      const r = await fetch(`${url}/`, timeout(5000)).catch(() => null);
      if (r?.status === 404 && (await r.text()).trim() === 'not found') break; // the bot's own answer
      await r?.body?.cancel?.();
      if (i >= WAIT_TRIES) throw fail('cloudflare', "The bot was uploaded but doesn't answer yet. Try again in a minute.");
      await wait(WAIT_MS);
    }
    await save({ ...s, url });
  }

  /** `link` = connected: the owner's Open Telegram link (its one-time code); `slack`: the Slack app and the owner's code. */
  async function status() {
    const s = await load();
    return s ? { bot: s.bot ?? null, link: s.link ?? null, url: s.url, slack: s.slack ? { team: s.slack.team, bot: s.slack.bot, code: s.slack.code, open: s.slack.open } : null } : null;
  }

  return {
    status,

    /** The install step on account `a`, with a Telegram bot's `token` or none (Slack comes after: its app needs this bot's
     *  address). Secrets are kept across re-installs. `hint` names a new workers.dev address when there is no bot. */
    async deploy(a, token, hint) {
      const me = token ? await telegram(token, 'getMe') : null;
      const prev = await load();
      await upload(a, { ...prev, admin: prev?.admin ?? secret(), webhook: prev?.webhook ?? secret(), ...(me && { token, bot: me.username }) }, me?.username ?? hint ?? 'agent');
      return { bot: me?.username ?? null };
    },

    /** Slack's create-app link (F1), served by the bot with its manifest. A bot installed before Slack support doesn't serve
     *  it (Slack would check an address that doesn't answer), so it is uploaded again first, its data and secrets kept. */
    async slackSetup(a) {
      const s = await load();
      if (!s) throw fail('invalid', 'Install Agent first');
      const r = await fetch(`${s.url}/slack/setup`, { redirect: 'manual', ...timeout(10_000) }).catch(() => null);
      if (r?.status !== 302) await upload(a, s, s.bot ?? 'agent');
      return { url: `${s.url}/slack/setup` };
    },

    /** The Slack step (F1): the Bot User OAuth Token and the Signing Secret of the app made from the bot's manifest. Both
     *  checked (the token with Slack, the secret by its shape: Slack can't check it), put on the bot, then the owner's code,
     *  which the owner sends the bot in a direct message (F3). Answers the new status. */
    async slack(a, token, signing, name) {
      const s = await load();
      if (!s) throw fail('invalid', 'Install Agent first');
      if (!/^xoxb-[\w-]+$/.test(token)) throw fail('invalid', "That isn't the Bot User OAuth Token: it starts with xoxb-");
      if (!/^[0-9a-f]{32}$/.test(signing)) throw fail('invalid', "That isn't the Signing Secret: 32 letters and digits, under Basic Information");
      const me = await slackApi(token, 'auth.test');
      if (!me.ok) throw fail('invalid', "Slack didn't accept that token");
      const app = (await slackApi(token, 'bots.info', { bot: me.bot_id ?? '' })).bot?.app_id; // opens the bot's direct messages
      const open = app ? `https://slack.com/app_redirect?app=${app}&team=${me.team_id}` : `https://app.slack.com/client/${me.team_id}`;
      const slack = { token, secret: signing, team: me.team, bot: me.user, open };
      await upload(a, { ...s, slack }, s.bot ?? name);
      const { code } = await admin('/admin/owner', { method: 'POST', body: JSON.stringify({ name }) });
      await save({ ...(await load()), slack: { ...slack, code } });
      return status();
    },

    /** Whether the owner has sent the bot their code, and from which app. */
    owner: () => admin('/admin/owner'),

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
