// Entry: the Telegram and Slack webhooks, the app's admin API, and the setup pages (GitHub's Allow access, Slack's app).
import { json } from './directory';
import { GITHUB_HEADERS } from './github-app';
import { chatsFor, type Env as SiteEnv, type SiteConfig } from './site';
import { appOf, type Id, type Incoming } from './chat';
import { fromSlackAction, fromSlackEvent, slack, slackManifest, verifySlack } from './slack';
import { fromTelegram } from './telegram';

export { Directory } from './directory';
export { Site } from './site';

export interface Env extends SiteEnv { SITE: DurableObjectNamespace; WEBHOOK_SECRET: string; ADMIN_SECRET: string; SLACK_SIGNING_SECRET?: string }

/** Constant-time string compare (secrets from headers). */
export function same(a: string | null, b: string | undefined) {
  if (!a || !b) return false;
  const x = new TextEncoder().encode(a); const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
const post = (stub: DurableObjectStub, path: string, body: unknown) =>
  stub.fetch(`https://do${path}`, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json() as Promise<any>);
const directory = (env: Env) => env.DIRECTORY.get(env.DIRECTORY.idFromName('directory'));
const site = (env: Env, id: string) => env.SITE.get(env.SITE.idFromName(id));

const BRANCH = /^(?!-)(?!.*\.\.)[\w./-]{1,100}$/;
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/; // ≤ 48: a button's data `x:<12-char sha>:<id>` must fit Telegram's 64 bytes
const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
/** The admin body for a site, or an error message (the app is the only caller, but it is still a trust boundary). */
export function siteConfig(b: any): SiteConfig | string {
  if (!b || !ID.test(b.id ?? '')) return 'id: lowercase letters, digits, dashes, at most 48';
  for (const k of ['name', 'liveUrl', 'previewHost'] as const) if (typeof b[k] !== 'string' || !b[k]) return `${k} required`;
  if (typeof b.repo !== 'string' || !REPO.test(b.repo)) return 'repo: owner/name';
  if (b.branch !== undefined && !(typeof b.branch === 'string' && BRANCH.test(b.branch))) return 'branch: a git branch name';
  if (!Number.isSafeInteger(b.installation) || b.installation <= 0) return 'installation: a GitHub installation id';
  if (!/^https:\/\//.test(b.liveUrl)) return 'liveUrl must be https';
  if (typeof b.clients !== 'boolean') return 'clients must be true or false';
  return { id: b.id, name: b.name, repo: b.repo, branch: b.branch ?? 'main', installation: b.installation, liveUrl: b.liveUrl.replace(/\/+$/, ''),
    previewHost: b.previewHost, clients: b.clients };
}

/** One message from any chat app: the Directory decides who may talk to which site, the Site does the change. `nameOf`: the
 *  app's lookup of a sender's name when its messages don't carry it (Slack), asked only for a client's request. */
async function deliver(env: Env, msg: Incoming, nameOf?: (user: Id) => Promise<string>) {
  const route = await post(directory(env), '/route', msg);
  const chat = chatsFor(env);
  if (route.callback) await chat.answer(msg.chat, route.callback).catch(() => {});
  if (route.kind === 'reply') await chat.send(route.chat, route.text, route.buttons);
  if (route.kind !== 'site') return;
  if (route.role === 'client' && !route.paired && !msg.tap && !msg.name && nameOf) msg.name = await nameOf(msg.user);
  await post(site(env, route.site), '/update', { msg: route.msg ?? msg, paired: !!route.paired, role: route.role });
}

const parse = (s: string | null) => { try { return JSON.parse(s ?? ''); } catch { return null; } };
/** Slack's webhooks (F2, F5): signed with the app's signing secret, answered at once (Slack's 3-second rule), the work done after. */
async function slackHook(req: Request, env: Env, ctx: ExecutionContext, events: boolean): Promise<Response> {
  const body = await req.text();
  const ok = await verifySlack(env.SLACK_SIGNING_SECRET, req.headers.get('x-slack-request-timestamp'), req.headers.get('x-slack-signature'), body);
  const b = events ? parse(body) : parse(new URLSearchParams(body).get('payload'));
  // Slack checks the address when the app is created, before Starquix has its signing secret: echoing the challenge reveals nothing
  if (events && b?.type === 'url_verification' && (ok || !env.SLACK_SIGNING_SECRET)) return new Response(String(b.challenge ?? ''));
  if (!ok) return new Response('unauthorized', { status: 401 });
  const msg = events ? fromSlackEvent(b) : fromSlackAction(b);
  const token = env.SLACK_BOT_TOKEN;
  // a retry (same event id) is dropped by the Directory (F6)
  if (msg) ctx.waitUntil(deliver(env, msg, token ? user => slack(token).name(String(user)) : undefined).catch(e => console.error('[studio slack]', e?.stack ?? e)));
  return new Response('');
}

const html = (body: string, status = 200) => new Response(`<!doctype html><meta charset=utf-8><title>Starquix Agent</title><body style="font:16px system-ui;margin:48px;max-width:560px">${body}`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
const EXPIRED = () => html('This link has expired. Start again from Starquix.', 404);

/** Allow access (spike J-S3): the app opens /github/setup?state=… (made by /admin/github/start); GitHub creates Agent's app
 *  from the manifest (Create), comes back to /github/callback, then the install page (pick the repository, Install), then
 *  /github/installed. The pages are public, so every step must carry the live setup's state. */
async function githubPages(env: Env, url: URL): Promise<Response | null> {
  const q = url.searchParams; const dir = directory(env); const state = q.get('state') ?? '';
  if (url.pathname === '/github/setup') {
    if (!(await post(dir, '/github-check', { state })).ok) return EXPIRED();
    const manifest = { name: `starquix-agent-${crypto.randomUUID().slice(0, 6)}`, url: url.origin, public: false,
      hook_attributes: { url: `${url.origin}/github/hook`, active: false },
      redirect_url: `${url.origin}/github/callback`, setup_url: `${url.origin}/github/installed`, setup_on_update: true,
      default_permissions: { contents: 'write', metadata: 'read', statuses: 'read', checks: 'read', deployments: 'read' }, default_events: [] };
    return html(`<p>Opening GitHub…</p><form id=f method=post action="https://github.com/settings/apps/new?state=${encodeURIComponent(state)}">
      <input type=hidden name=manifest value='${JSON.stringify(manifest).replace(/'/g, '&#39;')}'><button>Continue to GitHub</button></form>
      <script>document.getElementById('f').submit()</script>`);
  }
  if (url.pathname === '/github/callback') {
    if (!(await post(dir, '/github-check', { state })).ok) return EXPIRED();
    const r = await fetch(`https://api.github.com/app-manifests/${encodeURIComponent(q.get('code') ?? '')}/conversions`, { method: 'POST', headers: GITHUB_HEADERS });
    const b: any = await r.json().catch(() => ({}));
    if (!r.ok || !b.id || !b.pem) return html(`GitHub didn't create the app (${r.status}). Start again from Starquix.`, 502);
    await post(dir, '/github-app', { state, app: { id: b.id, slug: b.slug, pem: b.pem, owner: b.owner?.login ?? '' } });
    return Response.redirect(`https://github.com/apps/${b.slug}/installations/new?state=${encodeURIComponent(state)}`, 302);
  }
  if (url.pathname === '/github/installed') {
    const r = await post(dir, '/github-installed', { state, installation: q.get('installation_id') });
    return r.ok ? html('<h2>Done ✓</h2><p>Agent can now edit the repository you picked. Go back to Starquix.</p>')
      : EXPIRED();
  }
  return null;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'POST' && url.pathname === '/tg') {
      if (!same(req.headers.get('x-telegram-bot-api-secret-token'), env.WEBHOOK_SECRET)) return new Response('forbidden', { status: 403 });
      const msg = fromTelegram(await req.json().catch(() => null));
      try { if (msg) await deliver(env, msg); } catch (e: any) { console.error('[studio webhook]', e?.stack ?? e); } // 200 anyway: the update id is recorded, a retry would be dropped
      return new Response('ok');
    }
    if (req.method === 'POST' && (url.pathname === '/slack/events' || url.pathname === '/slack/actions')) return slackHook(req, env, ctx, url.pathname === '/slack/events');
    if (req.method === 'GET' && url.pathname === '/slack/setup') // F1: Slack's create-app page, filled in for this bot
      return Response.redirect(`https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest(url.origin)))}`, 302);
    if (req.method === 'GET' && url.pathname.startsWith('/github/')) return (await githubPages(env, url)) ?? new Response('not found', { status: 404 });
    if (url.pathname.startsWith('/admin/')) {
      if (!same(req.headers.get('authorization')?.replace(/^Bearer /, '') ?? null, env.ADMIN_SECRET)) return json({ error: 'unauthorized' }, 401);
      if (req.method === 'GET' && url.pathname === '/admin/owner') {
        const { owner } = await post(directory(env), '/owner', {});
        return json({ owner: owner && { name: owner.name, app: appOf(owner.user) } });
      }
      if (req.method === 'POST' && url.pathname === '/admin/owner') {
        const r = await post(directory(env), '/owner-code', await req.json().catch(() => ({})));
        return json(r, r.error ? 400 : 200);
      }
      if (req.method === 'POST' && url.pathname === '/admin/github/start') { // Allow access: the link the app opens
        const { state } = await post(directory(env), '/github-start', {});
        return json({ url: `${url.origin}/github/setup?state=${encodeURIComponent(state)}` });
      }
      if (url.pathname === '/admin/github') { const g = await post(directory(env), '/github', {}); return json({ app: g.app?.slug ?? null, installation: g.installation }); }
      if (req.method === 'POST' && url.pathname === '/admin/sites') {
        const cfg = siteConfig(await req.json().catch(() => null));
        if (typeof cfg === 'string') return json({ error: cfg }, 400);
        const reg = await post(directory(env), '/site', { id: cfg.id, name: cfg.name, clients: cfg.clients });
        if (reg.error) return json(reg, 409); // A21
        await post(site(env, cfg.id), '/config', cfg);
        return json(await post(directory(env), '/code', { site: cfg.id })); // { code: null } while clients are off
      }
      const one = /^\/admin\/sites\/([a-z0-9-]+)$/.exec(url.pathname);
      if (req.method === 'DELETE' && one) {
        await post(directory(env), '/unsite', { id: one[1] });
        await post(site(env, one[1]), '/off', {}); // B20
        return json({ ok: true });
      }
      const state = /^\/admin\/sites\/([a-z0-9-]+)\/state$/.exec(url.pathname);
      if (state) return json(await post(site(env, state[1]), '/state', {}));
      const link = /^\/admin\/sites\/([a-z0-9-]+)\/link$/.exec(url.pathname);
      if (req.method === 'POST' && link) {
        const r = await post(directory(env), '/code', { site: link[1] });
        return r.code ? json(r) : json({ error: 'clients are off for this site' }, 409); // A15
      }
    }
    return new Response('not found', { status: 404 });
  },
};
