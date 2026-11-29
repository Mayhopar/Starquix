// Entry: Telegram webhook + the CLI's admin API (plan task 7).
import { json } from './directory';
import type { Env as SiteEnv, SiteConfig } from './site';
import { telegram } from './telegram';

export { Directory } from './directory';
export { Site } from './site';

export interface Env extends SiteEnv { SITE: DurableObjectNamespace; WEBHOOK_SECRET: string; ADMIN_SECRET: string }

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

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/; // ≤ 48: a button's data `x:<12-char sha>:<id>` must fit Telegram's 64 bytes
/** The admin body for a site, or an error message (the CLI is the only caller, but it is still a trust boundary). */
export function siteConfig(b: any): SiteConfig | string {
  if (!b || !ID.test(b.id ?? '')) return 'id: lowercase letters, digits, dashes, at most 48';
  for (const k of ['name', 'repo', 'remote', 'worker', 'liveUrl', 'previewHost'] as const) if (typeof b[k] !== 'string' || !b[k]) return `${k} required`;
  for (const k of ['remote', 'liveUrl'] as const) if (!/^https:\/\//.test(b[k])) return `${k} must be https`;
  if (typeof b.clients !== 'boolean') return 'clients must be true or false';
  return { id: b.id, name: b.name, repo: b.repo, remote: b.remote, worker: b.worker, liveUrl: b.liveUrl.replace(/\/+$/, ''), previewHost: b.previewHost, clients: b.clients };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'POST' && url.pathname === '/tg') {
      if (!same(req.headers.get('x-telegram-bot-api-secret-token'), env.WEBHOOK_SECRET)) return new Response('forbidden', { status: 403 });
      const update = await req.json().catch(() => null);
      try {
        const route = await post(directory(env), '/route', update);
        const tg = telegram(env.BOT_TOKEN);
        if (route.callback) await tg.answer(route.callback).catch(() => {});
        if (route.kind === 'reply') await tg.send(route.chat, route.text, route.buttons);
        if (route.kind === 'site') await post(site(env, route.site), '/update', { update: route.update ?? update, paired: !!route.paired, role: route.role });
      } catch (e: any) { console.error('[studio webhook]', e?.stack ?? e); } // 200 anyway: the update id is recorded, a retry would be dropped
      return new Response('ok');
    }
    if (url.pathname.startsWith('/admin/')) {
      if (!same(req.headers.get('authorization')?.replace(/^Bearer /, '') ?? null, env.ADMIN_SECRET)) return json({ error: 'unauthorized' }, 401);
      if (req.method === 'POST' && url.pathname === '/admin/owner') {
        const r = await post(directory(env), '/owner-code', await req.json().catch(() => ({})));
        return json(r, r.error ? 400 : 200);
      }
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
