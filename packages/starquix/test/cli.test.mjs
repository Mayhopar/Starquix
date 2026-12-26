// The CLI's two commands: `starquix check` (what coding agents run, docs/reference/editable-formats.md) and the
// editor's preflight, which refuses before it starts anything.
import { afterEach, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const bin = path.resolve(import.meta.dirname, '../bin/starquix.mjs');
const roots = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(p => fs.rm(p, { recursive: true, force: true }))); });
const tmp = async () => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-cli-')); roots.push(dir); return dir; };
const run = (args, cwd) => spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', timeout: 30_000 });

it('check: exit 0 on editable markup, 1 with a JSON report on markup the editor cannot edit, files untouched', async () => {
  const dir = await tmp();
  await fs.writeFile(path.join(dir, 'Ok.astro'), '<p>Hello</p>');
  await fs.writeFile(path.join(dir, 'Bad.astro'), '{runtime()}');
  const ok = run(['check', '--json', 'Ok.astro'], dir);
  expect(ok.status, ok.stderr).toBe(0);
  const bad = run(['check', '--json', 'Bad.astro'], dir);
  expect(bad.status, bad.stderr).toBe(1);
  expect(JSON.parse(bad.stdout)).toHaveLength(1);
  expect(await fs.readFile(path.join(dir, 'Bad.astro'), 'utf8')).toBe('{runtime()}');
  expect(run(['check'], dir).status).toBe(2);
});

it('refuses outside an Astro project, and without the project\'s own Astro', async () => {
  const bare = await tmp();
  const outside = run(['--no-open'], bare);
  expect(outside.status).toBe(1);
  expect(outside.stderr).toContain('no astro.config');
  await fs.writeFile(path.join(bare, 'astro.config.mjs'), 'export default {}');
  await fs.writeFile(path.join(bare, 'package.json'), '{"type":"module"}');
  const noAstro = run(['--no-open'], bare);
  expect(noAstro.status).toBe(1);
  expect(noAstro.stderr).toContain('astro is not installed');
});
