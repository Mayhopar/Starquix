// Entry: Telegram webhook + the CLI's admin API (plan task 7).
import { BUILDER, json } from './directory';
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

const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** The admin body for a site, or an error message (the CLI is the only caller, but it is still a trust boundary). */
export function siteConfig(b: any): SiteConfig | string {
  if (!b || !ID.test(b.id ?? '')) return 'id: lowercase letters, digits, dashes';
  for (const k of ['name', 'repo', 'remote', 'worker', 'liveUrl', 'previewHost'] as const) if (typeof b[k] !== 'string' || !b[k]) return `${k} required`;
  for (const k of ['remote', 'liveUrl'] as const) if (!/^https:\/\//.test(b[k])) return `${k} must be https`;
  return { id: b.id, name: b.name, repo: b.repo, remote: b.remote, worker: b.worker, liveUrl: b.liveUrl.replace(/\/+$/, ''), previewHost: b.previewHost };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'POST' && url.pathname === '/tg') {
      if (!same(req.headers.get('x-telegram-bot-api-secret-token'), env.WEBHOOK_SECRET)) return new Response('forbidden', { status: 403 });
      const update = await req.json().catch(() => null);
      try {
        const route = await post(directory(env), '/route', update);
        if (route.kind === 'reply') await telegram(env.BOT_TOKEN).send(route.chat, route.text);
        if (route.kind === 'site') await post(site(env, route.site), '/update', { update, paired: !!route.paired });
      } catch (e: any) { console.error('[studio webhook]', e?.stack ?? e); } // 200 anyway: the update id is recorded, a retry would be dropped
      return new Response('ok');
    }
    if (url.pathname.startsWith('/admin/')) {
      if (!same(req.headers.get('authorization')?.replace(/^Bearer /, '') ?? null, env.ADMIN_SECRET)) return json({ error: 'unauthorized' }, 401);
      if (req.method === 'POST' && url.pathname === '/admin/sites') {
        const cfg = siteConfig(await req.json().catch(() => null));
        if (typeof cfg === 'string') return json({ error: cfg }, 400);
        await post(site(env, cfg.id), '/config', cfg);
        return json(await post(directory(env), '/code', { site: cfg.id }));
      }
      const state = /^\/admin\/sites\/([a-z0-9-]+)\/state$/.exec(url.pathname);
      if (state) return json(await post(site(env, state[1]), '/state', {}));
      const link = /^\/admin\/sites\/([a-z0-9-]+)\/link$/.exec(url.pathname);
      if (req.method === 'POST' && link) return json(await post(directory(env), '/code', { site: link[1] }));
      if (req.method === 'POST' && url.pathname === '/admin/builder-code') return json(await post(directory(env), '/code', { site: BUILDER }));
    }
    return new Response('not found', { status: 404 });
  },
};
