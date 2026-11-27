// Lengths that follow the viewport (growth ledger, B and P): 5vw, 80vh, calc(1rem + 2vw), clamp(10px, 5vw, 40px),
// calc(50% - 50vw). A sample holds what they came to at its width, in px. Looked at again a little wider, at the end of
// the sample's stretch and a little shorter (capture.mjs), a px that moved in line with the width or the height is
// written back as that line — and one that bends on the way (a clamp reaching its limit, a max() leaving its floor) as
// the two lines it runs along. Measured, never read from the stylesheet: the same stance as the rest of the capture.
const round = x => Math.round(x * 1000) / 1000;
/** The line that is `at0` px at 0 and rises `per` px every 100, as CSS. */
const line = (at0, per, unit) => (Math.abs(per) < 0.005 ? `${round(at0)}px` : Math.abs(at0) < 0.05 ? `${round(per)}${unit}` : `calc(${round(at0)}px + ${round(per)}${unit})`);
const STEEP = 2; // px per px: steeper than any length follows a window (200vw)

/** The looks around one sample, each a Map of key → { v: px then, v0: px in the sample } holding only what moved:
 *  `wider` (+8 px), `widest` (+16), `shorter` (100 px less tall), and — where the sample's stretch is long enough to
 *  bend in — `far` (its last px, `end`) and `near` (8 px before). → key → the CSS it is written back as. */
export function fitLengths({ width, end, wider, widest, shorter, far = new Map(), near = new Map() }) {
  const out = new Map();
  for (const key of new Set([...wider.keys(), ...far.keys()])) {
    if (shorter.has(key)) continue; // follows the height too: not a line of the width
    const { v0 } = wider.get(key) ?? far.get(key);
    let rise = 0; // px per px of width, where this layout starts
    if (wider.has(key)) {
      const twice = widest.get(key)?.v;
      rise = (wider.get(key).v - v0) / 8;
      if (twice === undefined || Math.abs((twice - v0) - 16 * rise) > 0.02 || Math.abs(rise) > STEEP) {
        // Not one slope over its first 16 px. A bend right there (a clamp a hair from its limit): the line it ends on is
        // the line of all but its first px — taken when it passes within a px of the sample. Else a step: left as sampled.
        if (end !== undefined && far.has(key)) {
          const last = (far.get(key).v - (near.get(key)?.v ?? v0)) / 8;
          const there = far.get(key).v - last * (end - width);
          if (Math.abs(last) <= STEEP && Math.abs(there - v0) <= 1) out.set(key, line(far.get(key).v - last * end, last * 100, 'vw'));
        }
        continue;
      }
    }
    const start = line(v0 - rise * width, rise * 100, 'vw');
    const atEnd = far.get(key)?.v ?? v0;
    if (end === undefined) { if (rise) out.set(key, start); continue; }
    if (Math.abs(v0 + rise * (end - width) - atEnd) <= 0.5) { // one line all the way: told from both its ends — px arrive rounded, and 8 px is a short ruler
      const whole = (atEnd - v0) / (end - width);
      if (rise) out.set(key, line(v0 - whole * width, whole * 100, 'vw'));
      continue;
    }
    // It bends: the line it ends on, through its last px and the one 8 px before.
    const last = (atEnd - (near.get(key)?.v ?? v0)) / 8;
    if (Math.abs(last) > STEEP || (!rise && !last)) continue; // two flat levels: a step (a rule no sample covers), not two lines
    const startAtEnd = v0 + rise * (end - width), endAtStart = atEnd - last * (end - width);
    const upper = endAtStart <= v0 + 0.5 && startAtEnd <= atEnd + 0.5; // each line runs under the other's end: the length is the higher one
    const lower = endAtStart >= v0 - 0.5 && startAtEnd >= atEnd - 0.5;
    if (upper || lower) out.set(key, `${upper ? 'max' : 'min'}(${start}, ${line(atEnd - last * end, last * 100, 'vw')})`);
  }
  for (const [key, { v, v0 }] of shorter) {
    if (wider.has(key) || far.has(key)) continue;
    const per = v0 - v; // per 100 px of height
    if (Math.abs(per) <= 200) out.set(key, line(v0 - per * 9, per, 'vh'));
  }
  return out;
}

/** `value` with its px parts replaced: `parts` maps a part's place among them (0, 1, …) to what it follows. */
export function rewrite(value, parts) {
  let k = 0;
  return value.replace(/-?[\d.]+px/g, px => parts.get(k++) ?? px);
}
