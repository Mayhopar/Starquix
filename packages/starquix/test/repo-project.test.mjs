import { afterEach, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRepoProject, findAstroRoot, repoPort, repoProjectId, shareable, snapshotRepo } from '../src/repo-project.mjs';

const roots = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(p => fs.rm(p, { recursive: true, force: true }))); });
async function site() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-repo-')); roots.push(dir);
  await fs.mkdir(path.join(dir, 'src/pages'), { recursive: true });
  await fs.writeFile(path.join(dir, 'astro.config.ts'), 'export default {}');
  await fs.writeFile(path.join(dir, 'src/pages/index.astro'), '<h1>Home</h1>');
  return dir;
}

it('finds the Astro root from inside the repo, and none outside one', async () => {
  const dir = await site();
  expect(await findAstroRoot(path.join(dir, 'src/pages'))).toBe(dir);
  const bare = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-bare-')); roots.push(bare);
  expect(await findAstroRoot(bare)).toBe(null);
});

it('keeps one id per folder, opens only that id and never writes on seed', async () => {
  const dir = await site();
  const project = createRepoProject(dir);
  expect(project.id).toBe(repoProjectId(dir));
  expect(createRepoProject(dir).id).toBe(project.id);
  expect(await project.exists(project.id)).toBe(true);
  expect(await project.exists('repo_other')).toBe(false);
  const before = await fs.readdir(dir);
  expect(await project.seed(project.id)).toBe(dir);
  expect(await fs.readdir(dir)).toEqual(before);
  await expect(project.snapshot('repo_other')).rejects.toThrow('Unknown project');
  const files = await project.snapshot(project.id);
  expect(Object.keys(files)).toContain('src/pages/index.astro');
});

it('keeps secrets and generated folders out of the browser copy', () => {
  for (const rel of ['.env', '.env.local', 'apps/web/.env.production', '.dev.vars', 'certs/server.key', '.astro/types.d.ts',
    '.vercel/output/x.js', '.netlify/state.json', '.wrangler/tmp/a', 'coverage/index.html', 'node_modules/a/b.js', 'dist/index.html'])
    expect(shareable(rel), rel).toBe(false);
  for (const rel of ['src/pages/index.astro', 'src/env.d.ts', '.env.example.md/x', 'public/key.png', '.gitignore'])
    expect(shareable(rel), rel).toBe(true);
});

it('follows .gitignore in a git repo, untracked files included', async () => {
  const dir = await site();
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  await fs.writeFile(path.join(dir, '.gitignore'), 'generated/\n*.log\n');
  await fs.mkdir(path.join(dir, 'generated'));
  await fs.writeFile(path.join(dir, 'generated/big.json'), '{}');
  await fs.writeFile(path.join(dir, 'debug.log'), 'x');
  await fs.writeFile(path.join(dir, '.env'), 'SECRET=1'); // not ignored here, skipped anyway
  await fs.writeFile(path.join(dir, 'src/pages/new.astro'), '<h1>New</h1>');
  expect(Object.keys(await snapshotRepo(dir)).sort()).toEqual(['.gitignore', 'astro.config.ts', 'src/pages/index.astro', 'src/pages/new.astro']);
});

it('leaves out files over the per-file cap and refuses past the total cap', async () => {
  const dir = await site();
  await fs.writeFile(path.join(dir, 'clip.mp4'), Buffer.alloc(2048));
  expect(Object.keys(await snapshotRepo(dir, { maxFile: 1024 }))).not.toContain('clip.mp4');
  await expect(snapshotRepo(dir, { maxTotal: 1024 })).rejects.toMatchObject({ code: 'SQ_TOO_LARGE' });
});

it('sends no secret on an outside edit either', async () => {
  const dir = await site();
  await fs.writeFile(path.join(dir, '.env'), 'SECRET=1');
  const project = createRepoProject(dir);
  const { files } = await project.read(project.id, ['.env', 'src/pages/index.astro']);
  expect(Object.keys(files)).toEqual(['src/pages/index.astro']);
});

it('picks the same default port for a folder on every run, clear of Astro\'s 4321', async () => {
  const dir = await site();
  expect(repoPort(dir)).toBe(repoPort(path.join(dir, '.')));
  expect(repoPort(dir)).toBeGreaterThanOrEqual(4800);
  expect(repoPort(dir)).toBeLessThan(5000);
});
