import { createRequire } from 'node:module';
import { readFile, mkdir, copyFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
const require = createRequire(import.meta.url);
const root = dirname(require.resolve('@astrojs/compiler/package.json'));
const browser = await readFile(resolve(root, 'dist/browser/index.js'), 'utf8');
// Use the runtime referenced by this exact pinned compiler, not a second Go shim.
const chunk = browser.match(/^import\{a as \w+\}from"(\.\.\/chunk-[\w-]+\.js)"/);
if (!chunk) throw new Error('Unsupported Astro compiler browser runtime layout');
const dest = new URL('../src/generated/compiler/', import.meta.url);
await mkdir(dest, { recursive: true });
await copyFile(resolve(root, 'dist/browser', chunk[1]), new URL('go.js', dest));
await copyFile(resolve(root, 'dist/astro.wasm'), new URL('astro.wasm', dest));
await writeFile(new URL('go.d.ts', dest), 'export class a { importObject: WebAssembly.Imports; run(instance: WebAssembly.Instance): Promise<void>; }\n');
