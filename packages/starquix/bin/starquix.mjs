#!/usr/bin/env node
// npx starquix [dir] [--port N] [--no-open]: the Starquix editor on this Astro repo, in the browser.
// npx starquix check [--json] <files>: the editability checker coding agents run after writing .astro files
// (docs/reference/editable-formats.md). It was starquix-mcp's `starquix` command; one package owns the name now.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';

const fail = message => { console.error(`starquix: ${message}`); process.exit(1); };

if (process.argv[2] === 'check') await check(process.argv.slice(3));
else await openEditor();

async function check(args) {
  const { runCheck } = await import('starquix-mcp/dist/check.js');
  process.exitCode = await runCheck(args, {
    read: file => readFile(file, 'utf8'), out: text => console.log(text), error: text => console.error(text) });
}

async function openEditor() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    port: { type: 'string' }, 'no-open': { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h' } } });
  if (values.help) {
    console.log('Usage: starquix [dir] [--port N] [--no-open]\n       starquix check [--json] <files>\n\n'
      + 'Opens the Starquix visual editor on the Astro project in dir (default: here).\n'
      + 'check: reports markup in .astro files the editor cannot edit.');
    process.exit(0);
  }
  // Loaded here, not at the top: `check` needs none of the host.
  const { createHost } = await import('../src/host.mjs');
  const { editorDir, templateDir } = await import('../src/paths.mjs');
  const { createRepoProject, findAstroRoot, repoPort } = await import('../src/repo-project.mjs');

  const dir = await findAstroRoot(positionals[0] ?? process.cwd());
  if (!dir) fail('no astro.config.* here or in a parent folder. Run it inside an Astro project.');

  // Preflight: their own Astro, from their own node_modules. We never install or link one.
  let astroVersion;
  try { astroVersion = createRequire(path.join(dir, 'package.json'))('astro/package.json').version; }
  catch { fail(`astro is not installed in ${dir}. Run your package manager's install first.`); }
  const major = Number(astroVersion.split('.')[0]);
  if (major < 5) fail(`Astro ${astroVersion} is too old: Starquix needs Astro 5 or newer.`);
  if (!existsSync(path.join(editorDir, 'index.html'))) fail('the editor build is missing (npm run build:editor in packages/starquix).');

  // The editor keeps its copy of the repo in browser storage, which is per origin (port included): the same port
  // each run finds it again. An explicit --port that's taken is an error; the derived one falls back to a free port.
  const explicit = values.port !== undefined;
  if (explicit && !(Number.isInteger(Number(values.port)) && Number(values.port) > 0 && Number(values.port) < 65536)) fail(`--port ${values.port} is not a port number.`);
  const port = explicit ? Number(values.port) : repoPort(dir);
  const start = p => createHost({ project: createRepoProject(dir), templateDir, editorDir, port: p });
  let host;
  try { host = await start(port); } catch (error) {
    if (error?.code !== 'EADDRINUSE') throw error;
    if (explicit) fail(`port ${port} is in use. Pick another with --port, or leave it out.`);
    host = await start(0);
    console.log(`\n  Port ${port} (this project's usual one) is in use, so this run is on ${new URL(host.origin).port}:`
      + " the editor's browser data from earlier runs (its copy of your files, local history) isn't on this port."
      + ' Your files on disk are not affected.');
  }
  console.log(`\n  Starquix on ${dir} (Astro ${astroVersion})\n\n  ${host.url}\n\n  Edits are written to your files. Ctrl+C to stop.\n`);

  if (!values['no-open']) {
    const [cmd, ...args] = process.platform === 'darwin' ? ['open'] : process.platform === 'win32' ? ['cmd', '/c', 'start', '""'] : ['xdg-open'];
    spawn(cmd, [...args, host.url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }

  let closing = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
    if (closing) process.exit(1); // a second Ctrl+C: don't wait
    closing = true; console.log('\n  Stopping…');
    void host.close().finally(() => process.exit(0));
  });
}
