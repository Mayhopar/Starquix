// On Windows npm and npx are .cmd files: Node refuses to start `npm.cmd` without a shell (EINVAL) and does not find `npm`
// (ENOENT). Only the release's Windows job would notice, so this reads the scripts and tests that job runs, on every system.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';

const root = path.resolve(import.meta.dirname, '../..');
const RUNNERS = ['spawn', 'spawnSync', 'execFile', 'execFileSync']; // exec and execSync always use a shell

/** Every npm/npx start in `code`: { line, problem }, problem null when it works on Windows and uses no shell elsewhere. */
function scan(code) {
  const nodes = [];
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (typeof node.type !== 'string') return;
    nodes.push(node);
    for (const [key, value] of Object.entries(node)) if (!/^(loc|extra|errors|\w+Comments|comments)$/.test(key)) walk(value);
  })(parse(code, { sourceType: 'module', plugins: ['typescript'], allowReturnOutsideFunction: true }).program);

  // `const npm = 'npm'`, `const shell = …`, `import { spawn as start }`, `const run = promisify(execFile)`.
  // ponytail: names are per file, not per scope; a same-named variable elsewhere in the file counts too.
  const values = new Map(); const runners = new Set(RUNNERS);
  const nameOf = n => n?.type === 'Identifier' ? n.name : n?.type === 'StringLiteral' ? n.value : n?.type === 'MemberExpression' ? nameOf(n.property) : undefined;
  for (const n of nodes) {
    if (n.type === 'ImportSpecifier' && RUNNERS.includes(nameOf(n.imported))) runners.add(n.local.name);
    if (n.type === 'ObjectProperty' && RUNNERS.includes(nameOf(n.key)) && n.value.type === 'Identifier') runners.add(n.value.name);
    if (n.type !== 'VariableDeclarator' || n.id.type !== 'Identifier' || !n.init) continue;
    values.set(n.id.name, [...values.get(n.id.name) ?? [], n.init]);
    const from = n.init.type === 'CallExpression' && nameOf(n.init.callee) === 'promisify' ? n.init.arguments[0] : n.init;
    if (runners.has(nameOf(from))) runners.add(n.id.name);
  }
  /** What an expression can be: both sides of a condition, and a variable's values. */
  const options = (n, seen = []) => {
    if (!n || seen.includes(n)) return [];
    const next = m => options(m, [...seen, n]);
    if (/^(TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|ParenthesizedExpression)$/.test(n.type)) return next(n.expression);
    if (n.type === 'ConditionalExpression') return [...next(n.consequent), ...next(n.alternate)];
    if (n.type === 'LogicalExpression') return [...next(n.left), ...next(n.right)];
    if (n.type === 'Identifier' && values.has(n.name)) return values.get(n.name).flatMap(next);
    return [n];
  };
  const text = n => n.type === 'StringLiteral' ? n.value : n.type === 'TemplateLiteral' ? n.quasis[0].value.cooked : '';
  const isWin32 = n => n.type === 'BinaryExpression' && /^===?$/.test(n.operator)
    && [[n.left, n.right], [n.right, n.left]].some(([a, b]) => code.slice(a.start, a.end) === 'process.platform' && text(b) === 'win32');
  const every = (list, test) => list.length > 0 && list.every(test);
  const win32Shell = arg => every(options(arg), o => o.type === 'ObjectExpression'
    && every(options(o.properties.findLast(p => p.type === 'ObjectProperty' && nameOf(p.key) === 'shell')?.value), isWin32));

  const found = [];
  for (const n of nodes) {
    const line = n.loc.start.line;
    if ((n.type === 'StringLiteral' && /\bnp[mx]\.cmd\b/i.test(n.value)) || (n.type === 'TemplateElement' && /\bnp[mx]\.cmd\b/i.test(n.value.raw))) {
      found.push({ line, problem: 'names npm.cmd or npx.cmd' });
    }
    if (!/^(Optional)?CallExpression$/.test(n.type) || !runners.has(nameOf(n.callee))) continue;
    if (!options(n.arguments[0]).some(c => /^np[mx](\.cmd)?(\s|$)/i.test(text(c)))) continue;
    const args = options(n.arguments[1]).flatMap(a => a.type === 'ArrayExpression' ? a.elements : []);
    found.push({ line, problem: !n.arguments.slice(1).some(win32Shell) ? "needs shell: process.platform === 'win32'"
      // The shell splits an unquoted path at a space. Use cwd, env or a relative name.
      : args.some(a => a && /^(Identifier|CallExpression|MemberExpression)$/.test(a.type)) ? 'passes a computed argument through the shell' : null });
  }
  return found;
}
const problems = code => scan(code).map(c => c.problem).filter(Boolean);

const walkDir = dir => readdirSync(path.join(root, dir), { recursive: true }).map(f => path.posix.join(dir, f.replaceAll('\\', '/')));
const files = [
  ...walkDir('desktop/scripts').filter(f => /^desktop\/scripts\/build-[^/]*$/.test(f)),
  ...['mcp/scripts', 'mcp/src', 'studio/scripts', 'scripts'].flatMap(walkDir),
].filter(f => /\.[cm]?[jt]s$/.test(f) && !f.endsWith('.d.ts') && !f.includes('node_modules/'));
const release = files.map(file => ({ file, calls: scan(readFileSync(path.join(root, file), 'utf8')) }));

describe('npm in the release path works on Windows', () => {
  it('every call goes through a shell on Windows only', () => {
    expect(release.flatMap(({ file, calls }) => calls.filter(c => c.problem).map(c => `${file}:${c.line} ${c.problem}`))).toEqual([]);
  });

  it('the scan sees every folder and the calls known to be there', () => {
    for (const dir of ['desktop/scripts/', 'mcp/scripts/', 'mcp/src/', 'studio/scripts/', 'scripts/']) expect(files.some(f => f.startsWith(dir)), dir).toBe(true);
    const count = Object.fromEntries(release.map(({ file, calls }) => [file, calls.length]));
    expect(count).toMatchObject({ 'desktop/scripts/build-mcp.mjs': 1, 'desktop/scripts/build-runtime-deps.mjs': 1, 'mcp/src/check.test.ts': 2 });
  });

  it.each([
    ['npm.cmd by platform', `execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], { cwd, stdio: 'inherit' })`],
    ['npm.cmd with a shell', `execFileSync('npm.cmd', ['ci'], { shell: process.platform === 'win32' })`],
    ['no shell', `execFileSync('npm', ['pack'], { cwd: root, stdio: 'pipe' })`],
    ['no options', `spawn('npm', ['ci'])`],
    ['npx', `spawnSync('npx', ['tsc'], { cwd })`],
    ['several lines', `cp.spawnSync(\n  // build\n  'npm',\n  [\n    'ci',\n  ],\n  {\n    cwd,\n  },\n)`],
    ['a shell everywhere', `spawn('npm', ['ci'], { shell: true })`],
    ['a shell everywhere but Windows', `spawn('npm', ['ci'], { shell: process.platform !== 'win32' })`],
    ['a shell in a comment only', `spawn('npm', ['ci'], { cwd /* shell: process.platform === 'win32' */ })`],
    ['a shell on another call', `spawn('npm', ['ci']); spawn('node', [], { shell: process.platform === 'win32' })`],
    ['command in a variable', `const npm = 'npm'; spawn(npm, ['ci'])`],
    ['renamed import', `import { execFileSync as start } from 'node:child_process'; start('npm', ['ci'])`],
    ['promisified', `const start = promisify(execFile); await start('npm', ['ci'])`],
    ['TypeScript', `const run = (args: string[]): Buffer => execFileSync('npm', args as string[], { stdio: 'pipe' } as const)`],
    ['a path the shell would split', `execFileSync('npm', ['install', join(temp, 'a.tgz')], { shell: process.platform === 'win32' })`],
  ])('refuses: %s', (_, code) => { expect(problems(code)).not.toEqual([]); });

  it.each([
    ['inline', `execFileSync('npm', ['ci', \`--cpu=\${arch}\`, ...cross], { cwd: out, shell: process.platform === 'win32' })`, 1],
    ['several lines', `spawnSync(\n  'npx',\n  ['tsc'],\n  { cwd,\n    shell: process.platform === 'win32' },\n)`, 1],
    ['shell and options in variables', `const shell = process.platform === 'win32'; const o = { cwd, shell }; spawn('npm', ['ci'], o)`, 1],
    ['other programs', `spawn(process.execPath, ['npm']); execFileSync('ps', ['-ax']); /npm/.exec('npm')`, 0],
    ['text and comments', `// never npm.cmd\nconsole.log('run npm ci'); list.includes('npm')`, 0],
  ])('accepts: %s', (_, code, calls) => { expect(scan(code)).toEqual(Array(calls).fill({ line: expect.any(Number), problem: null })); });
});
