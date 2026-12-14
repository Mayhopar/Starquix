/**
 * Keyframes declared in a site's Tailwind config and the part files it imports (the landing keeps 130 in tailwind/*.mjs,
 * design: docs/plans/2026-12-14-motion-v3-design.md). Read as text with objectLiteral.ts: each stop keeps its position
 * and CSS, so keyframeWrite.ts can rewrite one stop and keep the rest.
 */
import { readObject, type LitObject } from './objectLiteral';

/** One stop as written: its selectors' offsets (0 to 1) and declarations by CSS name (kebab-case). */
export interface SourceStop { offsets: number[]; css: Record<string, string>; start: number; end: number }
export interface SourceKeyframe {
  file: string;
  name: string;
  /** The keyframe object's `{` and just past its `}`; `text` is that slice, to spot an edit made outside Starquix. */
  start: number;
  end: number;
  text: string;
  stops: SourceStop[];
  /** Why the tab cannot edit it, or null. */
  problem: string | null;
  /** Declaration keys: quoted kebab-case with this quote, or bare camelCase (''). */
  quote: string;
  /** The quote around stop selectors. */
  stopQuote: string;
}

export const CONFIG_FILES = ['tailwind.config.mjs', 'tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.ts'];
const KEYFRAMES_RE = /\bkeyframes\s*[:=]\s*\{/g;

export const kebab = (k: string) => (k.startsWith('--') ? k : k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`));
export const camel = (k: string) => (k.startsWith('--') ? k : k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()));
const offsetOf = (s: string) => (s === 'from' ? 0 : s === 'to' ? 1 : /^-?[\d.]+%$/.test(s) ? parseFloat(s) / 100 : NaN);

/**
 * The files that can declare keyframes, in Tailwind's merge order (a later file wins, like Object.assign in the
 * landing's config): the config, then each `./…` import in the order of its `parts = [ … ]` list, else import order.
 */
export function partFiles(configFile: string, config: string): string[] {
  const dir = configFile.includes('/') ? configFile.slice(0, configFile.lastIndexOf('/') + 1) : '';
  const imports = new Map([...config.matchAll(/import\s+(\w+)\s+from\s+['"]\.\/([^'"]+\.[cm]?[jt]s)['"]/g)]
    .map(m => [m[1], dir + m[2]] as const));
  const order = /\bparts\s*=\s*\[([^\]]*)\]/.exec(config)?.[1].split(',').map(s => s.trim()).filter(Boolean) ?? [...imports.keys()];
  return [configFile, ...order.map(n => imports.get(n)).filter((f): f is string => !!f)];
}

/** Every keyframe declared as `keyframes: { … }` or `const keyframes = { … }` in a file. */
export function readPartKeyframes(file: string, src: string): Map<string, SourceKeyframe> {
  const found = new Map<string, SourceKeyframe>();
  for (const m of src.matchAll(KEYFRAMES_RE)) {
    let obj: LitObject;
    try { obj = readObject(src, m.index! + m[0].length - 1); } catch { continue; }
    for (const e of obj.entries) {
      if (e.key && e.value.kind === 'object') found.set(e.key, readKeyframe(file, e.key, src, e.value));
    }
  }
  return found;
}

function readKeyframe(file: string, name: string, src: string, obj: LitObject): SourceKeyframe {
  const built = `${name} in ${file} is built by code`;
  let problem: string | null = null;
  let quote = '';
  let stopQuote = "'";
  const stops: SourceStop[] = [];
  for (const s of obj.entries) {
    const offsets = s.key.split(',').map(x => offsetOf(x.trim()));
    if (!s.key || s.value.kind !== 'object' || offsets.some(o => !Number.isFinite(o))) { problem = built; continue; }
    if (s.quoted) stopQuote = s.quoted;
    const css: Record<string, string> = {};
    for (const d of s.value.entries) {
      if (!d.key || (d.value.kind !== 'string' && d.value.kind !== 'number')) { problem = built; continue; }
      if (d.quoted) quote = d.quoted;
      css[kebab(d.key)] = d.value.value.trim();
    }
    stops.push({ offsets, css, start: s.start, end: s.end });
  }
  return { file, name, start: obj.start, end: obj.end, text: src.slice(obj.start, obj.end), stops, problem, quote, stopQuote };
}

/** All keyframes by name across files given in merge order; a later file wins. A missing file is null. */
export function mergeSources(files: [string, string | null][]): Map<string, SourceKeyframe> {
  const all = new Map<string, SourceKeyframe>();
  for (const [file, src] of files) if (src) for (const [name, k] of readPartKeyframes(file, src)) all.set(name, k);
  return all;
}
