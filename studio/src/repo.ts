// Git against the site's Artifacts repo, in memory (docs/plans/2026-11-22-telegram-studio-plan.md, task 2).
// Artifacts writes go only through the git protocol; auth is Basic `x:<token before ?expires=>`.
import git from 'isomorphic-git';
import http from 'isomorphic-git/http/web';
import { MemoryFS } from './memory-fs';

export interface Remote { url: string; token: string }
const DIR = '/r';
const AUTHOR = { name: 'Starquix Studio', email: 'studio@starquix.invalid' };
const onAuth = (token: string) => () => ({ username: 'x', password: token.split('?expires=')[0] });

// What the agent may never touch: git, tooling, build output, the deploy config, its own rules, the build marker.
const DENY_DIRS = ['.git', 'node_modules', 'dist', '.sq', '.astro'];
const DENY_FILES = ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml', 'package.json', 'package-lock.json',
  'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'AGENTS.md', 'sq-build.txt'];

/** A repo-relative path the agent may write, or null. */
export function safePath(p: string): string | null {
  const parts = String(p).replace(/\\/g, '/').split('/').filter(x => x && x !== '.');
  if (!parts.length || parts.includes('..')) return null;
  if (DENY_DIRS.includes(parts[0]) || (parts.length === 1 && DENY_FILES.includes(parts[0]))) return null;
  return parts.join('/');
}

const isBinary = (b: Uint8Array) => b.subarray(0, 8000).includes(0);
const MAX_SEARCH_BYTES = 200_000;

export class Repo {
  private constructor(readonly fs: MemoryFS, readonly remote: Remote, readonly head: string) {}

  /** Shallow clone of one branch (depth 2 when the parent must be readable: publish's fast-forward check, undo). */
  static async clone(remote: Remote, ref: string, depth = 1): Promise<Repo> {
    const fs = new MemoryFS();
    await git.clone({ fs, http, dir: DIR, url: remote.url, ref, singleBranch: true, depth, onAuth: onAuth(remote.token) });
    return new Repo(fs, remote, await git.resolveRef({ fs, dir: DIR, ref: 'HEAD' }));
  }

  /** A new local branch at HEAD, checked out. */
  branch = (name: string) => git.branch({ fs: this.fs, dir: DIR, ref: name, checkout: true });

  async list(): Promise<string[]> {
    const out: string[] = [];
    const walk = async (rel: string) => {
      for (const name of await this.fs.promises.readdir(`${DIR}/${rel}`)) {
        if (!rel && name === '.git') continue;
        const path = rel ? `${rel}/${name}` : name;
        if ((await this.fs.promises.stat(`${DIR}/${path}`)).isDirectory()) await walk(path);
        else out.push(path);
      }
    };
    await walk('');
    return out.sort();
  }

  read = (path: string) => this.fs.promises.readFile(`${DIR}/${path}`).then(b => b as Uint8Array, () => null);
  write = (path: string, data: string | Uint8Array) => this.fs.put(`${DIR}/${path}`, data);
  remove = (path: string) => this.fs.promises.unlink(`${DIR}/${path}`).then(() => true, () => false);

  /** Case-insensitive substring over text files: `path:line: text`, at most `limit` hits. */
  async search(query: string, limit = 50): Promise<string[]> {
    const q = query.toLowerCase(); const hits: string[] = [];
    for (const path of await this.list()) {
      const b = await this.read(path);
      if (!b || b.length > MAX_SEARCH_BYTES || isBinary(b)) continue;
      new TextDecoder().decode(b).split('\n').forEach((line, i) => {
        if (hits.length < limit && line.toLowerCase().includes(q)) hits.push(`${path}:${i + 1}: ${line.trim().slice(0, 200)}`);
      });
      if (hits.length >= limit) break;
    }
    return hits;
  }

  /** Stage every change in the working tree and commit; null when nothing changed. */
  async commit(message: string): Promise<string | null> {
    const fs = this.fs; let changed = false;
    for (const [filepath, , work] of await git.statusMatrix({ fs, dir: DIR })) {
      if (work === 1) continue; // statusMatrix: 1 = same as HEAD (0 = deleted, 2 = new or modified)
      changed = true;
      if (work === 0) await git.remove({ fs, dir: DIR, filepath }); else await git.add({ fs, dir: DIR, filepath });
    }
    if (!changed) return null;
    return git.commit({ fs, dir: DIR, message, author: AUTHOR });
  }

  /** Push the checked-out branch to `remoteRef`. Without force the server refuses a non-fast-forward. */
  async push(remoteRef: string, force = false) {
    const ref = await git.currentBranch({ fs: this.fs, dir: DIR });
    if (!ref) throw new Error('No branch checked out');
    const r = await git.push({ fs: this.fs, http, dir: DIR, url: this.remote.url, ref, remoteRef, force, onAuth: onAuth(this.remote.token) });
    if (!r.ok || r.error) throw Object.assign(new Error(`Push refused: ${r.error ?? JSON.stringify(r.refs)}`), { code: 'push-refused' });
  }
}

/** The remote's commit for `branch`, or null when the branch does not exist. */
export async function remoteHead(remote: Remote, branch = 'main'): Promise<string | null> {
  const refs = await git.listServerRefs({ http, url: remote.url, prefix: `refs/heads/${branch}`, onAuth: onAuth(remote.token) });
  return refs.find(r => r.ref === `refs/heads/${branch}`)?.oid ?? null;
}

/** Undo a published commit: only while it is still main's tip (else 'moved'); the new commit has its parent's tree. */
export async function revert(remote: Remote, published: string): Promise<string> {
  const repo = await Repo.clone(remote, 'main', 2);
  if (repo.head !== published) throw Object.assign(new Error('main moved since the publish'), { code: 'moved' });
  const fs = repo.fs;
  const [parent] = (await git.readCommit({ fs, dir: DIR, oid: published })).commit.parent;
  if (!parent) throw new Error('Nothing to undo: the published commit has no parent');
  const { tree } = (await git.readCommit({ fs, dir: DIR, oid: parent })).commit;
  const oid = await git.commit({ fs, dir: DIR, message: `Undo ${published.slice(0, 7)}`, author: AUTHOR, tree, parent: [published], ref: 'refs/heads/main' });
  await repo.push('main');
  return oid;
}
