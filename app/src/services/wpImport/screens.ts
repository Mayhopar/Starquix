/**
 * The copy's breakpoints (growth ledger, N and O): every width a page of the site was sampled at — where the site's own
 * layout starts anew — so the copy changes exactly where the site does. One set a project (Tailwind's `theme.screens`).
 */
import { BREAKPOINTS, BREAKPOINT_ORDER } from '@/store/types';
import type { WpIr } from './types';

/** Where each breakpoint starts, px, by name — narrowest first. */
export type Starts = Record<string, number>;
const END = 1920; // where the last stretch is taken to end (as the capture's widths.mjs)
const EDITOR = BREAKPOINT_ORDER.filter((bp) => bp !== 'base'); // sm … 2xl

/** `names`: sampled width → its breakpoint's name; `starts`: every breakpoint of the project, the editor's own included.
 *  Inside each of the editor's ranges (`md`: 768–1023) the sampled width that holds over the widest stretch takes the
 *  editor's name, so the editor's breakpoints keep meaning what they mean; the others are named by their width (`w600`).
 *  An editor name the site never uses keeps the editor's width: a class added in the editor still works. */
export function siteScreens(pages: Array<{ ir: WpIr }>): { names: Map<number, string>; starts: Starts } {
  const widths = [...new Set(pages.flatMap((p) => p.ir.ranges.slice(1).map((r) => r.width)))].sort((a, b) => a - b);
  const names = new Map<number, string>(widths.map((w) => [w, `w${w}`]));
  const taken = new Map<string, number>();
  EDITOR.forEach((bp, k) => {
    const [from, to] = [BREAKPOINTS[bp], k + 1 < EDITOR.length ? BREAKPOINTS[EDITOR[k + 1]] : Infinity];
    let best = -1, widest = 0;
    widths.forEach((w, i) => {
      const stretch = (widths[i + 1] ?? END) - w;
      if (w >= from && w < to && stretch > widest) { best = w; widest = stretch; }
    });
    if (best >= 0) names.set(best, bp);
    taken.set(bp, best >= 0 ? best : BREAKPOINTS[bp]);
  });
  const all = [...widths.filter((w) => names.get(w) === `w${w}`).map((w): [string, number] => [`w${w}`, w]), ...taken].sort((a, b) => a[1] - b[1]);
  return { names, starts: Object.fromEntries(all) };
}
