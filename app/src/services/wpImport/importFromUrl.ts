/** WordPress import (experiment): live site URL → captured by the desktop app → a files-truth Astro project. */
import { importFilesTruthProject, type FilesTruthImportResult } from '@/services/projectImport/createFilesTruthProject';
import { MAX_FILE_COUNT } from '@/services/projectImport/importValidation';
import { buildProject, collectAssetUrls, routeOf, type CapturedAsset, type CapturedFonts, type CapturedPage } from './emit';
import { buildReport, REPORT_FILE, serializeReport } from './report';
import { firstOfGroups } from './collections';
import type { ComparedWidth } from './compare';
import { parseIr, type WpIr } from './types';

interface DesktopWpImport {
  discover(url: string): Promise<string[]>;
  /** skip: click signatures already probed on earlier pages (reported, not clicked again); still: wait still to see
   *  what moves by itself (on unless false). */
  capture(url: string, options?: { skip?: string[]; still?: boolean }): Promise<unknown>;
  assets(urls: string[]): Promise<CapturedAsset[]>;
  /** The live page and the project's copy shot alike at each width and diffed (compare.ts). */
  compare?(liveUrl: string, copyUrl: string, widths: number[]): Promise<ComparedWidth[]>;
  fonts(sources: Array<WpIr['fontSources']>): Promise<CapturedFonts>;
}
export const desktopWpImport = (): DesktopWpImport | null =>
  (globalThis as { sqDesktop?: { wpImport?: DesktopWpImport } }).sqDesktop?.wpImport ?? null;

export function normalizeSiteUrl(input: string): string {
  const t = input.trim();
  return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).href;
}

// Each capture is a hidden window; more at once starve each other's fixed 400 ms layout waits.
const CONCURRENT = 3;
const MAX_ASSETS = MAX_FILE_COUNT - 500; // room under the importer's file cap for pages, fonts and the scaffold
// A long URL group (/posts/…) is one template: the first pages show what moves by itself; the rest skip the 5.5 s wait.
// shortcut: a widget only one later post has, ticking slower than the scroll-through, is missed; wait on every page then.
const STILL_PER_GROUP = 3;

export async function importFromUrl(siteUrl: string, name: string,
  onProgress: (done: number, total: number) => void = () => {}): Promise<FilesTruthImportResult> {
  const wp = desktopWpImport();
  if (!wp) throw new Error('Website import needs the Starquix desktop app.');
  const urls = await wp.discover(siteUrl);
  const captured: Array<CapturedPage | null> = urls.map(() => null);
  let next = 0;
  let done = 0;
  const probed = new Set<string>(); // the same menu button on every page is clicked once
  const still = firstOfGroups(urls.map((u) => new URL(u).pathname), STILL_PER_GROUP);
  onProgress(0, urls.length);
  const worker = async () => {
    while (next < urls.length) {
      const k = next++;
      try {
        const ir = parseIr(await wp.capture(urls[k], { skip: [...probed], still: still[k] }));
        captured[k] = { url: urls[k], ir };
        for (const f of ir.findings ?? []) if (f.kind === 'click' && f.sig && f.probed) probed.add(f.sig);
      } catch (error) { console.warn('[wp-import] page skipped', urls[k], error); }
      onProgress(++done, urls.length);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENT }, worker));
  const pages = captured.filter((p): p is CapturedPage => p !== null); // sitemap order
  if (pages.length === 0) throw new Error('No page of this site could be captured.');
  // A family is defined in the CSS of the pages that draw with it: send the pages that bring one no earlier page did.
  const families = new Set<string>();
  const fontSources = pages.map((p) => p.ir.fontSources).filter((f) => {
    const known = families.size;
    f.families.forEach((x) => families.add(x));
    return families.size > known;
  });
  const [assets, fonts] = await Promise.all([
    wp.assets(collectAssetUrls(pages.map((p) => p.ir)).slice(0, MAX_ASSETS)),
    wp.fonts(fontSources),
  ]);
  const report = buildReport(siteUrl, pages.map((p) => ({ route: routeOf(p.url), ir: p.ir })));
  return importFilesTruthProject(buildProject(pages, assets, fonts), name,
    [{ path: REPORT_FILE, content: new TextEncoder().encode(serializeReport(report)) }]);
}
