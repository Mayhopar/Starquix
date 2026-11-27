/** WordPress import (experiment): live site URL → captured by the desktop app → a files-truth Astro project. */
import { importFilesTruthProject, type FilesTruthImportResult } from '@/services/projectImport/createFilesTruthProject';
import { MAX_FILE_COUNT, MAX_TOTAL_SIZE } from '@/services/projectImport/importValidation';
import { buildProject, collectAssetUrls, routeOf, type CapturedAsset, type CapturedFonts, type CapturedPage } from './emit';
import { buildReport, REPORT_FILE, serializeReport, type Loss } from './report';
import { firstOfGroups, groupOf } from './collections';
import type { ComparedWidth } from './compare';
import { parseIr, type WpIr } from './types';
import { plural, pluralOf } from '@/utils/plural';
import { isStorageFailure, storageFailureGuidance } from '@/services/browserStorage';

interface DesktopWpImport {
  /** The site's pages (the home page first — where the address led), each with its sitemap type (post, page, product…)
   *  when the sitemap says; `capped`: the sitemap lists more than the import takes. */
  discover(url: string): Promise<{ pages: Array<{ url: string; type: string | null }>; capped: boolean; sitemap: boolean }>;
  /** skip: click signatures already probed on earlier pages (reported, not clicked again); still: wait still to see
   *  what moves by itself (on unless false); ranges: the widths to sample at (the site's breakpoints), else the page's own. */
  capture(url: string, options?: { skip?: string[]; still?: boolean; ranges?: WpIr['ranges'] }): Promise<unknown>;
  /** maxBytes: once the files fetched add up to it, the rest of the list isn't fetched (`why: 'cap'`). */
  assets(urls: string[], maxBytes: number): Promise<CapturedAsset[]>;
  /** The live page and the project's copy shot alike at each width and diffed (compare.ts). */
  compare?(liveUrl: string, copyUrl: string, widths: number[]): Promise<ComparedWidth[]>;
  fonts(sources: Array<WpIr['fontSources']>): Promise<CapturedFonts>;
  /** Close the capture windows and stop downloading: the import was cancelled. */
  cancel?(): Promise<void>;
}
export const desktopWpImport = (): DesktopWpImport | null =>
  (globalThis as { sqDesktop?: { wpImport?: DesktopWpImport } }).sqDesktop?.wpImport ?? null;

export function normalizeSiteUrl(input: string): string {
  const t = input.trim();
  return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).href;
}

/** Why a capture failed, in its own words: the first line, without the prefix a remote call's error arrives with. */
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n')[0]
  .replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '').slice(0, 120);

/** Why a website import failed, for the window: what to do about it, not the transport's words. */
export function importFailure(error: unknown): { title: string; detail: string } {
  const why = reason(error);
  return { title: 'Could not import this website', detail: isStorageFailure(error) ? storageFailureGuidance(error, 'import')
    : /ERR_NAME_NOT_RESOLVED/.test(why) ? 'No site answers at this address. Check the spelling.'
      : /ERR_INTERNET_DISCONNECTED/.test(why) ? 'You seem to be offline. Check the connection, then try again.'
        : /timed out|ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT/i.test(why) ? 'The site didn’t answer in time. Try again in a moment.' : why };
}

// Each capture is a hidden window; more at once starve each other's fixed 400 ms layout waits.
const CONCURRENT = 3;
const ROOM = 40; // about what a project has besides pages and assets (the scaffold, the layout, a few fonts); the check after the build is exact
// A long group (/posts/…, or every page of a sitemap type) is one template: the first pages show what moves by itself; the rest skip the 5.5 s wait.
// shortcut: a widget only one later post has, ticking slower than the scroll-through, is missed; wait on every page then.
const STILL_PER_GROUP = 3;

/** The pages found, by group — what a big site's import asks about before it goes on (growth ledger, M). `key`: the group
 *  (collections.ts groupOf), '' for the pages on their own; `home`: the home page is in it — it comes whatever is ticked. */
export interface PageGroup { key: string; name: string; pages: number; home?: true }
/** More pages than this (about two minutes of capturing) and the import says what it found first. */
const ASK_OVER = 20;
// shortcut: one measured constant (wpbakery.com: 10 pages in 66–71 s, three at once); time this site's first pages if it proves far off.
const SECONDS_A_PAGE = 7;
/** About how long capturing that many pages takes, in whole minutes. */
export const importMinutes = (pages: number): number => Math.max(1, Math.round(pages * SECONDS_A_PAGE / 60));
/** How many pages an import takes with these groups ticked. */
export const pagesTaken = (groups: PageGroup[], keys: ReadonlySet<string>): number =>
  groups.reduce((n, g) => n + (keys.has(g.key) ? g.pages : g.home ? 1 : 0), 0);
// A sitemap type by its name, as a plural ("post" → "Posts", "category" → "Categories"); an address folder as written.
const groupLabel = (key: string) => (key === '' ? 'Pages'
  : key.startsWith('type:') ? pluralOf(key.slice(5).replace(/[_-]+/g, ' ')).replace(/^./, (c) => c.toUpperCase())
    : `/${key.slice(4) && `${key.slice(4)}/`}…`);

export type ImportProgress = { phase: 'finding' } | { phase: 'capturing'; done: number; total: number }
  | { phase: 'downloading'; total: number } | { phase: 'building' };
/** What the import is doing now, in words. */
export const progressLabel = (p: ImportProgress): string => (p.phase === 'finding' ? 'Finding pages…'
  : p.phase === 'capturing' ? `Capturing ${p.done} of ${p.total}…`
    : p.phase === 'downloading' ? (p.total ? `Downloading ${plural(p.total, 'file')}…` : 'Downloading fonts…') : 'Building the project…');

/** `signal` cancels: no further page is captured, the desktop closes its capture windows, and nothing is created — up to
 *  the last step, the write of the project, which is never left half done (the caller doesn't open it).
 *  `choose`: asked once the pages of a big site are found — the keys of the groups to take. */
export async function importFromUrl(siteUrl: string, name: string,
  { onProgress = () => {}, signal, choose }: { onProgress?: (p: ImportProgress) => void; signal?: AbortSignal;
    choose?: (groups: PageGroup[]) => Promise<string[]> } = {}): Promise<FilesTruthImportResult> {
  const wp = desktopWpImport();
  if (!wp) throw new Error('Website import needs the Starquix desktop app.');
  signal?.addEventListener('abort', () => void wp.cancel?.(), { once: true });
  onProgress({ phase: 'finding' });
  const { pages: all, capped, sitemap } = await wp.discover(siteUrl);
  signal?.throwIfAborted();
  const site = all[0].url; // where the address led (www, https): the site's own
  const losses: Loss[] = []; // what the copy won't have (report.ts): never dropped silently
  const group = (p: { url: string; type?: string | null }) => groupOf(routeOf(p.url), p.type);
  const keyOf = (p: { url: string; type?: string | null }) => group(p) ?? ''; // '': a page on its own
  let found = all;
  if (choose && all.length > ASK_OVER) {
    const groups = new Map<string, PageGroup>([['', { key: '', name: groupLabel(''), pages: 0 }]]); // "Pages" first
    all.forEach((p, k) => {
      const key = keyOf(p);
      const g = groups.get(key) ?? groups.set(key, { key, name: groupLabel(key), pages: 0 }).get(key)!;
      g.pages++;
      if (k === 0) g.home = true;
    });
    const cancelled = new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
    const keys = new Set(await Promise.race([choose([...groups.values()].filter((g) => g.pages)), cancelled]));
    found = all.filter((p, k) => k === 0 || keys.has(keyOf(p)));
    if (found.length < all.length) losses.push({ kind: 'page', what: '', why: `unpicked ${all.length - found.length}` });
  }
  const urls = found.map((f) => f.url);
  const captured: Array<CapturedPage | null> = urls.map(() => null);
  let next = 0;
  let done = 0;
  const probed = new Set<string>(); // the same menu button on every page is clicked once
  const still = firstOfGroups(found.map(group), STILL_PER_GROUP);
  const capturing = () => onProgress({ phase: 'capturing', done, total: urls.length });
  capturing();
  // The site's breakpoints (growth ledger, N): where the first page captured has its layouts start. Every other page is
  // sampled at the same widths — a project has one `md`.
  let ranges: WpIr['ranges'] | undefined;
  const capture = async (k: number) => {
    try {
      const ir = parseIr(await wp.capture(urls[k], { skip: [...probed], still: still[k], ...(ranges ? { ranges } : {}) }));
      ranges ??= ir.ranges;
      captured[k] = { ...found[k], ir };
      for (const f of ir.findings ?? []) if (f.kind === 'click' && f.sig && f.probed) probed.add(f.sig);
    } catch (error) {
      if (signal?.aborted) return; // its window was closed under it
      console.warn('[wp-import] page skipped', urls[k], error);
      losses.push({ kind: 'page', what: new URL(urls[k]).pathname, why: reason(error) });
    }
    done++;
    capturing();
  };
  while (!ranges && next < urls.length && !signal?.aborted) await capture(next++); // alone, until one page has set the widths
  const worker = async () => { while (next < urls.length && !signal?.aborted) await capture(next++); };
  await Promise.all(Array.from({ length: CONCURRENT }, worker));
  signal?.throwIfAborted();
  const pages = captured.filter((p): p is CapturedPage => p !== null); // sitemap order
  if (pages.length === 0) throw new Error('No page of this site could be captured.');
  // A family is defined in the CSS of the pages that draw with it: send the pages that bring one no earlier page did.
  const families = new Set<string>();
  const fontSources = pages.map((p) => p.ir.fontSources).filter((f) => {
    const known = families.size;
    f.families.forEach((x) => families.add(x));
    return families.size > known;
  });
  if (capped) losses.push({ kind: 'page', what: '', why: `cap ${all.length}` });
  const wanted = collectAssetUrls(pages.map((p) => p.ir));
  onProgress({ phase: 'downloading', total: wanted.length });
  // The importer's limits, applied where the files arrive: as many as fit beside the pages, and no more bytes than a project holds.
  const most = Math.max(0, MAX_FILE_COUNT - pages.length - ROOM);
  const [fetched, fonts] = await Promise.all([wp.assets(wanted.slice(0, most), MAX_TOTAL_SIZE), wp.fonts(fontSources)]);
  signal?.throwIfAborted();
  onProgress({ phase: 'building' });
  const assets: CapturedAsset[] = [...fetched, ...wanted.slice(most).map((url) => ({ url, bytes: null, why: 'cap' }))];
  const build = () => { const noticed: Loss[] = []; return { entries: buildProject(pages, assets, fonts, { url: site, sitemap }, noticed), noticed }; };
  let built = build();
  // Still over (the pages' own text and the fonts weren't counted): files go from the end of the wanted list (the extra
  // srcset sizes first) until it fits — never a failed import after the whole capture. What stays on the old site is in
  // the report.
  for (let round = 0; round < 3; round++) {
    let files = built.entries.length - MAX_FILE_COUNT;
    let bytes = built.entries.reduce((n, e) => n + e.content.byteLength, 0) - MAX_TOTAL_SIZE;
    if ((files <= 0 && bytes <= 0) || !assets.some((a) => a.bytes)) break; // it fits, or nothing is left to drop
    for (let i = assets.length - 1; i >= 0 && (files > 0 || bytes > 0); i--) {
      const a = assets[i];
      if (!a.bytes) continue;
      files--;
      bytes -= a.bytes.byteLength;
      assets[i] = { url: a.url, bytes: null, why: 'cap' };
    }
    built = build();
  }
  const report = buildReport(site, pages.map((p) => ({ route: routeOf(p.url), ir: p.ir, group: group(p) })), [...losses, ...built.noticed]);
  return importFilesTruthProject(built.entries, name, [{ path: REPORT_FILE, content: new TextEncoder().encode(serializeReport(report)) }]);
}
