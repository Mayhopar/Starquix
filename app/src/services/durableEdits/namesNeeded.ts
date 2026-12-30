/**
 * The names a piece of Astro markup needs from the file around it: components,
 * and variables such as those of a loop it stood in. Restore puts markup back
 * only where all of them exist. A name wrongly found loses the main for good,
 * one overlooked breaks the page, so types, casts, patterns, keys and method
 * names are told apart from variables here, over tokens.
 */
import { scanTemplate, skipJs, skipString } from '@/store/seo/astroScan';
import { boundNames } from './templateScope';

const words = (text: string) => new Set(text.split(' '));
/** Values: an operator may follow them. */
const VALUES = words('this null true false super undefined');
const KEYWORDS = words('async await break case catch class const continue debugger default delete do else extends finally for function if import in instanceof let new return switch throw try typeof var void while yield');
/** What a page has without importing it: JavaScript's own, the server's and Astro's. Never the browser's `Image` or `open`. */
const BUILT_IN = words('Astro Fragment arguments globalThis undefined NaN Infinity Array ArrayBuffer BigInt Boolean DataView Date Error EvalError Float32Array Float64Array '
  + 'Function Int8Array Int16Array Int32Array Intl Iterator JSON Map Math Number Object Promise Proxy RangeError ReferenceError Reflect RegExp Set String Symbol SyntaxError '
  + 'TypeError URIError Uint8Array Uint8ClampedArray Uint16Array Uint32Array WeakMap WeakRef WeakSet decodeURI decodeURIComponent encodeURI encodeURIComponent isFinite isNaN '
  + 'parseFloat parseInt AbortController Blob Buffer FormData Headers Request Response TextDecoder TextEncoder URL URLSearchParams atob btoa clearInterval clearTimeout console '
  + 'crypto fetch performance process queueMicrotask setInterval setTimeout structuredClone');
const TYPE_PREFIX = words('| & - keyof typeof readonly unique infer new abstract');

/**
 * The markup as the tag scan reads it right. In an expression it takes comments
 * and the text of a `<>…</>` for code, and `/<br>/` and `Array<Item>` for tags.
 */
function plain(text: string): string {
  text = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<(\/?)>/g, '<$1Fragment>').replace(/((?:[(,=:?!&|[{;]|=>|\breturn)\s*)\/(?![*/>])(?:[^\\/[\n"'`]|\\.|\[(?:[^\]\\\n"'`]|\\.)*\])+\/[a-z]*/g, '$1""');
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(/(?<=[\w$])<\s*([\w$]*)(?:(?!&&|\|\|)[\w$\s.,|&[\]"'{}:;?])*>(?=\s*(?:[()[\],;}=|&]|$))/g,
      (all, name: string, at: number) => text.includes(`</${name}`, at) ? all : '');
  }
  return text;
}

const isName = (token: string | undefined) => !!token && /^[\p{ID_Start}$_]/u.test(token);

/** Names, `"` for a text, `0` for a number, and punctuation. What a template text holds follows it in brackets. */
function tokensOf(code: string): string[] {
  const out: string[] = [];
  const next = /\s+|\/\/.*|\/\*[\s\S]*?\*\/|([\p{ID_Start}$_][\p{ID_Continue}$]*)|(\d[\w.]*)|(\.\.\.|=>|\?\.(?!\d)|&&|\|\||\?\?|[\s\S])/uy;
  for (let i = 0; i < code.length;) {
    if (/["'`]/.test(code[i])) {
      const end = skipString(code, i);
      out.push('"');
      for (let j = i + 1; code[i] === '`' && j < end; j++) {
        if (code[j] === '\\') j++;
        else if (code.startsWith('${', j)) {
          const close = skipJs(code, j + 1);
          out.push('+', '(', ...tokensOf(code.slice(j + 2, close - 1)), ')');
          j = close - 1;
        }
      }
      i = end;
      continue;
    }
    next.lastIndex = i;
    const [, name, number, mark] = next.exec(code)!;
    if (name) out.push(name);
    else if (number) out.push('0');
    else if (mark) out.push(mark === '?.' ? '.' : mark);
    i = next.lastIndex;
  }
  return out;
}

/** The variables the tokens read, and those they declare. */
function variablesIn(t: string[], read: Set<string>, declared: Set<string>): void {
  /** Tokens that are no variable: types and the names of methods. */
  const other = new Set<number>();
  const skip = (from: number, to: number) => { for (let k = from; k < to; k++) other.add(k); };
  const closeOf = (open: number) => {
    let depth = 0;
    for (let k = open; k < t.length; k++) {
      if (/^[([{]$/.test(t[k])) depth++;
      else if (/^[)\]}]$/.test(t[k]) && --depth === 0) return k;
    }
    return t.length;
  };
  /** Does a value end here? Then a name cannot follow it, only an operator. */
  const endsValue = (k: number): boolean => t[k] === '!' ? endsValue(k - 1)
    : /^["0)\]}]$/.test(t[k] ?? '') || VALUES.has(t[k]) || (isName(t[k]) && (!KEYWORDS.has(t[k]) || t[k - 1] === '.' || other.has(k)));
  /** The index after the type that starts at `k`. */
  const typeEnd = (k: number): number => {
    for (;;) {
      while (TYPE_PREFIX.has(t[k])) k++;
      if (/^[([{]$/.test(t[k] ?? '')) {
        k = closeOf(k) + 1;
        if (t[k] === '=>') { k++; continue; }
      } else if (isName(t[k]) || t[k] === '"' || t[k] === '0') {
        k++;
        while (t[k] === '.') k += 2;
      } else return k;
      while (t[k] === '[') k = closeOf(k) + 1;
      if (t[k] !== '|' && t[k] !== '&' && t[k] !== 'is') return k;
      k++;
    }
  };
  const isKey = (k: number) => t[k + 1] === ':' && /^[{,]$/.test(t[k - 1] ?? '');
  /** The names a pattern binds, without its types: `{ a, b: c }: Props`. */
  const bind = (from: number, to: number) => {
    let depth = 0;
    for (let k = from; k < to; k++) {
      if (/^[([{]$/.test(t[k])) depth++;
      else if (/^[)\]}]$/.test(t[k])) depth--;
      else if (t[k] === ':' && depth === 0) { const end = typeEnd(k + 1); skip(k, end); k = end - 1; }
      else if (isName(t[k]) && t[k - 1] !== '.' && !(depth && isKey(k))) declared.add(t[k]);
    }
  };

  for (let k = 0; k < t.length; k++) {
    if (other.has(k)) continue;
    if ((t[k] === 'as' || t[k] === 'satisfies') && endsValue(k - 1)) skip(k, typeEnd(k + 1));
    else if (/^(?:const|let|var)$/.test(t[k])) {
      const end = /^[[{]$/.test(t[k + 1] ?? '') ? closeOf(k + 1) + 1 : k + 2;
      bind(k + 1, end);
      if (t[end] === ':') skip(end, typeEnd(end + 1));
    } else if (isName(t[k]) && t[k + 1] === '=>') declared.add(t[k]);
    else if (t[k] === '(') {
      const close = closeOf(k), name = t[k - 1];
      const after = t[close + 1] === ':' ? typeEnd(close + 2) : close + 1;
      const before = t[k - 2] === '*' ? t[k - 3] : t[k - 2];
      const isFunction = name === 'function' || before === 'function';
      const isMethod = isName(name) && !KEYWORDS.has(name) && /^(?:[{},;]|async|get|set)$/.test(before ?? '') && t[after] === '{';
      if (isMethod) other.add(k - 1);
      else if (isFunction && name !== 'function') declared.add(name);
      if (isFunction || isMethod || name === 'catch' || t[after] === '=>') {
        bind(k + 1, close);
        skip(close + 1, after);
      }
    }
  }
  t.forEach((name, k) => {
    // The page's own names are read as plain letters too, so another alphabet cannot be judged.
    if (!/^[\w$]+$/.test(name) || !isName(name) || other.has(k) || KEYWORDS.has(name) || VALUES.has(name) || t[k - 1] === '.' || isKey(k)) return;
    if (name === 'of' && endsValue(k - 1)) return;
    // `typeof window === 'undefined' ? … : window.x` asks first.
    if ((name === 'window' || name === 'document') && t[k - 1] === 'typeof') { declared.add(name); return; }
    if ((name === 'get' || name === 'set') && isName(t[k + 1])) return;
    read.add(name);
  });
}

export function namesNeeded(markup: string): string[] {
  const components = new Set<string>(), read = new Set<string>(), declared = new Set<string>();
  const collect = (text: string) => {
    const { tags, code } = scanTemplate(text);
    for (const tag of tags) {
      const [root] = tag.name.split('.');
      if (/^[A-Z]/.test(root) || root !== tag.name) components.add(root);
      for (const a of tag.attrs) if (a.kind !== 'quoted' && a.kind !== 'empty') collect(a.kind === 'template' ? `{\`${a.value}\`}` : `{${a.value}}`);
    }
    const pieces = code.map(c => text.slice(c.start, c.end));
    // Between two pieces stands markup: a value.
    variablesIn(pieces.flatMap((piece, i) => i ? ['"', ...tokensOf(piece)] : tokensOf(piece)), read, declared);
    for (const name of boundNames(`---\n${pieces.join('\n')}\n---\n`)) declared.add(name);
  };
  collect(plain(markup));
  // `<Astro.self>` is a file itself.
  for (const own of ['Astro', 'Fragment']) components.delete(own);
  return [...components, ...[...read].filter(name => !BUILT_IN.has(name))].filter(name => !declared.has(name));
}
