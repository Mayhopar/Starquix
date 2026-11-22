// One per builder: pairing codes, Telegram user → site, the builder's chat, update dedupe (plan task 5).
// setWebhook uses max_connections 1, so update ids arrive in order and "≤ the last seen" means a Telegram retry.
export interface Store {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
}
export type Route = { kind: 'ignore' } | { kind: 'reply'; chat: number; text: string } | { kind: 'site'; site: string; paired?: boolean };
export const BUILDER = '__builder';
// Searching the bot and pressing Start sends a bare /start: point people at the link that carries their code.
export const PRIVATE = 'This bot is private. Open the link your web studio sent you.';
const CODE_MS = 7 * 24 * 3600_000;

export const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
const sha256 = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
  .map(b => b.toString(16).padStart(2, '0')).join('');
const randomCode = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export class Directory {
  private store: Store;
  constructor(ctx: { storage: Store }, _env?: unknown, private now = () => Date.now()) { this.store = ctx.storage; }

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    const body: any = await req.json().catch(() => ({}));
    if (path === '/route') return json(await this.route(body));
    if (path === '/code') return json({ code: await this.code(String(body.site ?? '')) });
    if (path === '/builder') return json({ chat: (await this.store.get<number>('builderChat')) ?? null });
    return json({ error: 'not found' }, 404);
  }

  /** A single-use pairing code for `site` (or BUILDER); only its hash is stored. */
  async code(site: string): Promise<string> {
    if (!site) throw new Error('site required');
    const code = randomCode();
    await this.store.put(`code:${await sha256(code)}`, { site, expires: this.now() + CODE_MS });
    return code;
  }

  async route(update: any): Promise<Route> {
    const id = Number(update?.update_id);
    if (!Number.isFinite(id) || id <= ((await this.store.get<number>('maxUpdate')) ?? -1)) return { kind: 'ignore' };
    await this.store.put('maxUpdate', id);
    const msg = update.message; const cb = update.callback_query;
    const from = msg?.from?.id ?? cb?.from?.id; const chat = msg?.chat?.id ?? cb?.message?.chat?.id;
    if (from == null || chat == null) return { kind: 'ignore' };

    const start = typeof msg?.text === 'string' && /^\/start\s+(\S+)/.exec(msg.text);
    if (start) {
      const key = `code:${await sha256(start[1])}`;
      const hit = await this.store.get<{ site: string; expires: number }>(key);
      if (!hit || hit.expires < this.now()) return { kind: 'reply', chat, text: 'This link has expired or was already used. Ask for a new one.' };
      await this.store.delete(key);
      if (hit.site === BUILDER) {
        await this.store.put('builderChat', chat);
        return { kind: 'reply', chat, text: "You're set up as the builder. I'll send you anything I can't finish for a client." };
      }
      await this.store.put(`user:${from}`, hit.site); // shortcut: one site per Telegram user; pairing again switches site (v2: pick one)
      return { kind: 'site', site: hit.site, paired: true };
    }
    const site = await this.store.get<string>(`user:${from}`);
    if (site) return { kind: 'site', site };
    if (cb) return { kind: 'ignore' };
    if (chat === (await this.store.get<number>('builderChat'))) return { kind: 'reply', chat, text: "You're the builder. Clients talk to me; I forward you what I can't finish." };
    return { kind: 'reply', chat, text: PRIVATE };
  }
}
