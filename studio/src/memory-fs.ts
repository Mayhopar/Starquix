// In-memory fs for isomorphic-git inside a Worker (no disk). Same idea as Cloudflare's Artifacts isomorphic-git example,
// which ships its own Map-backed class. Only what isomorphic-git calls: no symlinks, no permissions.
type Entry = ({ type: 'file'; data: Uint8Array; mode: number } | { type: 'dir' }) & { mtimeMs: number; ino: number };
let inodes = 1;

const fail = (code: string, path: string) => Object.assign(new Error(`${code}: ${path}`), { code });
const norm = (p: string) => {
  const out: string[] = [];
  for (const part of p.split('/')) if (part && part !== '.') part === '..' ? out.pop() : out.push(part);
  return `/${out.join('/')}`;
};
const parent = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/';
const enc = new TextEncoder();
const dec = new TextDecoder();

function statOf(e: Entry) {
  const file = e.type === 'file';
  return {
    type: e.type, mode: file ? e.mode : 0o40000, size: file ? e.data.length : 0, ino: e.ino, uid: 1, gid: 1, dev: 1,
    mtimeMs: e.mtimeMs, ctimeMs: e.mtimeMs,
    isFile: () => file, isDirectory: () => !file, isSymbolicLink: () => false,
  };
}

export class MemoryFS {
  private entries = new Map<string, Entry>([['/', { type: 'dir', mtimeMs: 0, ino: inodes++ }]]);

  private dirAt(path: string) {
    const e = this.entries.get(path);
    if (!e) throw fail('ENOENT', path);
    if (e.type !== 'dir') throw fail('ENOTDIR', path);
  }

  promises = {
    readFile: async (p: string, opts?: { encoding?: string } | string) => {
      const e = this.entries.get(norm(p));
      if (!e) throw fail('ENOENT', p);
      if (e.type !== 'file') throw fail('EISDIR', p);
      const encoding = typeof opts === 'string' ? opts : opts?.encoding;
      return encoding ? dec.decode(e.data) : e.data;
    },
    writeFile: async (p: string, data: string | Uint8Array, opts?: { mode?: number } | string) => {
      const path = norm(p);
      this.dirAt(parent(path));
      const mode = (typeof opts === 'object' && opts?.mode) || 0o100644;
      // A new inode per write: isomorphic-git compares stat in whole seconds + inode, so a same-size rewrite within the
      // same second would otherwise look unchanged.
      this.entries.set(path, { type: 'file', data: typeof data === 'string' ? enc.encode(data) : new Uint8Array(data), mode, mtimeMs: Date.now(), ino: inodes++ });
    },
    unlink: async (p: string) => {
      const path = norm(p);
      if (this.entries.get(path)?.type !== 'file') throw fail('ENOENT', p);
      this.entries.delete(path);
    },
    readdir: async (p: string) => {
      const path = norm(p);
      this.dirAt(path);
      const prefix = path === '/' ? '/' : `${path}/`;
      return [...this.entries.keys()].filter(k => k !== path && k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
        .map(k => k.slice(prefix.length));
    },
    mkdir: async (p: string) => {
      const path = norm(p);
      if (this.entries.has(path)) throw fail('EEXIST', p);
      this.dirAt(parent(path));
      this.entries.set(path, { type: 'dir', mtimeMs: Date.now(), ino: inodes++ });
    },
    rmdir: async (p: string) => {
      const path = norm(p);
      this.dirAt(path);
      if ((await this.promises.readdir(path)).length) throw fail('ENOTEMPTY', p);
      this.entries.delete(path);
    },
    stat: async (p: string) => {
      const e = this.entries.get(norm(p));
      if (!e) throw fail('ENOENT', p);
      return statOf(e);
    },
    lstat: async (p: string) => this.promises.stat(p),
    readlink: async (p: string): Promise<string> => { throw fail('ENOENT', p); },
    symlink: async (_target: string, p: string): Promise<void> => { throw fail('EPERM', p); },
    chmod: async () => {},
  };

  /** mkdir -p, then write. */
  async put(p: string, data: string | Uint8Array) {
    const path = norm(p);
    const parts = path.split('/').slice(1, -1);
    for (let i = 1; i <= parts.length; i++) {
      const dir = `/${parts.slice(0, i).join('/')}`;
      if (!this.entries.has(dir)) await this.promises.mkdir(dir);
    }
    await this.promises.writeFile(path, data);
  }
}
