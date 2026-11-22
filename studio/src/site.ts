// One per client site: the change state machine (plan task 6). Requests run from alarms so the webhook answers at once.
// idle → working (agent edits a branch) → building (poll the preview's sq-build.txt) → preview [Publish] [Change]
//   → publishing (fast-forward main, poll the live site) → idle with [Undo] → undoing.
// Only the Publish / Undo buttons ever move main (design D6).
import { BudgetError, runAgent, type AgentResult, type Ai } from './agent';
import { json, type Store } from './directory';
import { Repo, remoteHead, revert, type Remote } from './repo';
import { telegram, type Button, type Telegram } from './telegram';

export interface SiteConfig { id: string; name: string; repo: string; remote: string; worker: string; liveUrl: string; previewHost: string }
interface Change { chat: number; requests: string[]; photos: string[]; allPhotos: string[]; branch: string; base?: string; commit?: string; url?: string; summary?: string }
type Live = { commit: string; chat: number };
export type State =
  | { kind: 'idle'; live?: Live }
  | { kind: 'working'; change: Change }
  | { kind: 'building'; change: Change; since: number }
  | { kind: 'preview'; change: Change }
  | { kind: 'publishing'; change: Change; since: number; pushed: boolean }
  | { kind: 'undoing'; live: Live; since: number; revert?: string };
interface Msg { chat: number; text: string; photos: string[] }

export interface RepoLike { head: string; branch(name: string): Promise<void>; read(path: string): Promise<Uint8Array | null>;
  write(path: string, data: string | Uint8Array): Promise<void>; commit(message: string): Promise<string | null>; push(remoteRef: string, force?: boolean): Promise<void> }
export interface SiteDeps {
  tg: Pick<Telegram, 'send' | 'photo' | 'answer' | 'typing' | 'file'>;
  remote(cfg: SiteConfig): Promise<Remote>;
  clone(remote: Remote, ref: string, depth?: number): Promise<RepoLike>;
  remoteHead(remote: Remote, branch: string): Promise<string | null>;
  revert(remote: Remote, commit: string): Promise<string>;
  agent(o: { repo: RepoLike; rules: string | null; requests: string[]; photos: string[]; spend: (n: number) => Promise<boolean> }): Promise<AgentResult>;
  /** The site's /sq-build.txt (the commit its last build was made from), or null. */
  marker(url: string): Promise<string | null>;
  screenshot(url: string): Promise<Uint8Array | null>;
  builderChat(): Promise<number | null>;
  now(): number;
  random(): string;
}
export interface Env {
  AI: Ai; BOT_TOKEN: string; MODEL: string; DAILY_TOKENS?: string;
  BROWSER: { quickAction(action: 'screenshot', o: { url: string }): Promise<Response> };
  ARTIFACTS: { get(name: string): Promise<{ createToken(scope?: 'read' | 'write', ttl?: number): Promise<{ plaintext: string }> }> };
  DIRECTORY: DurableObjectNamespace;
}

type AlarmStore = Store & { setAlarm(at: number): Promise<void>; getAlarm(): Promise<number | null> };
export const POLL_MS = 15_000;
export const BUILD_MS = 6 * 60_000; // past this a build is treated as failed (live builds took ~40 s; Builds' own limit is 20 min)
const TEXT = {
  hello: (name: string) => `Hi! I look after ${name}. Tell me what to change: a title, a new blog post, a photo. I'll send you a preview first, nothing goes live until you tap Publish.`,
  onIt: 'On it…',
  again: 'Updating the draft…',
  building: 'Building a preview… usually 1–2 minutes.',
  noBuild: "The preview didn't build. I've passed it to the studio. Nothing on your live site changed.",
  publishing: 'Publishing… live in about a minute.',
  moved: 'The site changed in the meantime. Redoing your change on the latest version…',
  slowLive: "Publishing is taking longer than usual. I've asked the studio to check.",
  undoing: 'Undoing…',
  undone: 'Undone ✅ The site is back to how it was.',
  cantUndo: 'The site changed since then, so I can’t undo this one. Ask the studio.',
  failed: (live: boolean) => `Something went wrong. I've told the studio.${live ? '' : ' Your live site is unchanged.'}`,
  budget: "I've reached today's limit. I can continue tomorrow, or ask the studio.",
  dropped: 'Dropped the draft. Your live site is unchanged.',
  busy: "I'm in the middle of a change. Send \"start over\" once the preview arrives.",
  textOnly: 'I can read text and photos.',
  whatChange: 'What should I change?',
  outdated: 'This preview is outdated.',
  noUndo: "This can't be undone anymore.",
};

/** UNVERIFIED (spike S3): Workers Previews document `<preview-name>-<worker>.<subdomain>.workers.dev`; we assume the
 *  preview name is the branch name (ours are already DNS-safe: `c-` + 10 hex). */
export const previewUrl = (branch: string, cfg: SiteConfig) => `https://${branch}-${cfg.previewHost}`;
const sameCommit = (marker: string | null, commit: string) => !!marker && marker.length >= 7 && commit.startsWith(marker);
const short = (commit: string) => commit.slice(0, 12);
/** What the bot is doing right now, for messages that arrive meanwhile ("status?" included). */
function busyWith(s: State, now: number) {
  const mins = 'since' in s ? ` (${Math.max(1, Math.round((now - s.since) / 60_000))} min so far)` : '';
  const ask = 'change' in s ? `"${s.change.requests.at(-1)!.slice(0, 80)}"` : 'your last change';
  return s.kind === 'working' ? `I'm still editing the site for ${ask}.`
    : s.kind === 'building' ? `I'm building the preview of ${ask}${mins}.`
    : s.kind === 'publishing' ? `I'm publishing ${ask}${mins}.`
    : `I'm undoing the last change${mins}.`;
}

export class Site {
  private store: AlarmStore;
  private deps: SiteDeps;
  constructor(ctx: { storage: AlarmStore }, private env: Env, deps?: SiteDeps) {
    this.store = ctx.storage;
    this.deps = deps ?? realDeps(env);
  }

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    const body: any = await req.json().catch(() => ({}));
    if (path === '/config') { await this.store.put('config', body); return json({ ok: true }); }
    if (path === '/update') { await this.update(body.update, !!body.paired); return json({ ok: true }); }
    if (path === '/state') return json({ state: await this.state(), queue: (await this.store.get('queue')) ?? [], alarm: await this.store.getAlarm() });
    return json({ error: 'not found' }, 404);
  }

  private cfg = async () => {
    const c = await this.store.get<SiteConfig>('config');
    if (!c) throw new Error('Site not configured');
    return c;
  };
  private state = async () => (await this.store.get<State>('state')) ?? { kind: 'idle' };
  private set = (s: State) => this.store.put('state', s);
  private soon = (ms = 0) => this.store.setAlarm(this.deps.now() + ms);

  async update(update: any, paired: boolean) {
    const tg = this.deps.tg;
    if (update?.callback_query) return this.button(update.callback_query);
    const m = update?.message; if (!m) return;
    const chat = m.chat.id as number;
    if (paired) return void (await tg.send(chat, TEXT.hello((await this.cfg()).name)));
    const text = String(m.text ?? m.caption ?? '').trim();
    const photos = m.photo?.length ? [m.photo.at(-1).file_id as string] : []; // Telegram lists sizes small → large
    if (text === '/start') return void (await tg.send(chat, TEXT.hello((await this.cfg()).name)));
    if (/^(\/cancel|start over)$/i.test(text)) return this.cancel(chat);
    if (!text && !photos.length) return void (await tg.send(chat, TEXT.textOnly));
    await this.message({ chat, text: text || 'Use the attached photo.', photos });
  }

  private async message(msg: Msg) {
    const s = await this.state(); const tg = this.deps.tg;
    if (s.kind === 'idle') {
      await this.set({ kind: 'working', change: { chat: msg.chat, requests: [msg.text], photos: msg.photos, allPhotos: msg.photos, branch: `c-${this.deps.random()}` } });
      await this.soon(); await tg.send(msg.chat, TEXT.onIt); return;
    }
    if (s.kind === 'preview') {
      const c = s.change;
      await this.set({ kind: 'working', change: { ...c, chat: msg.chat, requests: [...c.requests, msg.text], photos: msg.photos, allPhotos: [...c.allPhotos, ...msg.photos] } });
      await this.soon(); await tg.send(msg.chat, TEXT.again); return;
    }
    await this.store.put('queue', [...((await this.store.get<Msg[]>('queue')) ?? []), msg]);
    if ((await this.store.getAlarm()) == null) await this.soon(); // never stuck: a busy state always has its alarm
    await tg.send(msg.chat, `${busyWith(s, this.deps.now())} I'll do this right after.`);
  }

  private async cancel(chat: number) {
    const s = await this.state();
    if (s.kind === 'preview') await this.set({ kind: 'idle' });
    else if (s.kind !== 'idle') return void (await this.deps.tg.send(chat, TEXT.busy));
    await this.deps.tg.send(chat, TEXT.dropped);
  }

  private async button(cb: any) {
    const [action, sha] = String(cb.data ?? '').split(':');
    const chat = cb.message?.chat?.id as number; const s = await this.state(); const tg = this.deps.tg;
    const matches = s.kind === 'preview' && !!sha && !!s.change.commit?.startsWith(sha);
    if (action === 'p' && matches) {
      await this.set({ kind: 'publishing', change: { ...s.change, chat }, since: this.deps.now(), pushed: false });
      await this.soon(); return void (await tg.answer(cb.id, 'Publishing…'));
    }
    if (action === 'c' && matches) { await tg.answer(cb.id); return void (await tg.send(chat, TEXT.whatChange)); }
    if (action === 'u' && s.kind === 'idle' && s.live && !!sha && s.live.commit.startsWith(sha)) {
      await this.set({ kind: 'undoing', live: { ...s.live, chat }, since: this.deps.now() });
      await this.soon(); return void (await tg.answer(cb.id, TEXT.undoing));
    }
    await tg.answer(cb.id, action === 'u' ? TEXT.noUndo : TEXT.outdated);
  }

  async alarm() {
    const s = await this.state();
    try {
      if (s.kind === 'working') await this.work(s.change);
      else if (s.kind === 'building') await this.building(s);
      else if (s.kind === 'publishing') await this.publishing(s);
      else if (s.kind === 'undoing') await this.undoing(s);
    } catch (e: any) {
      console.error('[studio]', s.kind, e?.stack ?? e);
      const chat = 'change' in s ? s.change.chat : 'live' in s ? s.live!.chat : null;
      const budget = e instanceof BudgetError || e?.code === 'budget';
      const live = s.kind === 'publishing' && s.pushed;
      if (chat != null) await this.deps.tg.send(chat, budget ? TEXT.budget : TEXT.failed(live)).catch(() => {});
      await this.escalate(budget ? 'daily AI budget used up' : `${s.kind} failed: ${e?.message ?? e}`, s).catch(() => {});
      // Never stuck: back to the last stable state (the preview stays usable when there was one).
      await this.set(live ? { kind: 'idle', live: { commit: s.change.commit!, chat: s.change.chat } }
        : 'change' in s && s.change.url ? { kind: 'preview', change: { ...s.change, photos: [], requests: s.kind === 'working' ? s.change.requests.slice(0, -1) : s.change.requests } }
        : { kind: 'idle' });
      await this.next();
    }
  }

  private async spend(n: number) {
    const day = new Date(this.deps.now()).toISOString().slice(0, 10);
    const b = await this.store.get<{ day: string; tokens: number }>('budget');
    const tokens = (b?.day === day ? b.tokens : 0) + n;
    await this.store.put('budget', { day, tokens });
    return tokens <= Number(this.env.DAILY_TOKENS ?? 2_000_000);
  }

  private async work(change: Change) {
    const d = this.deps; const cfg = await this.cfg();
    if (!(await this.spend(0))) throw new BudgetError('Daily AI budget used up');
    await d.tg.typing(change.chat);
    const remote = await d.remote(cfg);
    const repo = await d.clone(remote, change.commit ? change.branch : 'main'); // a follow-up continues its draft
    if (!change.commit) { change.base = repo.head; await repo.branch(change.branch); }
    const photos: string[] = [];
    for (const id of change.photos) {
      const path = `public/uploads/${new Date(d.now()).toISOString().slice(0, 10)}-${d.random()}.jpg`;
      await repo.write(path, await d.tg.file(id)); photos.push(path);
    }
    const rulesBytes = await repo.read('AGENTS.md');
    const result = await d.agent({ repo, rules: rulesBytes && new TextDecoder().decode(rulesBytes), requests: change.requests, photos, spend: n => this.spend(n) });
    const commit = await repo.commit(`Telegram: ${change.requests.at(-1)!.slice(0, 72)}`);
    if (!commit) { // nothing changed: the agent answered or asked something
      // The model can't send links: attach the draft preview, else the live site ("show me the site" asks for exactly this).
      await d.tg.send(change.chat, `${result.summary}\n\n${change.url ? `Draft preview: ${change.url}` : `Your site: ${cfg.liveUrl}`}`);
      await this.set(change.commit ? { kind: 'preview', change: { ...change, photos: [], requests: change.requests.slice(0, -1) } } : { kind: 'idle' });
      return this.next();
    }
    await repo.push(change.branch, true); // our own draft branch
    await this.set({ kind: 'building', change: { ...change, photos: [], commit, url: undefined, summary: result.summary }, since: d.now() });
    await this.soon(POLL_MS);
    await d.tg.send(change.chat, `${result.summary}\n\n${TEXT.building}`);
  }

  private async building(s: Extract<State, { kind: 'building' }>) {
    const d = this.deps; const cfg = await this.cfg(); const c = s.change;
    const url = previewUrl(c.branch, cfg);
    if (sameCommit(await d.marker(url), c.commit!)) {
      const buttons: Button[] = [{ text: 'Publish', callback_data: `p:${short(c.commit!)}` }, { text: 'Change something', callback_data: `c:${short(c.commit!)}` }];
      const caption = `${c.summary ?? 'Here is the preview.'}\n\n${url}`;
      const shot = await d.screenshot(url);
      if (shot) await d.tg.photo(c.chat, shot, caption, buttons); else await d.tg.send(c.chat, caption, buttons);
      await this.set({ kind: 'preview', change: { ...c, url } });
      return this.next();
    }
    if (d.now() - s.since > BUILD_MS) {
      await d.tg.send(c.chat, TEXT.noBuild);
      await this.escalate(`preview of ${c.branch} (${short(c.commit!)}) did not come up in ${BUILD_MS / 60_000} min; check Workers Builds`, s);
      await this.set({ kind: 'idle' });
      return this.next();
    }
    await this.soon(POLL_MS);
  }

  private async publishing(s: Extract<State, { kind: 'publishing' }>) {
    const d = this.deps; const cfg = await this.cfg(); const c = s.change;
    if (!s.pushed) {
      const remote = await d.remote(cfg);
      let moved = (await d.remoteHead(remote, 'main')) !== c.base;
      if (!moved) {
        try { await (await d.clone(remote, c.branch, 2)).push('main'); } // fast-forward only: refused if main moved meanwhile
        catch (e: any) { if (e?.code !== 'push-refused') throw e; moved = true; }
      }
      if (moved) {
        // One combined request: on a fresh main none of the earlier follow-ups are done yet.
        const all = c.requests.length > 1 ? c.requests.map((r, i) => `${i + 1}. ${r}`).join('\n') : c.requests[0];
        await this.set({ kind: 'working', change: { chat: c.chat, requests: [all], photos: c.allPhotos, allPhotos: c.allPhotos, branch: `c-${d.random()}` } });
        await this.soon(); return void (await d.tg.send(c.chat, TEXT.moved));
      }
      await this.set({ ...s, pushed: true, since: d.now() });
      await this.soon(POLL_MS);
      return void (await d.tg.send(c.chat, TEXT.publishing));
    }
    if (sameCommit(await d.marker(cfg.liveUrl), c.commit!)) {
      await d.tg.send(c.chat, `Live ✅ ${cfg.liveUrl}`, [{ text: 'Undo', callback_data: `u:${short(c.commit!)}` }]);
      await this.set({ kind: 'idle', live: { commit: c.commit!, chat: c.chat } });
      return this.next();
    }
    if (d.now() - s.since > BUILD_MS) {
      await d.tg.send(c.chat, TEXT.slowLive);
      await this.escalate(`main is at ${short(c.commit!)} but ${cfg.liveUrl} did not serve it in ${BUILD_MS / 60_000} min; check Workers Builds`, s);
      await this.set({ kind: 'idle', live: { commit: c.commit!, chat: c.chat } });
      return this.next();
    }
    await this.soon(POLL_MS);
  }

  private async undoing(s: Extract<State, { kind: 'undoing' }>) {
    const d = this.deps; const cfg = await this.cfg();
    if (!s.revert) {
      let oid: string;
      try { oid = await d.revert(await d.remote(cfg), s.live.commit); } catch (e: any) {
        if (e?.code !== 'moved') throw e;
        await d.tg.send(s.live.chat, TEXT.cantUndo); await this.set({ kind: 'idle' }); return this.next();
      }
      await this.set({ ...s, revert: oid, since: d.now() });
      await this.soon(POLL_MS); return;
    }
    if (sameCommit(await d.marker(cfg.liveUrl), s.revert)) {
      await d.tg.send(s.live.chat, TEXT.undone); await this.set({ kind: 'idle' }); return this.next();
    }
    if (d.now() - s.since > BUILD_MS) {
      await d.tg.send(s.live.chat, TEXT.slowLive);
      await this.escalate(`undo commit ${short(s.revert)} not live after ${BUILD_MS / 60_000} min`, s);
      await this.set({ kind: 'idle' }); return this.next();
    }
    await this.soon(POLL_MS);
  }

  /** After reaching idle or preview: the next queued message, if any. */
  private async next() {
    const queue = (await this.store.get<Msg[]>('queue')) ?? [];
    if (!queue.length) return;
    await this.store.put('queue', queue.slice(1));
    await this.message(queue[0]);
  }

  private async escalate(reason: string, s: State) {
    const chat = await this.deps.builderChat(); if (chat == null) return;
    const cfg = await this.store.get<SiteConfig>('config');
    const c = 'change' in s ? s.change : null;
    await this.deps.tg.send(chat, [`⚠️ ${cfg?.name ?? 'A site'}: ${reason}`, c && `Request: ${c.requests.at(-1)}`, c && `Branch: ${c.branch}`].filter(Boolean).join('\n'));
  }
}

export function realDeps(env: Env): SiteDeps {
  return {
    tg: telegram(env.BOT_TOKEN),
    remote: async cfg => ({ url: cfg.remote, token: (await (await env.ARTIFACTS.get(cfg.repo)).createToken('write', 900)).plaintext }),
    clone: (remote, ref, depth) => Repo.clone(remote, ref, depth),
    remoteHead, revert,
    agent: o => runAgent({ ai: env.AI, model: env.MODEL, ...o, repo: o.repo as Repo }),
    marker: url => fetch(`${url}/sq-build.txt?t=${Date.now()}`, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(10_000) })
      .then(async r => (r.ok ? (await r.text()).trim() : null), () => null),
    screenshot: url => Promise.race([env.BROWSER.quickAction('screenshot', { url }), new Promise<Response>((_, no) => setTimeout(() => no(new Error('screenshot timeout')), 60_000))])
      .then(async r => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null), () => null),
    builderChat: async () => ((await (await env.DIRECTORY.get(env.DIRECTORY.idFromName('directory')).fetch('https://do/builder', { method: 'POST', body: '{}' })).json()) as any).chat ?? null,
    now: () => Date.now(),
    random: () => crypto.randomUUID().replace(/-/g, '').slice(0, 10),
  };
}
