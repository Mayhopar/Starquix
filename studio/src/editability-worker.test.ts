import { expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

it('precompiled compiler runs real agent writes in Workers, accepting supported and refusing unsupported source', async () => {
  const root = resolve(import.meta.dirname, '..');
  const temp = await mkdtemp(join(tmpdir(), 'sq-studio-worker-'));
  let worker: Miniflare | undefined;
  try {
    execFileSync(process.execPath, ['scripts/copy-compiler.mjs'], { cwd: root });
    const require = createRequire(import.meta.url);
    const compiler = dirname(require.resolve('@astrojs/compiler/package.json'));
    const browser = await readFile(join(compiler, 'dist/browser/index.js'), 'utf8');
    const chunk = browser.match(/^import\{a as \w+\}from"(\.\.\/chunk-[\w-]+\.js)"/)![1];
    expect((await readFile(join(root, 'src/generated/compiler/go.js'))).equals(await readFile(resolve(compiler, 'dist/browser', chunk)))).toBe(true);
    expect((await readFile(join(root, 'src/generated/compiler/astro.wasm'))).equals(await readFile(join(compiler, 'dist/astro.wasm')))).toBe(true);
    const config = join(temp, 'wrangler.json');
    await writeFile(config, JSON.stringify({ name: 'sq-editability-test', main: join(root, 'src/test/editability-worker.ts'),
      compatibility_date: '2026-09-01', compatibility_flags: ['nodejs_compat'],
      alias: { '#editable-checker': join(root, 'src/editability-worker.ts'),
        '@astrojs/compiler/astro.wasm?url': join(root, 'src/no-wasm.ts') } }));
    const out = join(temp, 'dist');
    execFileSync(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'deploy', '--dry-run', '--config', config, '--outdir', out],
      { cwd: root, stdio: 'pipe', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
    worker = new Miniflare(convertV4MiniflareOptions({ name: 'checker', rootPath: out, modulesRoot: out, modules: [
      { type: 'ESModule', path: join(out, 'editability-worker.js') },
      ...(await readdir(out)).filter(name => name.endsWith('.wasm')).map(name => ({ type: 'CompiledWasm' as const, path: join(out, name) })),
    ], compatibilityDate: '2026-09-01', compatibilityFlags: ['nodejs_compat'] }));
    const response = await worker.dispatchFetch('http://localhost');
    expect(response.status).toBe(200);
    const result = await response.json() as any;
    expect(result.writes).toEqual(['src/good.astro']);
    expect(result.files['src/old.astro']).toBe('<div class={unknown()} /><p>Old</p>');
    expect(result.files['src/bad.astro']).toBeUndefined();
    expect(result.files['src/branch.astro']).toBeUndefined();
    expect(result.results.join('\n')).toMatch(/src\/branch.astro:1:\d+ dynamic-expression/);
    expect(result.results.join('\n')).toMatch(/src\/old.astro:1:1 dynamic-expression/);
    expect(result.results.join('\n')).toMatch(/src\/bad.astro:1:1 dynamic-expression/);
  } finally { await worker?.dispose(); await rm(temp, { recursive: true, force: true }); }
}, 60_000);
