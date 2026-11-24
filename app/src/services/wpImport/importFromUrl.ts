/** WordPress import (experiment): live site URL → captured by the desktop app → a files-truth Astro project. */
import { importFilesTruthProject, type FilesTruthImportResult } from '@/services/projectImport/createFilesTruthProject';
import { MAX_FILE_COUNT } from '@/services/projectImport/importValidation';
import { buildProject, collectAssetUrls, type CapturedAsset, type CapturedFonts, type CapturedPage } from './emit';
import { parseIr, type WpIr } from './types';

interface DesktopWpImport {
  discover(url: string): Promise<string[]>;
  capture(url: string): Promise<unknown>;
  assets(urls: string[]): Promise<CapturedAsset[]>;
  fonts(sources: WpIr['fontSources']): Promise<CapturedFonts>;
}
export const desktopWpImport = (): DesktopWpImport | null =>
  (globalThis as { sqDesktop?: { wpImport?: DesktopWpImport } }).sqDesktop?.wpImport ?? null;

export function normalizeSiteUrl(input: string): string {
  const t = input.trim();
  return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).href;
}

const MAX_ASSETS = MAX_FILE_COUNT - 500; // room under the importer's file cap for pages, fonts and the scaffold

export async function importFromUrl(siteUrl: string, name: string,
  onProgress: (done: number, total: number) => void = () => {}): Promise<FilesTruthImportResult> {
  const wp = desktopWpImport();
  if (!wp) throw new Error('Website import needs the Starquix desktop app.');
  const urls = await wp.discover(siteUrl);
  const pages: CapturedPage[] = [];
  for (const [index, url] of urls.entries()) {
    onProgress(index, urls.length);
    try { pages.push({ url, ir: parseIr(await wp.capture(url)) }); } catch (error) { console.warn('[wp-import] page skipped', url, error); }
  }
  onProgress(urls.length, urls.length);
  if (pages.length === 0) throw new Error('No page of this site could be captured.');
  const [assets, fonts] = await Promise.all([
    wp.assets(collectAssetUrls(pages.map((p) => p.ir)).slice(0, MAX_ASSETS)),
    wp.fonts(pages[0].ir.fontSources), // shortcut: the first page's fonts only; merge every page's sources if real sites miss some
  ]);
  return importFilesTruthProject(buildProject(pages, assets, fonts), name);
}
