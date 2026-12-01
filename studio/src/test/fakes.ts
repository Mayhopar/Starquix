// Test-only fakes: Durable Object storage and the Site's dependencies.
import type { RepoLike, SiteConfig, SiteDeps } from '../site';

export function memStore() {
  const m = new Map<string, unknown>(); let alarm: number | null = null;
  return {
    m, alarm: () => alarm,
    get: async <T>(k: string) => structuredClone(m.get(k)) as T | undefined,
    put: async (k: string, v: unknown) => { m.set(k, structuredClone(v)); },
    delete: async (k: string) => m.delete(k),
    setAlarm: async (t: number) => { alarm = t; },
    getAlarm: async () => alarm,
    clearAlarm: () => { alarm = null; },
  };
}

export const CFG: SiteConfig = { id: 'acme', name: 'Acme', repo: 'jane/acme', branch: 'main', installation: 42,
  liveUrl: 'https://acme.com', previewHost: 'acme.jane.workers.dev', clients: true };

/** A fake git remote + world: refs, commits with parents, served build markers. */
export function fakeWorld() {
  const refs: Record<string, string> = { main: 'base0' };
  const parents: Record<string, string> = {};
  const markers: Record<string, string> = {};
  /** Cloudflare's check run per commit as GitHub shows it; unset = a build is running, null = none started, an Error = GitHub unreachable. */
  const checks: Record<string, { failed: boolean; url: string } | null | Error> = {};
  const sent: Array<{ chat: number; text: string; buttons?: Array<{ text: string; callback_data: string }> }> = [];
  const photos: Array<{ chat: number; caption: string; buttons?: Array<{ text: string; callback_data: string }> }> = [];
  const answers: Array<{ id: string; text?: string }> = [];
  const clones: Array<{ ref: string; depth?: number }> = [];
  const commits: string[] = [];
  let owner: { chat: number; name: string } | null = { chat: 999, name: 'Jane' };
  let clock = Date.parse('2026-11-22T10:00:00Z'); let n = 0;
  let agent: SiteDeps['agent'] = async o => { await o.repo.write('src/pages/index.astro', 'new'); return { summary: 'Title changed.', tokens: 10 }; };

  class FakeRepo implements RepoLike {
    files = new Map<string, Uint8Array | string>(); dirty = false; local: string;
    constructor(public head: string, public ref: string) { this.local = head; }
    async branch(name: string) { this.ref = name; }
    async read(path: string) { return path === 'AGENTS.md' ? new TextEncoder().encode('# Map') : null; }
    async write(path: string, data: string | Uint8Array) { this.files.set(path, data); this.dirty = true; }
    async commit(message: string) { if (!this.dirty) return null; commits.push(message); const c = `commit${++n}`; parents[c] = this.local; this.local = c; this.dirty = false; return c; }
    async push(remoteRef: string, force = false) {
      if (!force && refs[remoteRef] && !isAncestor(refs[remoteRef], this.local)) throw Object.assign(new Error('non-ff'), { code: 'push-refused' });
      refs[remoteRef] = this.local;
    }
  }
  const isAncestor = (a: string, c: string): boolean => c === a || (!!parents[c] && isAncestor(a, parents[c]));

  const deps: SiteDeps = {
    tg: {
      send: async (chat, text, buttons) => { sent.push({ chat, text, buttons }); },
      photo: async (chat, _png, caption, buttons) => { photos.push({ chat, caption, buttons }); },
      answer: async (id, text) => { answers.push({ id, text }); },
      typing: async () => {},
      file: async () => new Uint8Array([1, 2, 3]),
    },
    remote: async () => ({ url: `https://github.com/${CFG.repo}.git`, token: 't' }),
    clone: async (_r, ref, depth) => { clones.push({ ref, depth }); return new FakeRepo(refs[ref], ref); },
    remoteHead: async (_r, b) => refs[b] ?? null,
    revert: async (_r, commit, branch) => {
      if (refs[branch] !== commit) throw Object.assign(new Error('moved'), { code: 'moved' });
      const c = `revert${++n}`; parents[c] = commit; refs[branch] = c; return c;
    },
    agent: o => agent(o),
    marker: async url => markers[url] ?? null,
    build: async (_r, _repo, commit) => { const c = commit in checks ? checks[commit] : { failed: false, url: '' }; if (c instanceof Error) throw c; return c; },
    screenshot: async () => new Uint8Array([9]),
    owner: async () => owner,
    now: () => clock,
    random: () => `r${++n}`,
  };
  return { deps, refs, parents, markers, checks, sent, photos, answers, clones, commits, setOwner: (o: typeof owner) => { owner = o; }, tick: (ms: number) => { clock += ms; },
    setAgent: (f: SiteDeps['agent']) => { agent = f; }, last: () => sent.at(-1)?.text };
}
