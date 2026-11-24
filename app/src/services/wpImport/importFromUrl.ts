/** WordPress import (experiment): live site URL → captured by the desktop app → a files-truth Astro project. */
import { importFilesTruthProject, type FilesTruthImportResult } from '@/services/projectImport/createFilesTruthProject';
import { MAX_FILE_COUNT } from '@/services/projectImport/importValidation';
import { buildProject, collectAssetUrls, type CapturedAsset, type CapturedFonts, type CapturedPage } from './emit';
import { parseIr, type WpIr } from './types';

interface DesktopWpImport {
  discover(url: string): Promise<string[]>;
  capture(url: string): Promise<unknown>;
  assets(urls: string[]): Promise<CapturedAsset[]>;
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

export async function importFromUrl(siteUrl: string, name: string,
  onProgress: (done: number, total: number) => void = () => {}): Promise<FilesTruthImportResult> {
  const wp = desktopWpImport();
  if (!wp) throw new Error('Website import needs the Starquix desktop app.');
  const urls = await wp.discover(siteUrl);
  const captured: Array<CapturedPage | null> = urls.map(() => null);
  let next = 0;
  let done = 0;
  onProgress(0, urls.length);
  const worker = async () => {
    while (next < urls.length) {
      const k = next++;
      try { captured[k] = { url: urls[k], ir: parseIr(await wp.capture(urls[k])) }; } catch (error) { console.warn('[wp-import] page skipped', urls[k], error); }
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
  return importFilesTruthProject(buildProject(pages, assets, fonts), name);
}
