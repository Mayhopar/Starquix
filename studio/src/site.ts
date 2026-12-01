// One per client site: the change state machine (plan task 6). Requests run from alarms so the webhook answers at once.
// idle → working (agent edits a branch) → building (poll the preview's sq-build.txt) → preview [Publish] [Change]
//   → publishing (fast-forward main, poll the live site) → idle with [Undo] → undoing.
// Only the Publish / Undo buttons ever move main (design D6).
import { BudgetError, runAgent, type AgentResult, type Ai, type Turn } from './agent';
import { json, type Role, type Store } from './directory';
import { GITHUB_HEADERS, githubApp } from './github-app';
import { Repo, remoteHead, revert, type Remote } from './repo';
import { clip, telegram, type Button, type Telegram } from './telegram';

/** A site on GitHub (plan M2.2): `repo` = owner/name, reached with Agent's GitHub App `installation`; `branch` = its main
 *  branch, read when the site is registered (C3) — drafts start there, Publish moves it. Cloudflare builds every branch
 *  from GitHub: a draft's preview is `<branch>-<previewHost>` (Workers preview alias = the branch). */
export interface SiteConfig { id: string; name: string; repo: string; branch: string; installation: number; liveUrl: string; previewHost: string; clients: boolean }
/** Who asked: replies go to `chat`, `role` decides the buttons, `name` is shown to the owner and in the commit. */
interface Asker { chat: number; role: Role; name: string }
interface Change extends Asker { requests: string[]; photos: string[]; allPhotos: string[]; branch: string; base?: string; commit?: string; url?: string; summary?: string }
type Live = { commit: string; chat: number }; // chat: the owner's
export type State =
  | { kind: 'idle'; live?: Live }
  | { kind: 'working'; change: Change }
  | { kind: 'building'; change: Change; since: number }
  | { kind: 'preview'; change: Change }
  | { kind: 'publishing'; change: Change; since: number; pushed: boolean; owner: number }
  | { kind: 'undoing'; live: Live; since: number; revert?: string };
interface Msg extends Asker { text: string; photos: string[] }

export interface RepoLike { head: string; branch(name: string): Promise<void>; read(path: string): Promise<Uint8Array | null>;
  write(path: string, data: string | Uint8Array): Promise<void>; commit(message: string): Promise<string | null>; push(remoteRef: string, force?: boolean): Promise<void> }
export interface SiteDeps {
  tg: Pick<Telegram, 'send' | 'photo' | 'answer' | 'typing' | 'file'>;
  remote(cfg: SiteConfig): Promise<Remote>;
  clone(remote: Remote, ref: string, depth?: number): Promise<RepoLike>;
  remoteHead(remote: Remote, branch: string): Promise<string | null>;
  revert(remote: Remote, commit: string, branch: string): Promise<string>;
  agent(o: { repo: RepoLike; rules: string | null; history: Turn[]; requests: string[]; photos: string[]; spend: (n: number) => Promise<boolean> }): Promise<AgentResult>;
  /** The site's /sq-build.txt (the commit its last build was made from), or null. */
  marker(url: string): Promise<string | null>;
  /** Cloudflare's build of `commit` as GitHub shows it (Workers Builds posts a check run): null = none started. */
  build(remote: Remote, repo: string, commit: string): Promise<{ failed: boolean; url: string } | null>;
  screenshot(url: string): Promise<Uint8Array | null>;
  owner(): Promise<{ chat: number; name: string } | null>;
  now(): number;
  random(): string;
}
export interface Env {
  AI: Ai; BOT_TOKEN: string; MODEL: string; DAILY_TOKENS?: string;
  BROWSER: { quickAction(action: 'screenshot', o: { url: string; gotoOptions?: { waitUntil?: string; timeout?: number } }): Promise<Response> };
  DIRECTORY: DurableObjectNamespace;
}

type AlarmStore = Store & { setAlarm(at: number): Promise<void>; getAlarm(): Promise<number | null> };
export const POLL_MS = 15_000;
const HISTORY = 20; // turns of a chat the agent sees (owner 2026-12-01: it forgot asks whose drafts never built)
// Workers Builds posts its check run 40–50 s after a push (live 2026-11-30); none after 2 min = it isn't building the repo.
export const NO_START_MS = 2 * 60_000;
export const BUILD_MS = 6 * 60_000; // past this a build is treated as failed (live builds took ~40 s; Builds' own limit is 20 min)
const TEXT = {
  helloClient: (site: string, owner: string) => `Hi! I look after ${site}. Tell me what to change: a title, a new blog post, a photo. I'll send you a preview first; nothing goes live until ${owner} publishes it.`,
  helloOwner: (site: string) => `I look after ${site}. Tell me what to change. I'll send you a preview first; nothing goes live until you tap Publish.`,
  onIt: 'On it…',
  building: 'Building a preview… usually 1–2 minutes.',
  noBuild: "The preview didn't build. Nothing on your live site changed.",
  publishing: 'Publishing… live in about a minute.',
  moved: 'The site changed in the meantime. Redoing the change on the latest version…',
  slowLive: 'Publishing is taking longer than usual.',
  undoing: 'Undoing…',
  undone: 'Undone ✅ The site is back to how it was.',
  cantUndo: 'The site changed since then, so I can’t undo this one.',
  failed: (live: boolean) => `Something went wrong.${live ? '' : ' Your live site is unchanged.'}`,
  budget: "I've reached today's limit. I can continue tomorrow.",
  told: (owner: string) => `I've told ${owner}.`,
  dropped: 'Dropped the draft. Your live site is unchanged.',
  busy: "I'm in the middle of a change. Send \"start over\" once the preview arrives.",
  textOnly: 'I can read text and photos.',
  whatChange: 'What should I change?',
  outdated: 'This preview is outdated.',
  noUndo: "This can't be undone anymore.",
  sentFor: (owner: string) => `Sent to ${owner} for approval.`,
  asked: (client: string, request: string) => `${client} asked: “${request}”`,
  waiting: (client: string) => `${client}'s draft is waiting for you. Publish or discard it, then I'll do yours.`,
  otherBusy: "I'm working on another change. I'll do yours right after.",
  onlyOwner: (owner: string) => `Only ${owner} can do that.`,
  discarded: (owner: string) => `${owner} didn't publish this change. Your live site is unchanged.`,
  clientDropped: (client: string) => `${client} dropped their draft.`,
  useDiscard: (client: string) => `Use Discard on ${client}'s draft.`,
  notYours: "There's no draft of yours to drop.",
  off: 'This site was disconnected from Agent. Your live site is unchanged.',
  noAccess: "I can't reach the site's files.", // C1
  protected: (branch: string) => `GitHub refused the publish: ${branch} is protected. Let Agent push to it, or turn protection off.`, // C9
};
/** Where the owner fixes Agent's GitHub access (C1). */
const GITHUB_ACCESS = 'https://github.com/settings/installations';
const btn = (text: string, action: 'p' | 'c' | 'd' | 'u', commit: string, site: string): Button => ({ text, callback_data: `${action}:${short(commit)}:${site}` });
/** The owner's choice on a client's draft. */
const approve = (commit: string, site: string) => [btn('Publish', 'p', commit, site), btn('Discard', 'd', commit, site)];
/** Whether `chat` asked for the open change. */
const mine = (s: State, chat: number) => 'change' in s && s.change.chat === chat;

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
    if (path === '/update') { await this.update(body.update, !!body.paired, body.role); return json({ ok: true }); }
    if (path === '/off') { await this.off(); return json({ ok: true }); }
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
  /** Each chat's own history: a client never sees the owner's words, nor another client's. */
  private history = async (chat: number) => (await this.store.get<Turn[]>(`history:${chat}`)) ?? [];
  private remember = async (chat: number, role: Turn['role'], content: string) =>
    this.store.put(`history:${chat}`, [...(await this.history(chat)), { role, content: clip(content, 1000) }].slice(-HISTORY));

  async update(update: any, paired: boolean, role: Role = 'client') { // client by default: least privilege
    const tg = this.deps.tg;
    if (update?.callback_query) return this.button(update.callback_query, role);
    const m = update?.message; if (!m) return;
    const chat = m.chat.id as number;
    const hello = async () => tg.send(chat, role === 'owner' ? TEXT.helloOwner((await this.cfg()).name) : TEXT.helloClient((await this.cfg()).name, await this.ownerName()));
    if (paired) return void (await hello());
    const text = String(m.text ?? m.caption ?? '').trim();
    const photos = m.photo?.length ? [m.photo.at(-1).file_id as string] : []; // Telegram lists sizes small → large
    if (text === '/start') return void (await hello());
    if (/^(\/cancel|start over)$/i.test(text)) return this.cancel(chat, role);
    if (!text && !photos.length) return void (await tg.send(chat, TEXT.textOnly));
    const name = role === 'owner' ? await this.ownerName()
      : clip([m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ').trim(), 40) || 'Your client';
    await this.message({ chat, role, name, text: text || 'Use the attached photo.', photos });
  }
  private ownerName = async () => (await this.deps.owner())?.name ?? 'the owner';

  private async message(msg: Msg) {
    const s = await this.state(); const tg = this.deps.tg;
    if (s.kind === 'idle') {
      await this.set({ kind: 'working', change: { chat: msg.chat, role: msg.role, name: msg.name, requests: [msg.text], photos: msg.photos, allPhotos: msg.photos, branch: `c-${this.deps.random()}` } });
      await this.soon(); await tg.send(msg.chat, TEXT.onIt); return;
    }
    if (s.kind === 'preview' && mine(s, msg.chat)) { // a follow-up joins the asker's own draft
      const c = s.change;
      await this.set({ kind: 'working', change: { ...c, requests: [...c.requests, msg.text], photos: msg.photos, allPhotos: [...c.allPhotos, ...msg.photos] } });
      await this.soon(); await tg.send(msg.chat, TEXT.onIt); return; // it may be only a question
    }
    await this.store.put('queue', [...((await this.store.get<Msg[]>('queue')) ?? []), msg]);
    if ((await this.store.getAlarm()) == null) await this.soon(); // never stuck: a busy state always has its alarm
    const [text, buttons] = await this.waitReply(s, msg);
    await tg.send(msg.chat, text, buttons);
  }

  /** What someone hears while the site is busy (B7–B9). Only the owner and the asker may hear another person's request. */
  private async waitReply(s: State, msg: Msg): Promise<[string, Button[]?]> {
    if (msg.role === 'owner' && s.kind === 'preview') { // a client's draft is waiting for the owner (B7)
      const { name, url, commit } = s.change;
      return [`${TEXT.waiting(name)}\n\n${url}`, approve(commit!, (await this.cfg()).id)];
    }
    if (msg.role === 'owner' || mine(s, msg.chat)) return [`${busyWith(s, this.deps.now())} I'll do this right after.`];
    return [TEXT.otherBusy]; // B8
  }

  private async cancel(chat: number, role: Role) {
    const s = await this.state(); const tg = this.deps.tg;
    if (s.kind === 'preview' && mine(s, chat)) { // your own draft (B10)
      await this.set({ kind: 'idle' });
      await tg.send(chat, TEXT.dropped); await this.remember(chat, 'assistant', TEXT.dropped);
      const owner = s.change.role === 'client' ? await this.deps.owner() : null;
      if (owner) await tg.send(owner.chat, TEXT.clientDropped(s.change.name));
      return this.next();
    }
    if ('change' in s && !mine(s, chat) && role === 'client') return void (await tg.send(chat, TEXT.notYours)); // B11
    if (s.kind === 'preview') return void (await tg.send(chat, TEXT.useDiscard(s.change.name))); // the owner on a client's draft
    if (s.kind !== 'idle') return void (await tg.send(chat, TEXT.busy));
    await tg.send(chat, TEXT.dropped);
  }

  private async button(cb: any, role: Role) {
    const [action, sha] = String(cb.data ?? '').split(':');
    const chat = cb.message?.chat?.id as number; const s = await this.state(); const tg = this.deps.tg;
    if (role !== 'owner' && ['p', 'u', 'd'].includes(action)) return void (await tg.answer(cb.id, TEXT.onlyOwner(await this.ownerName()))); // B6
    const matches = s.kind === 'preview' && !!sha && !!s.change.commit?.startsWith(sha);
    if (action === 'p' && matches) {
      await this.set({ kind: 'publishing', change: s.change, since: this.deps.now(), pushed: false, owner: chat });
      await this.soon(); return void (await tg.answer(cb.id, 'Publishing…'));
    }
    if (action === 'd' && matches) { // B5
      await this.set({ kind: 'idle' });
      await tg.answer(cb.id, 'Dropped.');
      if (s.change.chat !== chat) {
        const text = TEXT.discarded(await this.ownerName());
        await tg.send(s.change.chat, text); await this.remember(s.change.chat, 'assistant', text);
      }
      return this.next();
    }
    if (action === 'c' && matches && s.change.chat === chat) { await tg.answer(cb.id); return void (await tg.send(chat, TEXT.whatChange)); }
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
      const budget = e instanceof BudgetError || e?.code === 'budget';
      const live = s.kind === 'publishing' && s.pushed;
      const who = 'change' in s ? s.change : s.kind === 'undoing' ? { chat: s.live.chat, role: 'owner' as const } : null;
      const [text, reason] = budget ? [TEXT.budget, 'daily AI budget used up']
        : e?.code === 'no-access' ? [TEXT.noAccess, `Agent can't reach the repository (${e.message}). Check its GitHub access: ${GITHUB_ACCESS}`]
        : [TEXT.failed(live), `${s.kind} failed: ${e?.message ?? e}`];
      // C9: only the owner can lift a branch protection (Publish and Undo are theirs); the draft or live site stays as it was
      if (e?.code === 'protected') await this.deps.tg.send(s.kind === 'undoing' ? s.live.chat : (s as { owner: number }).owner, TEXT.protected(e.branch)).catch(() => {});
      else if (who) await this.trouble(who.chat, who.role, text, reason, s).catch(() => {});
      // Never stuck: back to the last stable state (the preview stays usable when there was one).
      await this.set(live ? { kind: 'idle', live: { commit: s.change.commit!, chat: s.owner } }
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
    const history = await this.history(change.chat);
    await this.remember(change.chat, 'user', change.requests.at(-1)!); // first: a failure below is remembered after it
    if (!(await this.spend(0))) throw new BudgetError('Daily AI budget used up');
    await d.tg.typing(change.chat);
    const remote = await d.remote(cfg);
    const repo = await d.clone(remote, change.commit ? change.branch : cfg.branch); // a follow-up continues its draft
    if (!change.commit) { change.base = repo.head; await repo.branch(change.branch); }
    const photos: string[] = [];
    for (const id of change.photos) {
      const path = `public/uploads/${new Date(d.now()).toISOString().slice(0, 10)}-${d.random()}.jpg`;
      await repo.write(path, await d.tg.file(id)); photos.push(path);
    }
    const rulesBytes = await repo.read('AGENTS.md');
    const result = await d.agent({ repo, rules: rulesBytes && new TextDecoder().decode(rulesBytes), history, requests: change.requests, photos, spend: n => this.spend(n) });
    await this.remember(change.chat, 'assistant', result.summary);
    const commit = await repo.commit(`${change.requests.at(-1)!.slice(0, 72)}\n\nAsked by ${change.name} via Agent`); // B17
    if (!commit) { // nothing changed: the agent answered or asked something
      // The model can't send links or pictures: attach how the site looks now — the draft, else the live site ("send me
      // a preview" asks for exactly this; owner 2026-11-30: a client must see a picture, not only a link).
      const url = change.url ?? cfg.liveUrl;
      const text = `${result.summary}\n\n${change.url ? 'Draft preview' : 'Your site'}: ${url}`;
      const shot = await d.screenshot(url);
      await (shot ? d.tg.photo(change.chat, shot, text) : d.tg.send(change.chat, text));
      if (change.role === 'client') { // the owner sees what their client asks, even when nothing changes
        const owner = await d.owner();
        if (owner) await d.tg.send(owner.chat, `${TEXT.asked(change.name, change.requests.at(-1)!)}\nNothing changed. Agent answered: ${result.summary}`);
      }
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
      const commit = c.commit!; const caption = `${c.summary ?? 'Here is the preview.'}\n\n${url}`;
      const shot = await d.screenshot(url);
      const show = (chat: number, text: string, buttons: Button[]) => (shot ? d.tg.photo(chat, shot, text, buttons) : d.tg.send(chat, text, buttons));
      const change = btn('Change something', 'c', commit, cfg.id);
      if (c.role === 'owner') await show(c.chat, caption, [btn('Publish', 'p', commit, cfg.id), change]);
      else {
        const owner = await d.owner();
        await show(c.chat, `${caption}\n\n${TEXT.sentFor(owner?.name ?? 'the owner')}`, [change]);
        if (owner) await show(owner.chat, `${TEXT.asked(c.name, c.requests.at(-1)!)}\n\n${caption}`, approve(commit, cfg.id));
      }
      await this.set({ kind: 'preview', change: { ...c, url } });
      return this.next();
    }
    const why = await this.cloudflare(cfg, c.commit!, s.since);
    if (why || d.now() - s.since > BUILD_MS) {
      await this.trouble(c.chat, c.role, TEXT.noBuild, why ?? `preview of ${c.branch} (${short(c.commit!)}) did not come up in ${BUILD_MS / 60_000} min; check Workers Builds`, s);
      await this.set({ kind: 'idle' });
      return this.next();
    }
    await this.soon(POLL_MS);
  }

  private async publishing(s: Extract<State, { kind: 'publishing' }>) {
    const d = this.deps; const cfg = await this.cfg(); const c = s.change;
    if (!s.pushed) {
      const remote = await d.remote(cfg);
      let moved = (await d.remoteHead(remote, cfg.branch)) !== c.base;
      if (!moved) {
        try { await (await d.clone(remote, c.branch, 2)).push(cfg.branch); } // fast-forward only: refused if main moved meanwhile
        catch (e: any) { if (e?.code !== 'push-refused') throw e; moved = true; }
      }
      if (moved) {
        // One combined request: on a fresh main none of the earlier follow-ups are done yet.
        const all = c.requests.length > 1 ? c.requests.map((r, i) => `${i + 1}. ${r}`).join('\n') : c.requests[0];
        await this.set({ kind: 'working', change: { chat: c.chat, role: c.role, name: c.name, requests: [all], photos: c.allPhotos, allPhotos: c.allPhotos, branch: `c-${d.random()}` } });
        await this.soon(); return void (await d.tg.send(s.owner, TEXT.moved));
      }
      await this.set({ ...s, pushed: true, since: d.now() });
      await this.soon(POLL_MS);
      return void (await d.tg.send(s.owner, TEXT.publishing));
    }
    if (sameCommit(await d.marker(cfg.liveUrl), c.commit!)) {
      const live = `Live ✅ ${cfg.liveUrl}`;
      await d.tg.send(s.owner, live, [btn('Undo', 'u', c.commit!, cfg.id)]);
      if (c.chat !== s.owner) await d.tg.send(c.chat, live);
      await this.set({ kind: 'idle', live: { commit: c.commit!, chat: s.owner } });
      return this.next();
    }
    const why = await this.cloudflare(cfg, c.commit!, s.since);
    if (why || d.now() - s.since > BUILD_MS) {
      await this.trouble(s.owner, 'owner', TEXT.slowLive, why ?? `main is at ${short(c.commit!)} but ${cfg.liveUrl} did not serve it in ${BUILD_MS / 60_000} min; check Workers Builds`, s);
      await this.set({ kind: 'idle', live: { commit: c.commit!, chat: s.owner } });
      return this.next();
    }
    await this.soon(POLL_MS);
  }

  private async undoing(s: Extract<State, { kind: 'undoing' }>) {
    const d = this.deps; const cfg = await this.cfg();
    if (!s.revert) {
      let oid: string;
      try { oid = await d.revert(await d.remote(cfg), s.live.commit, cfg.branch); } catch (e: any) {
        if (e?.code !== 'moved') throw e;
        await d.tg.send(s.live.chat, TEXT.cantUndo); await this.set({ kind: 'idle' }); return this.next();
      }
      await this.set({ ...s, revert: oid, since: d.now() });
      await this.soon(POLL_MS); return;
    }
    if (sameCommit(await d.marker(cfg.liveUrl), s.revert)) {
      await d.tg.send(s.live.chat, TEXT.undone); await this.set({ kind: 'idle' }); return this.next();
    }
    const why = await this.cloudflare(cfg, s.revert, s.since);
    if (why || d.now() - s.since > BUILD_MS) {
      await this.trouble(s.live.chat, 'owner', TEXT.slowLive, why ?? `undo commit ${short(s.revert)} not live after ${BUILD_MS / 60_000} min`, s);
      await this.set({ kind: 'idle' }); return this.next();
    }
    await this.soon(POLL_MS);
  }

  /** Why Cloudflare won't serve `commit`, from GitHub's checks once NO_START_MS passed since the push: no build started (its
   *  link to the repo is gone, e.g. the Worker was deleted and re-made), or a failed build. null = wait on, also when GitHub can't say. */
  private async cloudflare(cfg: SiteConfig, commit: string, since: number) {
    if (this.deps.now() - since < NO_START_MS) return null;
    const run = await this.deps.remote(cfg).then(r => this.deps.build(r, cfg.repo, commit)).catch(() => undefined);
    if (run === null) return `Cloudflare isn't building ${cfg.repo}: no build of ${short(commit)} after ${NO_START_MS / 60_000} min. A Worker deleted and made again (Unpublish, then Publish) loses its GitHub link. `
      + `Reconnect: Cloudflare dashboard → Workers → ${cfg.previewHost.split('.')[0]} → Settings → Build → Connect → ${cfg.repo}, with "Builds for non-production branches" on.`;
    return run?.failed ? `Cloudflare's build of ${short(commit)} failed: ${run.url}` : null;
  }

  /** After reaching idle or preview: the next queued message that can run now — any when idle, the asker's own follow-up during a preview. */
  private async next() {
    const queue = (await this.store.get<Msg[]>('queue')) ?? []; const s = await this.state();
    const i = queue.findIndex(m => s.kind === 'idle' || (s.kind === 'preview' && mine(s, m.chat)));
    if (i < 0) return;
    await this.store.put('queue', queue.filter((_, j) => j !== i));
    await this.message(queue[i]);
  }

  /** The asker hears `text`; the owner hears what went wrong — in one message when the owner is the asker (B12, B13). */
  private async trouble(chat: number, role: Role, text: string, reason: string, s: State) {
    const tg = this.deps.tg; const cfg = await this.store.get<SiteConfig>('config');
    const c = 'change' in s ? s.change : null;
    const report = [`⚠️ ${cfg?.name ?? 'A site'}: ${reason}`, c && `Request: ${c.requests.at(-1)}`, c && `Branch: ${c.branch}`].filter(Boolean).join('\n');
    await this.remember(chat, 'assistant', text); // the agent must know a draft it reported done never arrived
    if (role === 'owner') return void (await tg.send(chat, `${text}\n\n${report}`));
    const owner = await this.deps.owner();
    await tg.send(chat, `${text} ${TEXT.told(owner?.name ?? 'the owner')}`);
    if (owner) await tg.send(owner.chat, report);
  }

  /** Agent turned off for this site (B20): the asker hears it; a publish already pushed still goes live. */
  private async off() {
    const s = await this.state();
    const c = 'change' in s ? s.change : null;
    if (c && !(s.kind === 'publishing' && s.pushed)) await this.deps.tg.send(c.chat, TEXT.off).catch(() => {});
    await this.store.put('queue', []);
    await this.set({ kind: 'idle' });
  }
}

/** Agent's GitHub App from the Directory, one per isolate (its tokens are cached there: C2). */
let app: { id: number; tokens: ReturnType<typeof githubApp> } | null = null;
async function gitHub(env: Env) {
  if (app) return app.tokens; // read once per isolate; a lost installation (C1) clears it, so a re-made app is read again
  const r: any = await (await env.DIRECTORY.get(env.DIRECTORY.idFromName('directory')).fetch('https://do/github', { method: 'POST', body: '{}' })).json();
  if (!r.app) throw Object.assign(new Error("Agent has no GitHub access yet"), { code: 'no-access' });
  app = { id: r.app.id, tokens: githubApp({ appId: r.app.id, pem: r.app.pem }) };
  return app.tokens;
}

export function realDeps(env: Env): SiteDeps {
  return {
    tg: telegram(env.BOT_TOKEN),
    remote: async cfg => ({ url: `https://github.com/${cfg.repo}.git`, token: await (await gitHub(env)).token(cfg.installation)
      .catch(e => { if (e?.code === 'no-access') app = null; throw e; }) }),
    clone: (remote, ref, depth) => Repo.clone(remote, ref, depth),
    remoteHead, revert,
    agent: o => runAgent({ ai: env.AI, model: env.MODEL, ...o, repo: o.repo as Repo }),
    marker: url => fetch(`${url}/sq-build.txt?t=${Date.now()}`, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(10_000) })
      .then(async r => (r.ok ? (await r.text()).trim() : null), () => null),
    build: async (remote, repo, commit) => {
      const r = await fetch(`https://api.github.com/repos/${repo}/commits/${commit}/check-runs`, { headers: { ...GITHUB_HEADERS, authorization: `Bearer ${remote.token}` }, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`GitHub check runs: ${r.status}`);
      const run = ((await r.json() as any).check_runs ?? []).find((c: any) => c.app?.slug === 'cloudflare-workers-and-pages');
      return run ? { failed: run.status === 'completed' && run.conclusion !== 'success', url: run.details_url ?? '' } : null;
    },
    // A new address each time, as the marker's: the plain one may come from a cache still holding the previous build
    screenshot: url => Promise.race([env.BROWSER.quickAction('screenshot', { url: `${url}/?t=${crypto.randomUUID()}`, gotoOptions: { waitUntil: 'networkidle0', timeout: 45_000 } }) /* images loaded, not a half-drawn page */, new Promise<Response>((_, no) => setTimeout(() => no(new Error('screenshot timeout')), 60_000))])
      .then(async r => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null), () => null),
    owner: async () => {
      const r: any = await (await env.DIRECTORY.get(env.DIRECTORY.idFromName('directory')).fetch('https://do/owner', { method: 'POST', body: '{}' })).json();
      return r.owner ?? null;
    },
    now: () => Date.now(),
    random: () => crypto.randomUUID().replace(/-/g, '').slice(0, 10),
  };
}
