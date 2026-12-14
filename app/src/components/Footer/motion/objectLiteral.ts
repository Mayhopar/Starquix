/**
 * Reads a JavaScript object literal's text without running it, with each part's position, so the Motion tab can rewrite
 * one keyframe stop in a Tailwind part file (tailwind/*.mjs) and keep every other byte (design:
 * docs/plans/2026-12-14-motion-v3-design.md). A value it does not model (a variable, a call, a template string, a
 * spread, a shorthand) comes back as `code`.
 */
export type Lit =
  | { kind: 'object'; start: number; end: number; entries: LitEntry[] }
  | { kind: 'string'; start: number; end: number; value: string; quote: string }
  | { kind: 'number'; start: number; end: number; value: string }
  | { kind: 'code'; start: number; end: number };
export type LitObject = Extract<Lit, { kind: 'object' }>;
/** `start`: the key's first character; `end`: just past the value. `quoted`: the key's quote, '' for a bare key; a key-less
 *  entry (spread, shorthand) has key ''. */
export interface LitEntry { key: string; quoted: string; start: number; end: number; value: Lit }

const SPACE = /(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y;
const IDENT = /[\w$]+/y;
const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;

/** The index past any spaces and comments at `i`. */
export function skip(src: string, i: number): number {
  SPACE.lastIndex = i;
  SPACE.exec(src);
  return SPACE.lastIndex;
}

function readString(src: string, i: number): { end: number; value: string } {
  const quote = src[i];
  let j = i + 1;
  while (j < src.length && src[j] !== quote) j += src[j] === '\\' ? 2 : 1;
  if (j >= src.length) throw new Error(`Unclosed string at ${i}`);
  return { end: j + 1, value: src.slice(i + 1, j).replace(/\\(.)/g, '$1') };
}

/** The index of the `,` or `}` that ends the value at `i`, outside brackets, strings and comments. */
function codeEnd(src: string, i: number): number {
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    if (c === '"' || c === "'" || c === '`') { j = readString(src, j).end - 1; continue; }
    if (c === '/' && (src[j + 1] === '/' || src[j + 1] === '*')) { j = skip(src, j) - 1; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (depth > 0 && (c === ')' || c === ']' || c === '}')) depth--;
    else if (depth === 0 && (c === ',' || c === '}')) return j;
  }
  throw new Error(`Unclosed value at ${i}`);
}

const trimEnd = (src: string, start: number, end: number) => {
  while (end > start && /\s/.test(src[end - 1])) end--;
  return end;
};

function readValue(src: string, i: number): Lit {
  if (src[i] === '{') return readObject(src, i);
  const end = trimEnd(src, i, codeEnd(src, i));
  if (src[i] === '"' || src[i] === "'") {
    const s = readString(src, i);
    if (s.end === end) return { kind: 'string', start: i, end, value: s.value, quote: src[i] };
  }
  NUMBER.lastIndex = i;
  if (NUMBER.exec(src) && NUMBER.lastIndex === end) return { kind: 'number', start: i, end, value: src.slice(i, end) };
  return { kind: 'code', start: i, end };
}

/** The object literal whose `{` is at `open`. Throws on text it cannot read. */
export function readObject(src: string, open: number): LitObject {
  if (src[open] !== '{') throw new Error(`No object at ${open}`);
  const entries: LitEntry[] = [];
  let i = skip(src, open + 1);
  while (src[i] !== '}') {
    if (i >= src.length) throw new Error(`Unclosed object at ${open}`);
    const start = i;
    let key = '';
    let quoted = '';
    if (src[i] === '"' || src[i] === "'") {
      const s = readString(src, i);
      key = s.value; quoted = src[i]; i = s.end;
    } else {
      IDENT.lastIndex = i;
      const m = IDENT.exec(src);
      if (m) { key = m[0]; i = IDENT.lastIndex; }
    }
    i = skip(src, i);
    let value: Lit;
    if (key && src[i] === ':') value = readValue(src, skip(src, i + 1));
    else { key = ''; quoted = ''; value = { kind: 'code', start, end: trimEnd(src, start, codeEnd(src, start)) }; }
    entries.push({ key, quoted, start, end: value.end, value });
    i = skip(src, value.end);
    if (src[i] === ',') i = skip(src, i + 1);
    else if (src[i] !== '}') throw new Error(`Expected , or } at ${i}`);
  }
  return { kind: 'object', start: open, end: i + 1, entries };
}
