/**
 * WordPress import: "Compare with live site" (docs/plans/2026-11-25-wordpress-import-needs-ai-ledger.md, cases 24–32).
 * The desktop app shoots each live page and the project's running copy alike and diffs them; the areas that still
 * look different become `differs` items of the import report — what no observation explained.
 */
import { BREAKPOINTS } from '@/store/types';
import { firstOfGroups, groupOf } from './collections';
import { desktopWpImport } from './importFromUrl';
import { partLabel, type CompareResult, type ImportReport, type ReportItem } from './report';

export const COMPARE_WIDTHS = [BREAKPOINTS.base, BREAKPOINTS.md, 1440];
/** A phone, the copy's own tablet breakpoint (the site's: growth ledger, N6 — the preview carries the canvas's class
 *  engine, which still starts `md` at the editor's 768), a desktop. */
export const compareWidths = (report: ImportReport): number[] => [BREAKPOINTS.base, report.breakpoints?.md ?? BREAKPOINTS.md, 1440];
const MAX_PAGES = 12;

/** What the desktop returns per width. */
export interface ComparedWidth {
  width: number; capped: boolean; mismatch: number;
  areas: Array<{ x: number; y: number; w: number; h: number; part?: { tag: string; id: string; name: string } }>;
}

/** One page per template: every page on its own and the first page of each group, in import order. */
export function pagesToCompare(report: ImportReport): string[] {
  const first = firstOfGroups(report.groups ?? report.pages.map((route) => groupOf(route)), 1);
  return report.pages.filter((_, k) => first[k]).slice(0, MAX_PAGES);
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Compares the pages, then returns the report with this run's result and areas (the last run's are replaced). A page
 *  that fails is a row saying so; `signal` stops after the page in progress, keeping what was compared. */
export async function compareWithLive(report: ImportReport, previewUrl: string,
  { onProgress, signal }: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {}): Promise<ImportReport> {
  const wp = desktopWpImport();
  if (!wp?.compare) throw new Error('Comparing with the live site needs the Starquix desktop app.');
  const routes = pagesToCompare(report);
  const rows: CompareResult['pages'] = [];
  const areas = new Map<string, ReportItem>();
  for (const route of routes) {
    if (signal?.aborted) break;
    onProgress?.(rows.length, routes.length);
    try {
      const shots = await wp.compare(new URL(route, report.site).href, new URL(route, previewUrl).href, compareWidths(report));
      rows.push({ route, widths: shots.map((s) => ({ width: s.width, mismatch: round(s.mismatch), ...(s.capped ? { capped: true } : {}) })) });
      for (const s of shots) for (const a of s.areas) {
        const part = a.part ? { tag: a.part.tag, ...(a.part.id ? { id: a.part.id } : {}), ...(a.part.name ? { name: a.part.name } : {}) } : undefined;
        const what = part ? partLabel(part) : `The area ${a.y} px down`;
        const key = `${route}\n${what}`;
        const item = areas.get(key) ?? areas.set(key, { kind: 'differs', what, ...(part ? { part } : {}), detail: { widths: [] }, pages: [route] }).get(key)!;
        if (!item.detail.widths!.includes(s.width)) item.detail.widths!.push(s.width);
      }
    } catch (error) {
      rows.push({ route, error: `Couldn’t compare: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  onProgress?.(rows.length, routes.length);
  return { ...report, items: [...report.items.filter((i) => i.kind !== 'differs'), ...areas.values()], compare: { pages: rows } };
}
