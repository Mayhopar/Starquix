export function openingTagAttributes(tagContent) {
  const tagName = tagContent.match(/^<[a-zA-Z][a-zA-Z0-9.:-]*/);
  if (!tagName) throw new Error('Could not parse element tag');
  let pos = tagName[0].length;
  const fail = () => { throw new Error('Could not safely parse attributes; edit this element in code'); };
  const quoted = (quote, expression) => {
    pos++;
    while (pos < tagContent.length) {
      const ch = tagContent[pos++];
      if (expression && ch === '\\') pos++;
      else if (ch === quote) return;
      else if (expression && quote === '`' && ch === '$' && tagContent[pos] === '{') braced();
    }
    fail();
  };
  const braced = () => {
    pos++;
    let previousToken = '{';
    while (pos < tagContent.length) {
      const ch = tagContent[pos];
      if (ch === '}') { pos++; return; }
      if (ch === '{') { braced(); previousToken = '}'; }
      else if (ch === '"' || ch === "'" || ch === '`') { quoted(ch, true); previousToken = 'literal'; }
      else if (tagContent.startsWith('/*', pos)) {
        const end = tagContent.indexOf('*/', pos + 2);
        if (end < 0) fail();
        pos = end + 2;
      } else if (tagContent.startsWith('//', pos)) {
        const end = tagContent.indexOf('\n', pos + 2);
        if (end < 0) fail();
        pos = end + 1;
      } else if (ch === '/' && /^(?:[({[=,:!&|?;+*%~<>-]|return|case|typeof|yield)$/.test(previousToken)) {
        // A regular-expression literal is opaque, including braces in character classes.
        pos++;
        let inClass = false, closed = false;
        while (pos < tagContent.length) {
          const token = tagContent[pos++];
          if (token === '\\') pos++;
          else if (token === '[') inClass = true;
          else if (token === ']') inClass = false;
          else if (token === '/' && !inClass) { closed = true; break; }
          else if (token === '\n' || token === '\r') fail();
        }
        if (!closed) fail();
        previousToken = 'literal';
      } else if (/[A-Za-z_$]/.test(ch)) {
        const start = pos++;
        while (/[\w$]/.test(tagContent[pos] || '')) pos++;
        previousToken = tagContent.slice(start, pos);
      } else {
        // Comments and whitespace do not change the preceding significant token.
        if (!/\s/.test(ch)) previousToken = ch;
        pos++;
      }
    }
    fail();
  };
  const attributes = [];
  const spreads = [];
  while (pos < tagContent.length) {
    while (/\s/.test(tagContent[pos] || '')) pos++;
    if (tagContent[pos] === '>' || tagContent.startsWith('/>', pos)) break;
    if (tagContent[pos] === '{') { const start = pos; braced(); spreads.push({ start, end: pos }); continue; }
    const start = pos;
    const name = /^[^\s=/>{}"']+/.exec(tagContent.slice(pos))?.[0];
    if (!name) fail();
    pos += name.length;
    const nameEnd = pos;
    while (/\s/.test(tagContent[pos] || '')) pos++;
    let valueStart = null;
    if (tagContent[pos] === '=') {
      pos++;
      while (/\s/.test(tagContent[pos] || '')) pos++;
      valueStart = pos;
      const ch = tagContent[pos];
      if (ch === '"' || ch === "'") quoted(ch, false);
      else if (ch === '{') braced();
      else {
        while (pos < tagContent.length && !/[\s>]/.test(tagContent[pos]) && !tagContent.startsWith('/>', pos)) pos++;
        if (pos === valueStart) fail();
      }
    } else pos = nameEnd;
    attributes.push({ name, start, end: pos, valueStart });
  }
  if (tagContent[pos] !== '>' && !tagContent.startsWith('/>', pos)) fail();
  const endOffset = pos + (tagContent.startsWith('/>', pos) ? 2 : 1);
  return { insertPos: tagName[0].length, attributes, spreads, endOffset };
}

/** Explicit one-pass UTF-8 byte → UTF-16 code-unit map. */
export function byteToCodeUnitMap(source) {
  const map = [];
  let byte = 0, unit = 0;
  const encoder = new TextEncoder();
  for (const point of source) {
    const width = encoder.encode(point).length;
    for (let i = 0; i < width; i++) map[byte++] = unit;
    unit += point.length;
  }
  map[byte] = unit;
  return map;
}

// The browser build of @astrojs/compiler must be initialized with its WASM
// before parse; the Node build parses directly (no `initialize` export). Probe
// first so an already-initialized caller is reused rather than re-initialized.
// Exported for the browser-initialization regression test; the production
// callers use `initializedParser`, which caches only successful loads.
export async function loadScanParser(importCompiler = () => import('@astrojs/compiler'), importWasm = () => import('@astrojs/compiler/astro.wasm?url')) {
  const compiler = await importCompiler();
  try {
    await compiler.parse('<div />', { position: true });
    return compiler.parse;
  } catch (error) {
    if (typeof compiler.initialize !== 'function' || !/initialize/i.test(String(error?.message ?? error))) throw error;
    const wasm = await importWasm();
    await compiler.initialize({ wasmURL: wasm.default });
    return compiler.parse;
  }
}

let loadCompiler;
function initializedParser() {
  if (!loadCompiler) {
    loadCompiler = loadScanParser().catch(error => { loadCompiler = undefined; throw error; });
  }
  return loadCompiler;
}

/** Only authored AST markup is visited; code text is never reparsed as markup. */
export async function scanEditableSource(source, parser) {
  const tags = [], diagnostics = [], outputs = [];
  const map = byteToCodeUnitMap(source);
  try {
    const parse = parser ?? (await initializedParser());
    const result = await parse(source, { position: true });
    for (const diagnostic of result.diagnostics || []) {
      // Severity 1 is an error. A warning or a hint (a <script> with an attribute) still compiles, so the page stays editable.
      if (diagnostic.severity && diagnostic.severity !== 1) continue;
      const loc = diagnostic.location;
      const lineStart = loc ? source.split('\n').slice(0, loc.line - 1).reduce((n, line) => n + line.length + 1, 0) : 0;
      diagnostics.push({ offset: lineStart + Math.max(0, (loc?.column || 1) - 1), reason: diagnostic.text || String(diagnostic) });
    }
    function walk(node, expressions = []) {
      // The compiler recovers an unfinished expression without reporting an
      // error. It has no end position; never accept that recovered source.
      if (node.type === 'expression' && !node.position?.end) {
        diagnostics.push({ offset: map[node.position?.start?.offset] ?? 0, reason: 'Unterminated Astro expression' });
      }
      if (node.type === 'text' && !expressions.length && /<[A-Za-z][\w:-]*(?:\s|$)/.test(node.value || '')) {
        diagnostics.push({ offset: map[node.position?.start?.offset] ?? 0, reason: 'Malformed authored opening tag' });
      }
      if (node.type === 'expression') {
        // Compiler end offsets for expressions are recovered/synthetic. Keep
        // direct AST text and opaque authored-node tokens instead of slicing
        // an expression through its parent or hiding its non-markup branches.
        const parts = (node.children || []).map(child => child.type === 'text'
          ? child.value.replaceAll('\0', '\ufffd') : '\0');
        const start = map[node.position?.start?.offset] ?? 0;
        outputs.push({ start: source.indexOf('{', start), expression: parts.join('') });
      }
      if (node.type === 'expression') expressions = [...expressions, (node.children || []).filter(c => c.type === 'text').map(c => c.value).join('')];
      if (['element', 'component', 'custom-element'].includes(node.type)) {
        let start = map[node.position?.start?.offset];
        // Astro reports some starts inside the tag name (a component at its name, a <meta> in <head> two
        // characters in), and omits the html wrapper's position. Step back to the tag's own "<".
        if (typeof start === 'number' && source[start] !== '<') {
          const open = source.lastIndexOf('<' + node.name, start);
          if (open !== -1 && start - open <= node.name.length) start = open;
        }
        if (typeof start !== 'number' && node.name === 'html') {
          const frontmatter = (result.ast.children || []).find(child => child.type === 'frontmatter');
          const templateStart = map[frontmatter?.position?.end?.offset] ?? 0;
          const relative = source.slice(templateStart).search(/<html(?:\s|>)/);
          start = relative < 0 ? -1 : templateStart + relative;
        }
        if (typeof start !== 'number' || start < 0) {
          if (node.name !== 'html') diagnostics.push({ offset: 0, reason: 'Missing authored node position' });
          for (const child of node.children || []) walk(child, expressions);
          return;
        }
        try {
          const parsed = openingTagAttributes(source.slice(start));
          const scenery = parsed.attributes.some(a => ['data-sq-editor', 'data-sq-scenery', 'data-sq-variant-board'].includes(a.name));
          if (scenery) return;
          const elementEnd = map[node.position?.end?.offset];
          const closeStart = typeof elementEnd === 'number' ? source.lastIndexOf('</' + node.name, elementEnd) : -1;
          tags.push({ start, end: start + parsed.endOffset, name: node.name,
            contentEnd: closeStart >= start + parsed.endOffset ? closeStart : null,
            expressions, component: node.type === 'component' });
        } catch (error) { diagnostics.push({ offset: start, reason: error.message }); }
        if (['script', 'style'].includes(node.name.toLowerCase())) return;
      }
      if (node.type === 'frontmatter' || node.type === 'comment') return;
      for (const child of node.children || []) walk(child, expressions);
    }
    walk(result.ast);
  } catch (error) { diagnostics.push({ offset: 0, reason: error.message || String(error) }); }
  return { tags, diagnostics, outputs };
}
