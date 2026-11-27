// Where a page is sampled (growth ledger, I and O): at a phone's width, and at every width where its layout can change —
// the starts its media queries name (extract.mjs layoutStarts). The copy changes exactly there: each sampled width is a
// breakpoint of the project (app/src/services/wpImport/screens.ts). A site changes wherever its stylesheets say, not
// where an editor's breakpoints are: WordPress at 782, Elementor at 1025 — and between two of the editor's five a site
// may change twice.
const PHONE = 375;
export const END = 1920; // where the last stretch is taken to end
const SHORT = 8; // px: a stretch shorter than this gets no sample of its own (`max-width: 782px` beside `min-width: 782px`)
const MOST = 12; // samples a page (about a second each). shortcut: a page with more starts keeps the widest stretches

/** `starts`: the widths at which the page's media queries start another layout (`max-width: 1280px` → 1281). */
export function sampleWidths(starts = []) {
  const cuts = [...new Set(starts.filter(w => Number.isFinite(w) && w > PHONE && w < END).map(Math.round))].sort((a, b) => a - b);
  const stretch = (list, k) => (list[k + 1] ?? END) - list[k];
  const kept = cuts.filter((_, k) => stretch(cuts, k) >= SHORT);
  const widest = kept.map((c, k) => [c, stretch(kept, k)]).sort((a, b) => b[1] - a[1]).slice(0, MOST - 1).map(([c]) => c).sort((a, b) => a - b);
  return [PHONE, ...widest].map(width => ({ width }));
}
