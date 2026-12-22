// The one project of a `starquix` run: the user's own repo folder. Same shape as desktop's createProjects
// (exists/seed/snapshot/read, desktop/src/projects.mjs) for createSessions, but the folder is theirs: it is
// never seeded, and only its id opens.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readChanged, readTree } from '../../../desktop/src/projects.mjs';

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

export function createRepoProject(dir) {
  const id = repoProjectId(dir);
  const own = projectId => { if (projectId !== id) throw new Error('Unknown project'); };
  return {
    id, dir, name: path.basename(dir),
    exists: async projectId => projectId === id,
    // createSessions calls seed on every start: the repo is already there, a seed is never written.
    async seed(projectId) { own(projectId); return dir; },
    async snapshot(projectId) { own(projectId); return readTree(dir, '', {}); },
    async read(projectId, rels) { own(projectId); return readChanged(dir, rels); },
  };
}
