/**
 * Web demo tour (starquix-cloud web-demo/tour/README.md): a visitor's first visit opens a ready-made project instead
 * of an empty Projects page. Its pages are the lessons: each one says what to try and holds library sections to try it
 * on. The project itself lives in the cloud repo and comes from the demo Worker (GET {api}/tour, a static file); it is
 * imported like a picked folder, so it is an ordinary project from then on (rename, delete, export).
 */
import { db } from '@/db';
import { importFilesTruthProject } from './projectImport/createFilesTruthProject';
import { trackDemo } from './desktopApp';
import { isWebDemo } from './webDesktop';
import { offerTourSnapshot } from './webTourSnapshot';

/** localStorage: the tour project's id, set once it is created (a deleted tour is not created again on its own). */
export const TOUR_KEY = 'sq-web-tour';

interface TourPack { version: number; name: string; files: Array<{ path: string; base64: string }> }

function bytes(base64: string): Uint8Array {
  const s = atob(base64); const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function stored(): string | null {
  try { return localStorage.getItem(TOUR_KEY); } catch { return null; }
}

/** Imports a fresh copy of the tour and returns its project id. */
export async function createTour(how: 'first-visit' | 'button', api = import.meta.env.VITE_SQ_WEB_API || '/api'): Promise<string> {
  const r = await fetch(`${api}/tour`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`The tour could not be loaded (${r.status})`);
  const pack = (await r.json()) as TourPack;
  if (pack.version !== 1 || !Array.isArray(pack.files)) throw new Error('The tour could not be read');
  const { projectId } = await importFilesTruthProject(pack.files.map(f => ({ path: f.path, content: bytes(f.base64) })), pack.name);
  try { localStorage.setItem(TOUR_KEY, projectId); } catch { /* private mode: the tour may be offered again */ }
  trackDemo('Tour opened', { how });
  void offerTourSnapshot(projectId);
  return projectId;
}

let firstVisit: Promise<string | null> | null = null;
/** A first visit to the demo (no projects, no tour yet): the new tour's id. Otherwise null, and nothing changes.
 *  One check per page load, shared by every caller (StrictMode runs the page's effect twice: one tour, not two). */
export function tourForFirstVisit(): Promise<string | null> {
  return firstVisit ??= (async () => {
    if (!isWebDemo() || stored() || (await db.projects.count()) > 0) return null;
    return createTour('first-visit');
  })();
}

/** "Open the tour": the tour project if it is still there, else a fresh copy. */
export async function openTour(): Promise<string> {
  const id = stored();
  if (id && (await db.projects.get(id))) { trackDemo('Tour opened', { how: 'reopen' }); return id; }
  return createTour('button');
}
