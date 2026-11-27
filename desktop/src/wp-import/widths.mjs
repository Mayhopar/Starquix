// Where a page is sampled (growth ledger, I and O): at a phone's width, and at every width where its layout can change —
// the starts its media queries name (extract.mjs layoutStarts). The copy changes exactly there: each start is a
// breakpoint of the project (app/src/services/wpImport/screens.ts). A site changes wherever its stylesheets say, not
// where an editor's breakpoints are: WordPress at 782, Elementor at 1025 — and between two of the editor's five a site
// may change twice.
const PHONE = 375;
export const END = 1920; // where the last stretch is taken to end
const MOST = 12; // samples a page (about a second each). shortcut: a page with more starts keeps the widest stretches

/** Where the stretch from `width` to `next` is sampled: a pixel in. At the start itself a script and the stylesheets may
 *  still disagree — Astra's CSS turns to the desktop header from 922 px, its script (the same breakpoint, read as `>`)
 *  from 923: sampled at 922, the copy had the phone header up to 1024. The phone's width is no start; a stretch of one
 *  pixel (a start a script was measured at, just before a stylesheet's) is looked at where it is. */
export const sampledAt = (width, next) => (width === PHONE ? width : Math.min(width + 1, next - 1));

/** `starts`: the widths at which the page's media queries start another layout (`max-width: 1280px` → 1281) — each a
 *  sample, also one a pixel before the next (`min-width: 768px` beside `max-width: 768px`: at 768 both hold, and that
 *  is an iPad's width). `own`: the widths a script was measured to lay the page out anew at (growth ledger, R19) —
 *  never the ones given up for the limit. */
export function sampleWidths(starts = [], own = []) {
  const screens = list => [...new Set(list.filter(w => Number.isFinite(w) && w > PHONE && w < END).map(Math.round))].sort((a, b) => a - b);
  const cuts = screens(starts), measured = screens(own);
  const widest = cuts.map((c, k) => [c, (cuts[k + 1] ?? END) - c]).sort((a, b) => b[1] - a[1]).slice(0, Math.max(0, MOST - 1 - measured.length)).map(([c]) => c);
  return [PHONE, ...screens([...widest, ...measured])].map(width => ({ width }));
}
