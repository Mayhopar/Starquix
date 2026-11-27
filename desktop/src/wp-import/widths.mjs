// One capture width per editor breakpoint (app/src/store/types.ts BREAKPOINTS): classes land on the breakpoint where
// the site changes. A site changes wherever its media queries say, not where the editor's breakpoints are: inside a
// breakpoint's range (`xl`: 1280–1535) the widths they name cut stretches of one layout each, and the sample is taken at
// the start of the longest — the layout the site has over most of the range. (elementor.com keeps a laptop layout up to
// 1280: sampled at 1280, `xl` showed it, without the desktop menu, all the way to 1535.) The phone sample stays 375.
const EDITOR = [['base', 375], ['sm', 640], ['md', 768], ['lg', 1024], ['xl', 1280], ['2xl', 1536]];
const END = 1920; // where the last range is taken to end
/** The editor's breakpoints, narrowest first. */
export const BREAKPOINT_NAMES = EDITOR.map(([bp]) => bp);

/** `starts`: the widths at which the page's media queries start another layout (`max-width: 1280px` → 1281). */
export function captureRanges(starts = []) {
  const cuts = [...new Set(starts.filter(Number.isFinite))].sort((a, b) => a - b);
  return EDITOR.map(([bp, start], k) => {
    if (k === 0) return { bp, width: start };
    const end = EDITOR[k + 1]?.[1] ?? END;
    const stretches = [start, ...cuts.filter(c => c > start && c < end), end];
    let width = start;
    for (let i = 0, longest = 0; i + 1 < stretches.length; i++) {
      if (stretches[i + 1] - stretches[i] > longest) { longest = stretches[i + 1] - stretches[i]; width = stretches[i]; }
    }
    return { bp, width };
  });
}
