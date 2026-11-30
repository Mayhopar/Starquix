// One per user: the owner, the sites and who may talk to them, invite codes, update dedupe
// (docs/plans/2026-11-29-junior-ledger.md, section A). Access is decided here; the change flow is the Site's.
// Messages arrive in the chat-neutral shape (chat.ts), from Telegram or Slack.
import type { Button, Id, Incoming } from './chat';

export interface Store {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
}
export type Role = 'owner' | 'client';
export interface Owner { user: Id; chat: Id; name: string }
export interface SiteEntry { name: string; clients: boolean }
export type Route = { kind: 'ignore' }
  | { kind: 'reply'; chat: Id; text: string; buttons?: Button[][]; callback?: string }
  | { kind: 'site'; site: string; role: Role; paired?: boolean; msg?: Incoming; callback?: string };
export const OWNER = '__owner';
// Searching the bot and pressing Start sends a bare /start: point people at the link that carries their code.
export const PRIVATE = 'This bot is private. Open the link your web studio sent you.';
const TEXT = {
  expired: 'This link has expired or was already used. Ask for a new one.',
  owner: "You're the owner. Write to me to change any of your sites.",
  noSites: 'No sites yet. In Starquix, open a project, then Agent, and turn it on.',
  which: 'Which site?',
  picked: (site: string) => `Now working on ${site}.`,
  direct: (site: string, owner: string) => `${site} is handled by ${owner} directly now.`,
  gone: 'This site is no longer connected to Agent.',
};
const CODE_MS = 7 * 24 * 3600_000;
const SETUP_MS = 3600_000; // a GitHub setup link (Allow access in the app) works for an hour
/** Agent's own GitHub App (spike J-S3): made from a manifest on the owner's account, installed on their repositories. */
export interface GitHubApp { id: number; slug: string; pem: string; owner: string }
const NAME_MAX = 40;
const MAX_BUTTONS = 100; // Telegram's inline keyboard limit (Slack takes 100 in 4 rows of 25)
const RECENT = 200; // Slack event ids kept to spot its retries

export const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
const sha256 = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
  .map(b => b.toString(16).padStart(2, '0')).join('');
/** A one-time code (16 random bytes, base64url): what randomCode makes, so the Slack adapter can tell one from a message. */
export const CODE = /^[\w-]{22}$/;
const randomCode = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** The site a button belongs to: `<action>:<sha>:<site>`, or `s:<site>` from "Which site?". */
const siteOf = (data: string) => { const p = data.split(':'); return p[0] === 's' ? p[1] : p[2]; };

export class Directory {
  private store: Store;
  constructor(ctx: { storage: Store }, _env?: unknown, private now = () => Date.now()) { this.store = ctx.storage; }

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    const body: any = await req.json().catch(() => ({}));
    if (path === '/route') return json(await this.route(body));
    if (path === '/code') return json({ code: await this.code(String(body.site ?? '')) });
    if (path === '/owner') return json({ owner: (await this.store.get<Owner>('owner')) ?? null });
    if (path === '/owner-code') return json(await this.ownerCode(body.name));
    if (path === '/site') return json(await this.addSite(body));
    if (path === '/unsite') return json(await this.removeSite(String(body.id ?? '')));
    if (path === '/github') return json({ app: (await this.store.get<GitHubApp>('githubApp')) ?? null, installation: (await this.store.get<number>('githubInstallation')) ?? null });
    if (path === '/github-start') { const state = randomCode(); await this.store.put('githubSetup', { state, expires: this.now() + SETUP_MS }); return json({ state }); }
    if (path === '/github-check') return json({ ok: await this.setup(body.state) });
    if (path === '/github-app') return json(await this.setup(body.state) ? (await this.store.put('githubApp', body.app), { ok: true }) : { error: 'unknown setup' });
    if (path === '/github-installed') {
      if (!(await this.setup(body.state))) return json({ error: 'unknown setup' });
      await this.store.put('githubInstallation', Number(body.installation)); return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  }

  /** Whether `state` is the live GitHub setup the app started (its pages are public: nothing else may set the app). */
  private async setup(state: unknown) {
    const s = await this.store.get<{ state: string; expires: number }>('githubSetup');
    return !!s && typeof state === 'string' && state === s.state && s.expires > this.now();
  }

  private sites = async () => (await this.store.get<Record<string, SiteEntry>>('sites')) ?? {};

  /** A single-use code for the owner, or for a site whose clients are on (A15); null otherwise. Only its hash is stored. */
  async code(site: string): Promise<string | null> {
    if (site !== OWNER && !(await this.sites())[site]?.clients) return null;
    const code = randomCode();
    await this.store.put(`code:${await sha256(code)}`, { site, expires: this.now() + CODE_MS });
    return code;
  }

  private async ownerCode(raw: unknown) {
    const name = String(raw ?? '').trim();
    if (!name) return { error: 'name required' };
    if (name.length > NAME_MAX) return { error: `name: at most ${NAME_MAX} characters` };
    await this.store.put('ownerName', name);
    const owner = await this.store.get<Owner>('owner');
    if (owner) await this.store.put('owner', { ...owner, name }); // a rename applies at once
    return { code: await this.code(OWNER) };
  }

  private async addSite(b: { id: string; name: string; clients: boolean }) {
    if (b.clients && !(await this.store.get('owner'))) return { error: 'register as owner first' }; // A21
    await this.store.put('sites', { ...(await this.sites()), [b.id]: { name: b.name, clients: !!b.clients } });
    return { ok: true };
  }

  private async removeSite(id: string) {
    const { [id]: _removed, ...rest } = await this.sites();
    await this.store.put('sites', rest); // a remembered owner pick of it is ignored from now on (A11)
    return { ok: true };
  }

  async route(m: Incoming): Promise<Route> {
    if (await this.seen(m.event)) return { kind: 'ignore' };
    if (m.start) return this.pair(m.start, m.user, m.chat);
    const owner = await this.store.get<Owner>('owner');
    if (owner?.user === m.user) return this.fromOwner(m); // A18: checked before client pairings
    return this.fromClient(m, owner);
  }

  /** A retry (A20, F6). Telegram ids arrive in order (setWebhook max_connections 1): ≤ the last seen. Slack's have no order. */
  private async seen(event: number | string) {
    if (typeof event === 'number') {
      if (!Number.isFinite(event) || event <= ((await this.store.get<number>('maxUpdate')) ?? -1)) return true;
      await this.store.put('maxUpdate', event); return false;
    }
    const recent = (await this.store.get<string[]>('recentEvents')) ?? [];
    if (!event || recent.includes(event)) return true;
    await this.store.put('recentEvents', [...recent.slice(1 - RECENT), event]); return false;
  }

  private async pair(code: string, from: Id, chat: Id): Promise<Route> {
    const key = `code:${await sha256(code)}`;
    const hit = await this.store.get<{ site: string; expires: number }>(key);
    if (!hit || hit.expires < this.now()) return { kind: 'reply', chat, text: TEXT.expired };
    await this.store.delete(key);
    if (hit.site === OWNER) {
      await this.store.put('owner', { user: from, chat, name: (await this.store.get<string>('ownerName')) ?? 'the owner' }); // A4: latest wins
      return { kind: 'reply', chat, text: TEXT.owner };
    }
    if (!(await this.sites())[hit.site]?.clients) return { kind: 'reply', chat, text: TEXT.expired }; // A14
    await this.store.put(`user:${from}`, hit.site); // shortcut: one site per client; pairing again switches (A13)
    return { kind: 'site', site: hit.site, role: 'client', paired: true };
  }

  private async fromOwner(m: Incoming): Promise<Route> {
    const sites = await this.sites(); const { chat, tap } = m;
    if (tap) {
      const sid = siteOf(tap.data);
      if (!sites[sid]) return { kind: 'ignore' };
      if (!tap.data.startsWith('s:')) return { kind: 'site', site: sid, role: 'owner' };
      await this.store.put('ownerSite', sid);
      const kept = await this.store.get<Incoming>('kept'); await this.store.delete('kept');
      // kept?.photos: a message kept before T2 (a raw Telegram update) is dropped, not misread
      return kept?.photos ? { kind: 'site', site: sid, role: 'owner', msg: kept, callback: tap.id }
        : { kind: 'reply', chat, text: TEXT.picked(sites[sid].name), callback: tap.id };
    }
    const ids = Object.keys(sites).sort((a, b) => sites[a].name.localeCompare(sites[b].name));
    if (!ids.length) return { kind: 'reply', chat, text: TEXT.noSites };
    const ask = /^\/site\b/i.test(m.text);
    if (!ask && ids.length === 1) return { kind: 'site', site: ids[0], role: 'owner' };
    const picked = await this.store.get<string>('ownerSite');
    if (!ask && picked && sites[picked]) return { kind: 'site', site: picked, role: 'owner' };
    if (ask) await this.store.delete('kept'); else await this.store.put('kept', m); // A8: never retype
    return { kind: 'reply', chat, text: TEXT.which, buttons: ids.slice(0, MAX_BUTTONS).map(sid => [{ text: sites[sid].name, data: `s:${sid}` }]) };
  }

  private async fromClient(m: Incoming, owner?: Owner): Promise<Route> {
    const { chat, tap } = m;
    const sid = await this.store.get<string>(`user:${m.user}`);
    if (!sid) return tap ? { kind: 'ignore' } : { kind: 'reply', chat, text: PRIVATE };
    const site = (await this.sites())[sid];
    if (tap) return site?.clients && siteOf(tap.data) === sid ? { kind: 'site', site: sid, role: 'client' } : { kind: 'ignore' }; // A19
    if (!site) return { kind: 'reply', chat, text: TEXT.gone };
    if (!site.clients) return { kind: 'reply', chat, text: TEXT.direct(site.name, owner?.name ?? 'the owner') };
    return { kind: 'site', site: sid, role: 'client' };
  }
}
