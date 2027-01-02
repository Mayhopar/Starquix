import { expect, it } from 'vitest';
import { runCheck } from './check.js';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

it('collects diagnostics even when another file cannot be read; JSON is complete', async () => {
  const out: string[] = [], errors: string[] = [];
  const status = await runCheck(['--json', 'missing', 'A.astro', 'B.astro'], {
    read: async f => { if (f === 'missing') throw Error('missing'); return '<div class={unknown()} />'; },
    out: s => out.push(s), error: s => errors.push(s),
  });
  expect(status).toBe(2); expect(errors).toEqual(['missing: missing']);
  expect(JSON.parse(out.join('')).map((d: any) => d.file)).toEqual(['A.astro', 'B.astro']);
});
it('returns clean, unsupported, parse and usage statuses', async () => {
  const out: string[] = [];
  const io = { read: async () => '<div class="p-4">Hi</div>', out: (s: string) => out.push(s), error: (s: string) => out.push(s) };
  expect(await runCheck(['A.astro'], io)).toBe(0);
  expect(await runCheck(['A.astro'], { ...io, read: async () => '<div class={unknown()} />' })).toBe(1);
  expect(out.join('\n')).toMatch(/A.astro:1:\d+ dynamic-expression:/);
  expect(await runCheck(['A.astro'], { ...io, read: async () => '<div class={' })).toBe(1);
  for (const args of [[], ['--bad'], ['--json']]) expect(await runCheck(args, io)).toBe(2);
});
it('packed CLI is standalone outside checkout, byte fresh, and never writes inputs', async () => {
  const root = resolve(import.meta.dirname, '..');
  const temp = await mkdtemp(join(tmpdir(), 'sq check-package-'));
  try {
    // Windows runs npm through a shell, which splits an argument at a space: the temp path goes in env and cwd instead.
    const shell = process.platform === 'win32';
    execFileSync('npm', ['pack'], { cwd: root, stdio: 'pipe', shell, env: { ...process.env, npm_config_pack_destination: temp } });
    execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', './starquix-mcp-0.1.0.tgz'], { cwd: temp, stdio: 'pipe', shell });
    const installed = join(temp, 'node_modules/starquix-mcp');
    for (const name of ['sq-editable-scan', 'sq-editable-catalog', 'sq-editable-capabilities', 'sq-class-ownership', 'sq-prop-fallback']) {
      for (const [extension, folder] of [['js', 'dist'], ['d.ts', 'src']]) {
        expect(await readFile(join(root, folder, 'shared', `${name}.${extension}`), 'utf8')).toBe(await readFile(join(root, '../preview-template/src/plugins', `${name}.${extension}`), 'utf8'));
      }
      expect(await readFile(join(installed, 'dist/shared', `${name}.js`), 'utf8')).toBe(await readFile(join(root, '../preview-template/src/plugins', `${name}.js`), 'utf8'));
    }
    const cli = join(installed, 'dist/check-cli.js');
    for (const [source, status] of [['<p>Hello</p>', 0], ['<div class={unknown()} />', 1], ['{runtime()}', 1], ['<Layout>{runtime()}</Layout>', 1], ['<p>{show ? <span>Hi</span> : runtime()}</p>', 1], ['{show && <svg/>}', 0]] as const) {
      await writeFile(join(temp, 'X.astro'), source);
      const run = spawnSync(process.execPath, [cli, 'check', '--json', 'X.astro'], { cwd: temp, encoding: 'utf8', env: { ...process.env, NODE_PATH: '' } });
      expect(run.status, run.stderr).toBe(status);
      expect(JSON.parse(run.stdout).length).toBe(status);
      expect(await readFile(join(temp, 'X.astro'), 'utf8')).toBe(source);
    }
    expect(spawnSync(process.execPath, [cli, 'wat'], { cwd: temp }).status).toBe(2);
    expect(spawnSync(process.execPath, [cli], { cwd: temp }).status).toBe(2);
  } finally { await rm(temp, { recursive: true, force: true }); }
}, 120_000);
