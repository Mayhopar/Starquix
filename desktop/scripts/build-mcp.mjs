// Bundles the coding-agent relay CLI (../mcp/src/cli.ts) into ONE file the app
// ships (mcp/starquix-mcp.mjs) and runs on its own runtime — see src/main.mjs.
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.resolve(here, '../../mcp/src/cli.ts')],
  outfile: path.resolve(here, '../mcp/starquix-mcp.mjs'),
  bundle: true, platform: 'node', format: 'esm', target: 'node20', logLevel: 'warning',
  // CommonJS deps (ws) call require() inside an ES module bundle.
  banner: { js: "import { createRequire as __sqRequire } from 'node:module'; const require = __sqRequire(import.meta.url);" },
});
console.log('mcp/starquix-mcp.mjs built');
// Keep the compiler's runtime and WASM together: it resolves astro.wasm
// relative to its own node entry point, so flattening it into a bundle breaks it.
const { execFileSync } = await import('node:child_process');
// Windows: npm is a .cmd file, which Node only starts through a shell.
execFileSync('npm', ['run', 'build'], { cwd: path.resolve(here, '../../mcp'), stdio: 'inherit', shell: process.platform === 'win32' });
const { cp, mkdir } = await import('node:fs/promises');
const { createRequire } = await import('node:module');
const compilerRequire = createRequire(path.resolve(here, '../../mcp/package.json'));
const compilerEntry = compilerRequire.resolve('@astrojs/compiler');
const compilerRoot = path.resolve(path.dirname(compilerEntry), '../..');
await mkdir(path.resolve(here, '../mcp/node_modules/@astrojs'), { recursive: true });
await cp(compilerRoot, path.resolve(here, '../mcp/node_modules/@astrojs/compiler'), { recursive: true });
await build({
  entryPoints: [path.resolve(here, '../../mcp/dist/check-cli.js')],
  outfile: path.resolve(here, '../mcp/starquix.mjs'),
  bundle: true, platform: 'node', format: 'esm', target: 'node20', logLevel: 'warning',
  external: ['@astrojs/compiler'],
});
console.log('mcp/starquix.mjs and compiler runtime built');
