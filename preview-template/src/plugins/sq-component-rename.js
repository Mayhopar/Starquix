import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, lstatSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { discardTmp, writeFileAtomic } from './sq-atomic-write.js';
import { astroImportPaths } from './sq-component-imports.js';
import { withSourceFileLocks } from './sq-file-write-lock.js';
import { ComponentFileError, importGraph, resolveInRoot } from './sq-project-fs.js';

const conflict = message => { throw new ComponentFileError(message, 409); };
const stale = () => conflict('Files changed during rename. Please try again.');
const lessThan = '<'.charCodeAt(0);
const validName = /^[A-Z][A-Za-z0-9]*$/;

function literalPath(node) {
  while (['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'ParenthesizedExpression'].includes(node?.type)) {
    node = node.expression;
  }
  if (node?.type === 'StringLiteral') return node.value;
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
}

function walk(node, visit) {
  if (!node?.type) return;
  visit(node);
  for (const [key, child] of Object.entries(node)) {
    if (Array.isArray(child)) {
      for (const item of child) walk(item, visit);
    } else if (child?.type) {
      // Static keys aren't local bindings or references. A shorthand's value
      // is still visited, as are destructuring targets and computed keys.
      if (key === 'property' && !node.computed && node.type.endsWith('MemberExpression')) continue;
      if (key === 'key' && !node.computed) continue;
      if (key === 'imported' && node.type === 'ImportSpecifier') continue;
      walk(child, visit);
    }
  }
}

// Self-closing nodes can have no end, or an end inside an attribute. Verify
// the delimiter immediately after the final attribute, even if it contains >.
function selfClosing(bytes, node, nameEnd, refuse) {
  const attr = node.attributes.at(-1);
  let at = nameEnd;
  if (attr) {
    at = attr.position.start.offset;
    const tail = bytes.subarray(at).toString();
    let token = attr.name;
    if (attr.kind === 'spread' || attr.kind === 'shorthand') {
      token += '}';
    } else if (attr.kind !== 'empty') {
      const assign = /^\s*=\s*/.exec(tail.slice(attr.name.length));
      if (!assign) refuse();
      token += assign[0] + (attr.kind === 'expression' ? '{' + attr.value + '}' : attr.raw);
    }
    if (!tail.startsWith(token)) refuse();
    at += Buffer.byteLength(token);
  }
  const end = /^\s*(\/?)>/.exec(bytes.subarray(at).toString());
  if (!end) refuse();
  return end[1] === '/';
}

// Only direct relative default imports are editable. A matching path in an
// example string or comment is not an import. Unsupported references refuse
// the whole operation before the first write.
async function renameInImporter(file, source, component, destination) {
  const old = path.posix.basename(component, '.astro');
  const name = path.posix.basename(destination, '.astro');
  const refuse = () => conflict(`Can't safely rename ${old} in ${file}`);
  // Query imports such as Hero.astro?raw still depend on the moved file.
  // Include them in matching, then reject anything beyond the plain path.
  const resolve = spec => typeof spec === 'string' && spec.startsWith('.') && path.posix.join(path.posix.dirname(file), spec.split(/[?#]/, 1)[0]);
  const targets = [component, destination].map(file => file.toLowerCase());
  const relevant = spec => {
    if (typeof spec !== 'string') return false;
    const relative = resolve(spec);
    if (relative) return targets.includes(relative.toLowerCase());
    // Absolute paths and aliases are never editable. An unknown alias can
    // still name either file, so refuse even when a normal import is present.
    const basename = path.posix.basename(spec.replace(/\.astro[?#][\s\S]*$/i, '.astro')).toLowerCase();
    return targets.some(target => path.posix.basename(target) === basename);
  };
  // Outside Astro frontmatter use the graph's conservative literal scan.
  const refuseExternalImports = text => {
    for (const spec of astroImportPaths(text)) {
      if (relevant(spec)) refuse();
    }
  };
  if (!file.endsWith('.astro')) {
    refuseExternalImports(source);
    return null;
  }

  const { parse } = await import('@astrojs/compiler');
  const { ast, diagnostics } = await parse(source);
  const header = ast.children.find(node => node.type === 'frontmatter');
  const bytes = Buffer.from(source);
  refuseExternalImports(bytes.subarray(header?.position.end.offset ?? 0).toString());
  if (!header) return null;
  // Babel ships with the preview and desktop Astro installs (via magicast).
  // Load on demand so projects missing the parser can still run the server.
  const babel = await import('@babel/parser').catch(refuse);
  const javascript = code => {
    try { return babel.parse(code, { sourceType: 'module', allowReturnOutsideFunction: true, plugins: ['typescript'], attachComment: false }); }
    catch { refuse(); }
  };
  const program = javascript(header.value);
  const imports = [];
  walk(program, node => {
    if (node.type === 'TSImportType' && relevant(node.argument?.value)) refuse();
    if (node.type === 'TSExternalModuleReference' && relevant(node.expression?.value)) refuse();
    if (node.type === 'ImportExpression' ||
        (node.type === 'CallExpression' && (node.callee.type === 'Import' || node.callee.name === 'require'))) {
      const arg = node.type === 'ImportExpression' ? node.source : node.arguments[0];
      if (relevant(literalPath(arg))) refuse();
      // Check the graph's literal view too, scoped to actual calls so that
      // comments and strings containing example imports stay editable.
      refuseExternalImports(header.value.slice(node.start, node.end));
    }
    if (!relevant(node.source?.value)) return;
    if (node.type !== 'ImportDeclaration' || resolve(node.source.value) !== component) refuse();
    imports.push(node);
  });
  if (!imports.length) return null;
  if (imports.length !== 1 || diagnostics.some(d => d.severity === 1) || file === component) refuse();
  const declaration = imports[0];
  const binding = declaration.specifiers[0];
  if (declaration.specifiers.length !== 1 || binding.type !== 'ImportDefaultSpecifier' || declaration.importKind === 'type') refuse();
  const local = binding.local;
  if (local.name === name || !validName.test(old)) refuse();

  // Babel uses UTF-16 indices, Astro uses UTF-8 bytes. Verify all spans against
  // the original buffer before splicing, including the compiler's root offset.
  const headerStart = header.position.start.offset + 3;
  const offset = index => headerStart + Buffer.byteLength(header.value.slice(0, index));
  const spec = declaration.source;
  if (header.value.slice(spec.start + 1, spec.end - 1) !== spec.value || !spec.value.endsWith('/' + old + '.astro')) refuse();
  const edits = [offset(spec.end - 1 - '.astro'.length - old.length)];
  if (local.name === old) {
    if (name === 'Astro' || name === 'Fragment') refuse();
    edits.push(offset(local.start));
    const rejectReference = node => {
      if (node !== local && node.type === 'Identifier' && (node.name === name || node.name === old)) refuse();
    };
    walk(program, rejectReference);
    for (const comment of program.comments) {
      if (comment.type !== 'CommentLine') continue;
      const marker = /^\/\/ @sq-main (\w+)[ \t]*$/.exec(header.value.slice(comment.start, comment.end));
      if (!marker || !/^[ \t]*$/.test(header.value.slice(header.value.lastIndexOf('\n', comment.start) + 1, comment.start))) continue;
      if (marker[1] === name) refuse();
      if (marker[1] === old) edits.push(offset(comment.start + '// @sq-main '.length));
    }

    const expression = code => walk(javascript('(' + code + '\n)'), rejectReference);
    const visit = node => {
      if (node.type === 'expression') {
        // Embedded markup is visited separately. Only parse the surrounding JS.
        const code = node.children.map(child => child.type === 'text' ? child.value : '(null)').join('');
        if (code.trim()) expression(code);
      }
      if (node.type === 'component') {
        if (node.name === name || node.name.startsWith(name + '.') || node.name.startsWith(old + '.')) refuse();
        if (node.name === old) {
          const { start, end } = node.position;
          const at = start.offset + (bytes[start.offset] === lessThan ? 1 : 0);
          if (bytes[at - 1] !== lessThan) refuse();
          edits.push(at);
          if (!selfClosing(bytes, node, at + old.length, refuse)) {
            if (!end) refuse();
            const close = bytes.lastIndexOf('<', end.offset - 1);
            if (close <= at || !new RegExp('^</' + old + '\\s*>$').test(bytes.subarray(close, end.offset).toString())) refuse();
            edits.push(close + 2);
          }
        }
      }
      for (const attr of node.attributes ?? []) {
        if (attr.kind === 'expression') expression(attr.value);
        if (attr.kind === 'template-literal') expression(attr.raw);
        if (attr.kind === 'shorthand' || attr.kind === 'spread') expression(attr.name);
        if (attr.name !== 'data-sq-set' || attr.kind !== 'quoted') continue;
        if (attr.value === name) refuse();
        if (attr.value !== old) continue;
        const at = attr.position.start.offset;
        const prefix = /^data-sq-set\s*=\s*["']/.exec(bytes.subarray(at).toString());
        if (!prefix) refuse();
        edits.push(at + Buffer.byteLength(prefix[0]));
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(ast);
  }

  let cursor = 0;
  const parts = [];
  for (const at of edits.sort((a, b) => a - b)) {
    if (at < cursor || bytes.subarray(at, at + old.length).toString() !== old) refuse();
    parts.push(bytes.subarray(cursor, at).toString(), name);
    cursor = at + old.length;
  }
  parts.push(bytes.subarray(cursor).toString());
  return parts.join('');
}

// Capture a superset of the direct import graph before waiting for locks. A
// second synchronous scan detects new importers (including previously unrelated
// files), removals and changed source bytes even across async compiler calls.
function capture(dir, component, destination) {
  const sources = new Map();
  const names = [component, destination].map(file => path.posix.basename(file));
  function visit(folder) {
    for (const entry of readdirSync(path.join(dir, folder), { withFileTypes: true })) {
      const file = path.posix.join(folder, entry.name);
      if (entry.isDirectory()) { visit(file); continue; }
      if (!/\.(astro|mdx?)$/.test(file)) continue;
      if (!entry.isFile()) conflict(`Cannot inspect linked source ${file}`);
      const bytes = readFileSync(path.join(dir, file));
      if (file !== component && file !== destination && !names.some(name => bytes.includes(name))) continue;
      const source = bytes.toString();
      if (!bytes.equals(Buffer.from(source))) conflict(`Invalid UTF-8 in ${file}`);
      sources.set(file, source);
    }
  }
  visit('src');
  return sources;
}

function checkSource(abs, expected) {
  if (!lstatSync(abs, { throwIfNoEntry: false })?.isFile() || !readFileSync(abs).equals(Buffer.from(expected))) stale();
}

function checkReplay(files, expected) {
  if (expected === undefined) return;
  if (!Array.isArray(expected) || expected.length !== files.length) stale();
  const byFile = new Map(expected.map(change => [change?.file, change]));
  for (const { file, beforeSource, afterSource } of files) {
    const saved = byFile.get(file);
    if (saved?.beforeSource !== beforeSource || saved?.afterSource !== afterSource) stale();
  }
}

function commit(plans, from, to, original, checkGraph) {
  const backups = new Set();
  const written = [];
  let linked = false;
  try {
    // Allocate recovery bytes before touching any source. Even a failed
    // rollback on a full disk leaves an independent copy beside the importer.
    for (const plan of plans) {
      plan.backup = plan.abs + '.' + randomUUID() + '.sq-rename-backup';
      writeFileSync(plan.backup, plan.beforeSource, { flag: 'wx', mode: 0o600 });
      backups.add(plan.backup);
    }
    for (const plan of plans) {
      writeFileAtomic(plan.abs, plan.afterSource, 'utf8', () => checkSource(plan.abs, plan.beforeSource));
      written.push(plan);
    }
    checkGraph();
    // POSIX rename would replace a destination created after the last check.
    // Same-directory hard link creation is exclusive. No overwrite fallback.
    linkSync(from, to);
    linked = true;
    checkSource(to, original);
    checkSource(from, original);
    unlinkSync(from);
  } catch (error) {
    const failures = [];
    if (linked) {
      try {
        checkSource(from, original);
        checkSource(to, original);
        const a = lstatSync(from), b = lstatSync(to);
        if (a.dev !== b.dev || a.ino !== b.ino) stale();
        unlinkSync(to);
      } catch (restore) { failures.push(`destination retained: ${restore.message}`); }
    }
    for (const plan of written.reverse()) {
      try {
        writeFileAtomic(plan.abs, plan.beforeSource, 'utf8', () => checkSource(plan.abs, plan.afterSource));
      } catch (restore) {
        backups.delete(plan.backup);
        failures.push(`${plan.file}: ${restore.message}. Original saved as ${path.basename(plan.backup)}`);
      }
    }
    if (failures.length) throw new Error(`${error.message}. Rollback incomplete. ${failures.join('. ')}`, { cause: error });
    if (error.code === 'EEXIST') stale();
    throw error;
  } finally {
    for (const backup of backups) discardTmp(backup);
  }
}

export async function renameLocalComponent(dir, root, rel, name, expected, guardedHistory = false) {
  if (typeof name !== 'string' || !validName.test(name) || !rel.endsWith('.astro') || rel.includes('\\')
      || rel.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new ComponentFileError('Invalid component name or path', 400);
  }
  const from = resolveInRoot(root, rel);
  const component = path.posix.join('src/components', rel);
  const nextPath = path.posix.join(path.posix.dirname(rel), name + '.astro');
  const destination = path.posix.join('src/components', nextPath);
  const to = resolveInRoot(root, nextPath);
  if (!existsSync(from)) throw new ComponentFileError('Component file not found', 404);
  if (realpathSync(from) !== path.join(realpathSync(dir), component) || !lstatSync(from).isFile()) {
    throw new ComponentFileError('Expected a component file inside src', 400);
  }
  if (from === to) {
    checkReplay([], expected);
    return { nextPath, importers: [], files: [] };
  }
  if (existsSync(to)) conflict(`A component named "${name}" already exists`);
  const baseline = capture(dir, component, destination);
  const original = baseline.get(component);
  if (original === undefined || baseline.has(destination)) stale();
  const locks = [to, ...Array.from(baseline.keys(), file => path.join(dir, file))];
  return withSourceFileLocks(locks, async () => {
    const plans = [];
    for (const [file, beforeSource] of baseline) {
      const afterSource = await renameInImporter(file, beforeSource, component, destination);
      if (afterSource === null) continue;
      // Assets replays by name alone. Refuse under the same locks and graph
      // checks as a guarded rename, before any file or folder can move.
      if (!guardedHistory && expected === undefined) {
        conflict(`Can't rename ${path.posix.basename(rel, '.astro')}: imported by ${file}`);
      }
      // Reparse the proposed bytes in reverse. The old path is now the
      // forbidden destination, including secondary aliases and import().
      if (await renameInImporter(file, afterSource, destination, component) !== beforeSource) stale();
      plans.push({ file, beforeSource, afterSource, abs: path.join(dir, file) });
    }
    const files = [
      { file: component, beforeSource: original, afterSource: null },
      { file: destination, beforeSource: null, afterSource: original },
      ...plans.map(({ file, beforeSource, afterSource }) => ({ file, beforeSource, afterSource })),
    ];
    checkReplay(files, expected);
    // The dependency graph also sees sources the Astro rewriter cannot edit,
    // such as TypeScript re-exports. Both directions must cover every importer.
    const graph = importGraph(dir);
    const planned = new Set(plans.map(plan => plan.file));
    for (const target of [component, destination]) {
      for (const file of graph.get(target) ?? []) {
        if (!planned.has(file)) conflict(`Can't rename ${path.posix.basename(rel, '.astro')}: imported by ${file}`);
      }
    }
    const checkGraph = () => {
      const current = capture(dir, component, destination);
      if (current.size !== baseline.size || existsSync(to)) stale();
      for (const [file, source] of baseline) if (current.get(file) !== source) stale();
    };
    checkGraph();
    for (const plan of plans) baseline.set(plan.file, plan.afterSource);
    commit(plans, from, to, original, checkGraph);
    return { nextPath, importers: plans.map(p => p.file), files };
  });
}
