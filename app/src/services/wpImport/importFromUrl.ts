/** WordPress import (experiment): live site URL → captured by the desktop app → a files-truth Astro project. */
import { importFilesTruthProject, type FilesTruthImportResult } from '@/services/projectImport/createFilesTruthProject';
import { MAX_FILE_COUNT, MAX_TOTAL_SIZE } from '@/services/projectImport/importValidation';
import { buildProject, collectAssetUrls, folderOf, routeOf, type CapturedAsset, type CapturedFonts, type CapturedPage, type SiteData } from './emit';
import { PER, chooseSamples, openApi, readComments, readRecords, type JsonAnswer, type WpComment } from './siteContent';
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
   *  what moves by itself (on unless false). */
  capture(url: string, options?: { skip?: string[]; still?: boolean }): Promise<unknown>;
  /** maxBytes: once the files fetched add up to it, the rest of the list isn't fetched (`why: 'cap'`). */
  assets(urls: string[], maxBytes: number): Promise<CapturedAsset[]>;
  /** The live page and the project's copy shot alike at each width and diffed (compare.ts). */
  compare?(liveUrl: string, copyUrl: string, widths: number[]): Promise<ComparedWidth[]>;
  fonts(sources: Array<WpIr['fontSources']>): Promise<CapturedFonts>;
  /** One GET of the site's data API (siteContent.ts): the answer as JSON, with WordPress's paging headers. */
  json?(url: string): Promise<JsonAnswer>;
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
export interface PageGroup { key: string; name: string; pages: number; home?: true;
  /** A type that comes from the site's data (S): how many of its `pages` are captured, for their look. */ captured?: number }
// As many posts of a type are captured for their look (growth ledger, S9); the rest are written from the site's data.
const SAMPLES = 12;
// The newest comments are read before capturing — which posts have comments, to choose the samples by; the rest meanwhile.
const FIRST_COMMENTS = 3;
/** More pages than this (about two minutes of capturing) and the import says what it found first. */
const ASK_OVER = 20;
// shortcut: one measured constant (wpbakery.com: 10 pages in 66–71 s, three at once); time this site's first pages if it proves far off.
const SECONDS_A_PAGE = 7;
/** About how long capturing that many pages takes, in whole minutes. */
export const importMinutes = (pages: number): number => Math.max(1, Math.round(pages * SECONDS_A_PAGE / 60));
/** How many pages an import takes with these groups ticked. */
export const pagesTaken = (groups: PageGroup[], keys: ReadonlySet<string>): number =>
  groups.reduce((n, g) => n + (keys.has(g.key) ? g.pages : g.home ? 1 : 0), 0);
/** …and how many of them are captured: what the import's time goes by. */
export const capturedOf = (groups: PageGroup[], keys: ReadonlySet<string>): number =>
  groups.reduce((n, g) => n + (keys.has(g.key) ? g.captured ?? g.pages : g.home ? 1 : 0), 0);
// A sitemap type by its name, as a plural ("post" → "Posts", "category" → "Categories"); an address folder as written.
const groupLabel = (key: string) => (key === '' ? 'Pages'
  : key.startsWith('type:') ? pluralOf(key.slice(5).replace(/[_-]+/g, ' ')).replace(/^./, (c) => c.toUpperCase())
    : `/${key.slice(4) && `${key.slice(4)}/`}…`);

export type ImportProgress = { phase: 'finding' } | { phase: 'reading'; done: number; total: number } | { phase: 'capturing'; done: number; total: number }
  | { phase: 'downloading'; total: number } | { phase: 'building' };
/** What the import is doing now, in words. */
export const progressLabel = (p: ImportProgress): string => (p.phase === 'finding' ? 'Finding pages…'
  : p.phase === 'reading' ? `Reading the site’s content…${p.total ? ` ${Math.round(100 * p.done / p.total)}%` : ''}`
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
  const folder = folderOf(site);
  const route = (url: string) => routeOf(url, folder);
  const group = (p: { url: string; type?: string | null }) => groupOf(route(p.url), p.type);
  const keyOf = (p: { url: string; type?: string | null }) => group(p) ?? ''; // '': a page on its own
  // What the site says it holds (growth ledger, S): its records, and the newest comments to choose the samples by.
  const api = wp.json ? await openApi(site, wp.json) : null;
  signal?.throwIfAborted();
  if (api) onProgress({ phase: 'reading', done: 0, total: 0 });
  const data = api ? await readRecords(api, wp.json!, { signal, onProgress: (done, total) => onProgress({ phase: 'reading', done, total }) }) : null;
  const recent = api && data?.types.size ? await readComments(api, wp.json!, { to: FIRST_COMMENTS, signal }) : null;
  const counts = new Map<number, number>();
  for (const c of recent?.comments ?? []) counts.set(c.post, (counts.get(c.post) ?? 0) + 1);
  const replied = new Set(recent?.comments.flatMap((c) => (c.parent ? [c.post] : [])));
  const samples = new Map([...(data?.types ?? [])].map(([type, records]) => [type, chooseSamples(records, counts, replied, SAMPLES)]));
  // The pages to capture: the sitemap's — but a record of a collection comes from the data (S12) — the pages only the
  // data names (S11), and each collection's samples (S9).
  const typeAt = new Map([...(data?.types ?? [])].flatMap(([type, records]) => records.map((r) => [route(r.link), type] as const)));
  const listed = new Set(all.map((p) => route(p.url)));
  const toCapture: Array<{ url: string; type: string | null }> = [
    ...all.filter((p, k) => k === 0 || !typeAt.has(route(p.url))),
    ...(data?.pages ?? []).filter((r) => !listed.has(route(r.link))).map((r) => ({ url: r.link, type: 'page' })),
    ...[...samples].flatMap(([type, records]) => records.map((r) => ({ url: r.link, type }))),
  ];
  let found = toCapture;
  if (choose && toCapture.length > ASK_OVER) {
    const groups = new Map<string, PageGroup>([['', { key: '', name: groupLabel(''), pages: 0 }]]); // "Pages" first
    toCapture.forEach((p, k) => {
      const key = keyOf(p);
      const g = groups.get(key) ?? groups.set(key, { key, name: groupLabel(key), pages: 0 }).get(key)!;
      g.pages++;
      if (k === 0) g.home = true;
    });
    // A type that comes from the data: all of its records come in, its samples are what is captured.
    for (const [type, records] of data?.types ?? []) { const g = groups.get(`type:${type}`); if (g) Object.assign(g, { captured: g.pages, pages: records.length }); }
    const cancelled = new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
    const keys = new Set(await Promise.race([choose([...groups.values()].filter((g) => g.pages)), cancelled]));
    found = toCapture.filter((p, k) => k === 0 || keys.has(keyOf(p)));
    for (const type of [...(data?.types.keys() ?? [])]) if (!keys.has(`type:${type}`)) data!.types.delete(type);
    if (found.length < toCapture.length) losses.push({ kind: 'page', what: '', why: `unpicked ${toCapture.length - found.length}` });
  }
  // The rest of the comments are read while the pages are captured (S8).
  const more = recent !== null && data!.types.size > 0 && (recent.pages !== undefined ? recent.pages > FIRST_COMMENTS : recent.comments.length === FIRST_COMMENTS * PER);
  const later = more ? readComments(api!, wp.json!, { from: FIRST_COMMENTS + 1, signal }).catch(() => null) : null;
  const urls = found.map((f) => f.url);
  const captured: Array<CapturedPage | null> = urls.map(() => null);
  let next = 0;
  let done = 0;
  const probed = new Set<string>(); // the same menu button on every page is clicked once
  const still = firstOfGroups(found.map(group), STILL_PER_GROUP);
  const capturing = () => onProgress({ phase: 'capturing', done, total: urls.length });
  capturing();
  const worker = async () => {
    while (next < urls.length && !signal?.aborted) {
      const k = next++;
      try {
        const ir = parseIr(await wp.capture(urls[k], { skip: [...probed], still: still[k] }));
        captured[k] = { ...found[k], ir };
        for (const f of ir.findings ?? []) if (f.kind === 'click' && f.sig && f.probed) probed.add(f.sig);
      } catch (error) {
        if (signal?.aborted) return; // its window was closed under it
        console.warn('[wp-import] page skipped', urls[k], error);
        losses.push({ kind: 'page', what: new URL(urls[k]).pathname, why: reason(error) });
      }
      done++;
      capturing();
    }
  };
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
  const rest = await later;
  signal?.throwIfAborted();
  // The site's data for the build: every record of the types taken, and all the comments by post, oldest first.
  const comments = new Map<number, WpComment[]>();
  for (const c of [...(recent?.comments ?? []), ...(rest?.comments ?? [])].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id))) {
    if (!comments.has(c.post)) comments.set(c.post, []);
    comments.get(c.post)!.push(c);
  }
  const siteData: SiteData | undefined = data?.types.size ? { records: data.types, comments } : undefined;
  const unread = (data?.missed ?? 0) + (data?.more ?? 0) + (recent?.missed ?? 0) + (later ? rest?.missed ?? 0 : 0) + (rest?.more ?? 0);
  if (unread) losses.push({ kind: 'note', what: 'unread', why: String(unread) });
  if (capped && !siteData) losses.push({ kind: 'page', what: '', why: `cap ${all.length}` }); // with its data, a site's posts don't come from the sitemap
  const wanted = collectAssetUrls(pages.map((p) => p.ir));
  onProgress({ phase: 'downloading', total: wanted.length });
  // The importer's limits, applied where the files arrive: as many as fit beside the pages, and no more bytes than a project holds.
  const most = Math.max(0, MAX_FILE_COUNT - pages.length - ROOM);
  const [fetched, fonts] = await Promise.all([wp.assets(wanted.slice(0, most), MAX_TOTAL_SIZE), wp.fonts(fontSources)]);
  signal?.throwIfAborted();
  onProgress({ phase: 'building' });
  const assets: CapturedAsset[] = [...fetched, ...wanted.slice(most).map((url) => ({ url, bytes: null, why: 'cap' }))];
  const build = () => { const noticed: Loss[] = []; return { entries: buildProject(pages, assets, fonts, { url: site, sitemap }, noticed, siteData), noticed }; };
  // S40: the folder limit guards picked folders; a site's content entries come on top of it.
  const mostFiles = (entries: Array<{ path: string }>) => MAX_FILE_COUNT + (siteData ? entries.filter((e) => /^src\/content\/.+\.mdx$/.test(e.path)).length : 0);
  let built = build();
  // Still over (the pages' own text and the fonts weren't counted): files go from the end of the wanted list (the extra
  // srcset sizes first) until it fits — never a failed import after the whole capture. What stays on the old site is in
  // the report.
  for (let round = 0; round < 3; round++) {
    let files = built.entries.length - mostFiles(built.entries);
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
  const report = buildReport(site, pages.map((p) => ({ route: route(p.url), ir: p.ir, group: group(p) })), [...losses, ...built.noticed]);
  return importFilesTruthProject(built.entries, name, [{ path: REPORT_FILE, content: new TextEncoder().encode(serializeReport(report)) }], mostFiles(built.entries));
}
