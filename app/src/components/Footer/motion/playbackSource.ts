/**
 * Reads a site's Tailwind playback definitions (`animation: { … }` / `const animation = { … }` in the config and its
 * part files) as text, without evaluating site JavaScript, so the Motion tab can group and edit shared playback
 * (design: docs/plans/2026-12-17-motion-shared-triggers). A value it cannot model (a variable, a call, a spread, an
 * unresolved clock or token, or a multi-animation list) keeps its exact source text and comes back with `problem`.
 */
import { readObject, type LitEntry, type LitObject } from './objectLiteral';

export type Mode = 'scroll' | 'once' | 'loop';
export type Definition = {
  file: string;
  text: string;
  name: string;
  ms: number | null;
  delay: number;
  iterations: number;
  easing: string;
  direction: string;
  fill: string;
  problem: string | null;
};

/** A CSS time (`1.25s`, `250ms`) in milliseconds; anything else (calc, var, a unitless number) is null. */
export const millis = (t: string) => /^-?(?:\d+\.?\d*|\.\d+)m?s$/.test(t)
  ? Math.round(parseFloat(t) * (t.endsWith('ms') ? 1 : 1000) * 1000) / 1000 : null;

/** Splits a Tailwind class token into its variant prefix (including the final colon) and its utility. Colons inside
 *  brackets, functions, quotes and escapes stay in the prefix. */
export function splitToken(token: string): [string, string] {
  let depth = 0, cut = 0, quote = '';
  for (let i = 0; i < token.length; i++) {
    const c = token[i];
    if (c === '\\') { i++; continue; }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === ':' && depth === 0) cut = i + 1;
  }
  return [token.slice(0, cut), token.slice(cut)];
}

/** Splits `s` at top-level separators, ignoring delimiters inside brackets, functions, quotes and escapes. */
function splitTop(s: string, isSep: (c: string) => boolean): string[] {
  const out: string[] = [];
  let depth = 0, quote = '', start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (depth === 0 && isSep(c)) {
      const part = s.slice(start, i).trim();
      if (part) out.push(part);
      start = i + 1;
    }
  }
  const last = s.slice(start).trim();
  if (last) out.push(last);
  return out;
}

const EASINGS = new Set(['ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end']);
const DIRECTIONS = new Set(['normal', 'reverse', 'alternate', 'alternate-reverse']);
const FILLS = new Set(['none', 'forwards', 'backwards', 'both']);
const ITERATIONS = /^(?:\d+\.?\d*|\.\d+)$/;
const NAME = /^-?[A-Za-z_][\w-]*$/;
const FUNCTION = /^-?[a-z_][\w-]*\([\s\S]*\)$/i;
const TIMING_FN = /^(?:cubic-bezier|steps|linear)\([\s\S]*\)$/;
const UNRESOLVED_FN = /^(?:calc|var|min|max|clamp|env)\([\s\S]*\)$/i;

type Parsed = Omit<Definition, 'file' | 'text'>;

/** The index past spaces and comments at `i` (no code is evaluated). */
function skipBlank(src: string, i: number): number {
  while (i < src.length) {
    if (/\s/.test(src[i])) { i++; continue; }
    if (src.startsWith('//', i)) { const n = src.indexOf('\n', i); i = n < 0 ? src.length : n + 1; continue; }
    if (src.startsWith('/*', i)) { const n = src.indexOf('*/', i + 2); i = n < 0 ? src.length : n + 2; continue; }
    break;
  }
  return i;
}

/** The index past the quoted string at `i` (a backslash escapes the next character). */
function stringEnd(src: string, i: number): number {
  const quote = src[i];
  let j = i + 1;
  while (j < src.length && src[j] !== quote) j += src[j] === '\\' ? 2 : 1;
  return Math.min(j + 1, src.length);
}

/** The `{` indices of literal `animation: {` / `animation = {` maps at code level; comments and strings are skipped. */
function animationMaps(src: string): number[] {
  const opens: number[] = [];
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (c === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) { i = skipBlank(src, i); continue; }
    if (c === '"' || c === "'" || c === '`') {
      const end = stringEnd(src, i);
      if (c !== '`' && src.slice(i + 1, end - 1).replace(/\\(.)/g, '$1') === 'animation') {
        const j = skipBlank(src, end);
        if (src[j] === ':') {
          const open = skipBlank(src, j + 1);
          if (src[open] === '{') opens.push(open);
        }
      }
      i = end;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /[\w$]/.test(src[j])) j++;
      if (src.slice(i, j) === 'animation') {
        const sep = skipBlank(src, j);
        if (src[sep] === ':' || (src[sep] === '=' && src[sep + 1] !== '=')) {
          const open = skipBlank(src, sep + 1);
          if (src[open] === '{') { opens.push(open); i = open + 1; continue; }
        }
      }
      i = j;
      continue;
    }
    i++;
  }
  return opens;
}

function base(name = ''): Parsed {
  return {
    name, ms: null, delay: 0, iterations: 1, easing: 'ease',
    direction: 'normal', fill: 'none', problem: null,
  };
}

/** Parses one literal animation shorthand; never throws, records the first reason it is unsafe in `problem`. */
function parseShorthand(value: string): Parsed {
  const d = base();
  const fail = (msg: string) => { if (!d.problem) d.problem = msg; };
  const parts = splitTop(value, c => c === ',');
  if (parts.length === 0) { fail('missing animation name'); return d; }
  if (parts.length > 1) { fail(`multiple animations are not supported (list: ${value})`); return d; }

  let times = 0, iterations = 0, easing = 0, direction = 0, fill = 0;
  for (const token of splitTop(parts[0], c => /\s/.test(c))) {
    const ms = millis(token);
    if (ms !== null) {
      times++;
      if (times === 1) d.ms = ms;
      else if (times === 2) d.delay = ms;
      else fail(`more than two times in animation shorthand: ${token}`);
      continue;
    }
    if (UNRESOLVED_FN.test(token) || token.includes('var(')) {
      fail(`${d.name ? 'unresolved timing' : 'unresolved animation name'} ${token}`);
      continue;
    }
    if (token === 'infinite') {
      if (++iterations > 1) fail(`duplicate iteration count: ${token}`);
      else d.iterations = Infinity;
      continue;
    }
    if (ITERATIONS.test(token)) {
      const n = parseFloat(token);
      if (++iterations > 1) fail(`duplicate iteration count: ${token}`);
      else if (n <= 0) fail(`unsafe iteration count: ${token}`);
      else d.iterations = n;
      continue;
    }
    if (EASINGS.has(token) || TIMING_FN.test(token)) {
      if (++easing > 1) fail(`duplicate easing: ${token}`);
      else d.easing = token;
      continue;
    }
    if (DIRECTIONS.has(token)) {
      if (++direction > 1) fail(`duplicate direction: ${token}`);
      else d.direction = token;
      continue;
    }
    if (FILLS.has(token)) {
      if (++fill > 1) fail(`duplicate fill: ${token}`);
      else d.fill = token;
      continue;
    }
    if (FUNCTION.test(token) && !d.name) { fail(`unresolved animation name ${token}`); continue; }
    if (NAME.test(token) && !d.name) { d.name = token; continue; }
    fail(`unknown animation token: ${token}`);
  }
  if (!d.name) fail('missing animation name');
  return d;
}

/** Reads one animation map entry into a definition; non-string values stay unsafe with their source text. */
function readEntry(file: string, src: string, entry: LitEntry): Definition {
  const text = src.slice(entry.start, entry.end);
  if (entry.value.kind === 'string') {
    return { file, text, ...parseShorthand(entry.value.value) };
  }
  const what = entry.value.kind === 'code' ? 'code value' : entry.value.kind;
  return {
    file, text, ...base(),
    problem: `${entry.key} in ${file} is built by code (${what}), not a literal string`,
  };
}

/** Marks every definition merged so far that has no problem yet: a later unreadable map or spread may shadow it. */
function poison(found: Map<string, Definition>, problem: (key: string) => string): void {
  for (const [key, def] of found) {
    if (!def.problem) found.set(key, { ...def, problem: problem(key) });
  }
}

/** All playback definitions by utility suffix across files in merge order; a later file (or later map in a file) wins.
 *  A missing file is null. A spread/shorthand or a map `readObject` cannot parse marks every definition merged before it
 *  unsafe, since it may shadow any of them. */
export function definitions(files: [string, string | null][]): Map<string, Definition> {
  const found = new Map<string, Definition>();
  for (const [file, src] of files) {
    if (src == null) continue;
    for (const open of animationMaps(src)) {
      let obj: LitObject;
      try { obj = readObject(src, open); } catch {
        poison(found, key => `malformed animation map in ${file} may shadow ${key}`);
        continue;
      }
      for (const e of obj.entries) {
        if (!e.key) {
          // A spread or shorthand could override any name already merged, so nothing before it is provable.
          poison(found, key => `ambiguous spread in ${file} may override ${key}`);
          continue;
        }
        found.set(e.key, readEntry(file, src, e));
      }
    }
  }
  return found;
}
