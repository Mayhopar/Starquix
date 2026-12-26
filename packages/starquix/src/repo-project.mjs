// The one project of a `starquix` run: the user's own repo folder. Same shape as desktop's createProjects
// (exists/seed/snapshot/read, desktop/src/projects.mjs) for createSessions, but the folder is theirs: it is
// never seeded, and only its id opens.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { SKIP, readChanged, readTree } from '../../../desktop/src/projects.mjs';

const CONFIGS = ['astro.config.mjs', 'astro.config.js', 'astro.config.ts', 'astro.config.mts', 'astro.config.cjs'];

/** The nearest folder at or above `from` with an astro.config.*; null when there is none. */
export async function findAstroRoot(from) {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    const names = await fs.readdir(dir).catch(() => []);
    if (CONFIGS.some(name => names.includes(name))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/** Stable per folder, so the editor's local state (Dexie rows, journal) finds the same project on the next run. */
export const repoProjectId = dir => `repo_${createHash('sha256').update(path.resolve(dir)).digest('hex').slice(0, 16)}`;

/**
 * The default port for a repo: stable per folder, because the editor's browser storage (IndexedDB) is per origin,
 * port included. A random port each run would start empty and leave another copy of the repo behind.
 * 4800–4999: clear of Astro's 4321 and the usual dev-server ports.
 */
export const repoPort = dir => 4800 + createHash('sha256').update(path.resolve(dir)).digest().readUInt16BE(0) % 200;

// The browser copy (IndexedDB) outlives the run, so nothing secret or generated goes there: env files and build or
// deploy-tool output, on top of the desktop SKIP list. A git repo is also filtered by its own .gitignore.
const REPO_SKIP = new Set([...SKIP, '.astro', '.vercel', '.netlify', '.wrangler', '.output', 'coverage']);
const secret = name => name === '.env' || name.startsWith('.env.') || name === '.dev.vars' || /\.(pem|key)$/.test(name);
/** Whether a repo-relative path may leave the disk for the editor. */
export const shareable = rel => { const parts = rel.split('/'); return !parts.some(p => REPO_SKIP.has(p)) && !secret(parts.at(-1)); };

export const MAX_FILE = 20 * 1024 * 1024;   // larger files (videos, archives) stay on disk; Astro still serves them
export const MAX_TOTAL = 200 * 1024 * 1024; // past this the first open refuses with a clear message

/** Untracked files included, ignored ones not; null when dir isn't in a git work tree or git is missing. */
async function gitFiles(dir) {
  try {
    const { stdout } = await promisify(execFile)('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { cwd: dir, maxBuffer: 64 * 1024 * 1024 });
    return [...new Set(stdout.split('\0').filter(Boolean))];
  } catch { return null; }
}

export async function snapshotRepo(dir, { maxFile = MAX_FILE, maxTotal = MAX_TOTAL } = {}) {
  const listed = await gitFiles(dir);
  // readChanged keeps every path inside dir and never follows a symlink; deleted-but-tracked files come back as gone.
  const files = listed ? (await readChanged(dir, listed.filter(shareable))).files : await readTree(dir, '', {});
  let total = 0; const out = {};
  for (const [rel, bytes] of Object.entries(files)) {
    if (!shareable(rel)) continue;
    if (bytes.byteLength > maxFile) { console.warn(`[starquix] not copied to the editor (over ${maxFile >> 20} MB): ${rel}`); continue; }
    total += bytes.byteLength;
    if (total > maxTotal) throw Object.assign(new Error(`This project has over ${maxTotal >> 20} MB of files (after .gitignore and build folders), too much for the editor's browser copy.`), { code: 'SQ_TOO_LARGE' });
    out[rel] = bytes;
  }
  return out;
}

export function createRepoProject(dir) {
  const id = repoProjectId(dir);
  const own = projectId => { if (projectId !== id) throw new Error('Unknown project'); };
  return {
    id, dir, name: path.basename(dir),
    exists: async projectId => projectId === id,
    // createSessions calls seed on every start: the repo is already there, a seed is never written.
    async seed(projectId) { own(projectId); return dir; },
    async snapshot(projectId) { own(projectId); return snapshotRepo(dir); },
    // Outside edits (watch.mjs): the same name filter, so a saved .env never reaches the browser.
    async read(projectId, rels) {
      own(projectId);
      const { files, gone } = await readChanged(dir, (Array.isArray(rels) ? rels : []).filter(rel => typeof rel === 'string' && shareable(rel)));
      return { files: Object.fromEntries(Object.entries(files).filter(([rel]) => shareable(rel))), gone };
    },
  };
}
