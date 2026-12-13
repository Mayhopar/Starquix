/**
 * Web demo tour (starquix-cloud web-demo/tour/README.md): a visitor's first visit opens a ready-made project instead
 * of an empty Projects page. Its pages are the lessons: each one says what to try and holds library sections to try it
 * on. The project itself lives in the cloud repo and comes from the demo Worker (GET {api}/tour, a static file); it is
 * imported like a picked folder, so it is an ordinary project from then on (rename, delete, export).
 *
 * The sample (starquix-cloud web-demo/sample/README.md) comes the same way, from GET {api}/sample: a small site that
 * `?sample=1` opens straight on the canvas, with a guided first edit (components/Canvas/SampleGuide.tsx).
 */
import { db } from '@/db';
import { importFilesTruthProject } from './projectImport/createFilesTruthProject';
import { trackDemo } from './desktopApp';
import { isWebDemo } from './webDesktop';
import { offerTourSnapshot } from './webTourSnapshot';

/** localStorage: the tour project's id, set once it is created (a deleted tour is not created again on its own). */
export const TOUR_KEY = 'sq-web-tour';
/** localStorage: the sample project's id (?sample=1 reopens it; SampleGuide shows only on it). */
export const SAMPLE_KEY = 'sq-web-sample';
type Pack = 'tour' | 'sample';
const KEYS: Record<Pack, string> = { tour: TOUR_KEY, sample: SAMPLE_KEY };

interface TourPack { version: number; name: string; files: Array<{ path: string; base64: string }> }

function bytes(base64: string): Uint8Array {
  const s = atob(base64); const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function stored(pack: Pack): string | null {
  try { return localStorage.getItem(KEYS[pack]); } catch { return null; }
}

let madeSample: string | null = null; // storage blocked: the guide still works for this page load
/** The visitor's sample project (SampleGuide shows only on it). */
export const isSample = (projectId: string): boolean => projectId === madeSample || projectId === stored('sample');

/** Imports a fresh copy of the tour or the sample and returns its project id. */
async function create(name: Pack, how: string, api = import.meta.env.VITE_SQ_WEB_API || '/api'): Promise<string> {
  const r = await fetch(`${api}/${name}`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`The ${name} could not be loaded (${r.status})`);
  const pack = (await r.json()) as TourPack;
  if (pack.version !== 1 || !Array.isArray(pack.files)) throw new Error(`The ${name} could not be read`);
  const { projectId } = await importFilesTruthProject(pack.files.map(f => ({ path: f.path, content: bytes(f.base64) })), pack.name);
  try { localStorage.setItem(KEYS[name], projectId); } catch { /* private mode: it may be offered again */ }
  if (name === 'sample') madeSample = projectId;
  trackDemo(name === 'tour' ? 'Tour opened' : 'Sample opened', { how });
  void offerTourSnapshot(projectId, name);
  return projectId;
}

let firstVisit: Promise<string | null> | null = null;
/** A first visit to the demo (no projects, no tour yet): the new tour's id. Otherwise null, and nothing changes.
 *  One check per page load, shared by every caller (StrictMode runs the page's effect twice: one tour, not two). */
export function tourForFirstVisit(): Promise<string | null> {
  return firstVisit ??= (async () => {
    if (!isWebDemo() || stored('tour') || (await db.projects.count()) > 0) return null;
    return create('tour', 'first-visit');
  })();
}

let opening: Promise<string> | null = null;
/** "Open the tour": the tour project if it is still there, else a fresh copy. Calls while one is under way share it,
 *  so a double click makes one tour (SampleGuide's button has no busy state). */
export function openTour(): Promise<string> {
  return opening ??= (async () => {
    const id = stored('tour');
    if (id && (await db.projects.get(id))) { trackDemo('Tour opened', { how: 'reopen' }); return id; }
    return create('tour', 'button');
  })().finally(() => { opening = null; });
}

/** The demo was opened with ?sample=1 (the landing's main button). */
export const isSampleLink = (search: string): boolean => new URLSearchParams(search).get('sample') === '1';

let sample: Promise<string> | null = null;
/** ?sample=1: the visitor's sample if it is still there (with their edits), else a fresh one. Shared by every caller in
 *  one page load, like tourForFirstVisit; a failure can be tried again. */
function openSample(): Promise<string> {
  return sample ??= (async () => {
    const id = stored('sample');
    if (id && (await db.projects.get(id))) { trackDemo('Sample opened', { how: 'reopen' }); return id; }
    return create('sample', 'link');
  })().catch(error => { sample = null; throw error; });
}

/** The project a visit to the Projects page opens: the sample for ?sample=1 (then no tour is made), else the tour on a
 *  first visit, else null. Outside the demo always null. */
export function projectForVisit(search: string): Promise<string | null> {
  return isWebDemo() && isSampleLink(search) ? openSample() : tourForFirstVisit();
}
