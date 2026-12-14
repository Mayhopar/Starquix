/**
 * Writes a found motion back to its Tailwind part (design: docs/plans/2026-12-14-motion-v3-design.md, section 3).
 * Each stop the motion still writes the same way (same offsets, same CSS) keeps its exact text; the others are written
 * in the keyframe's own style, one line each. With nothing changed the file comes back byte-identical.
 */
import { camel, readPartKeyframes, type SourceKeyframe } from './keyframeSources';
import { desiredStops, pct, sameCss, type Css, type Motion, type Stop } from './motionKeyframes';

export const CHANGED = 'This animation changed outside Starquix and was read again. Make the edit again.';

function renderStop(k: SourceKeyframe, offset: number, css: Css): string {
  const q = k.stopQuote;
  const quoteOf = (v: string) => (!v.includes(q) ? q : q === '"' ? "'" : '"');
  const key = (p: string) => (k.quote ? `${k.quote}${p}${k.quote}` : /^[A-Za-z_$][\w$]*$/.test(camel(p)) ? camel(p) : `${q}${p}${q}`);
  const decls = Object.entries(css).map(([p, v]) => `${key(p)}: ${quoteOf(v)}${v}${quoteOf(v)}`);
  return `${q}${pct(offset)}${q}: { ${decls.join(', ')} }`;
}

/** `src` with keyframe `k` set to `stops`. shortcut: comments between the stops of a changed keyframe are dropped;
 *  keep them when a site has them. */
export function rewriteKeyframe(src: string, k: SourceKeyframe, stops: Stop[]): string {
  const used = new Set<number>();
  let kept = 0;
  const parts: { offset: number; text: string }[] = [];
  for (const s of k.stops) {
    const hits: number[] = [];
    for (const o of s.offsets) {
      const j = stops.findIndex((d, dj) => !used.has(dj) && !hits.includes(dj) && pct(d.offset) === pct(o) && sameCss(d.css, s.css));
      if (j < 0) break;
      hits.push(j);
    }
    if (hits.length < s.offsets.length) continue;
    hits.forEach(j => used.add(j));
    kept++;
    parts.push({ offset: Math.min(...s.offsets), text: src.slice(s.start, s.end) });
  }
  if (kept === k.stops.length && used.size === stops.length) return src;
  stops.forEach((d, j) => { if (!used.has(j)) parts.push({ offset: d.offset, text: renderStop(k, d.offset, d.css) }); });
  parts.sort((a, b) => a.offset - b.offset);
  const first = k.stops[0];
  const last = k.stops[k.stops.length - 1];
  const head = first ? src.slice(k.start + 1, first.start) : ' ';
  const tail = last ? src.slice(last.end, k.end - 1) : ' ';
  const sep = k.stops.length > 1 ? src.slice(k.stops[0].end, k.stops[1].start) : head.includes('\n') ? `,${head}` : ', ';
  return src.slice(0, k.start + 1) + head + parts.map(p => p.text).join(sep) + tail + src.slice(k.end - 1);
}

/** The part file's new text for a found motion. Throws CHANGED when its keyframe no longer reads as it did. */
export function writeFound(before: string, m: Motion): string {
  const { source } = m.found!;
  const fresh = readPartKeyframes(source.file, before).get(source.name);
  if (!fresh || fresh.text !== source.text) throw new Error(CHANGED);
  return rewriteKeyframe(before, fresh, desiredStops(m));
}
