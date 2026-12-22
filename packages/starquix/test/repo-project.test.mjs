import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRepoProject, findAstroRoot, repoProjectId } from '../src/repo-project.mjs';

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
