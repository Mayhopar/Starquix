/**
 * Web demo: while a fresh tour (webTour.ts) boots for the first time, the canvas shows a static snapshot of its page
 * (starquix-cloud web-demo scripts/build-tour-snapshot.mjs, served at {api}/tour-snapshot/), so the visitor reads the
 * first lesson instead of waiting on a checklist. Read-only, a picture: editing starts when the real canvas is ready.
 *
 * Only for a tour created in this page load and only until its first boot ends: after that the visitor may have edited
 * it, and the snapshot would show the old page. Optional and self-contained: removing this file, WebTourSnapshot.tsx,
 * and their one call each in webTour.ts and BootCoverOverlay.tsx removes the feature.
 */
import { useSyncExternalStore } from 'react';

const api = () => import.meta.env.VITE_SQ_WEB_API || '/api';

let fresh: { projectId: string; routes: Set<string>; base: string } | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

/** A fresh tour (or sample) was created: fetch which pages have a snapshot. Never throws; without a snapshot nothing
 *  changes. */
export async function offerTourSnapshot(projectId: string, pack: 'tour' | 'sample' = 'tour'): Promise<void> {
  const base = `${api()}/${pack}-snapshot`;
  try {
    const r = await fetch(`${base}/pages.json`, { cache: 'no-cache' });
    if (!r.ok || !r.headers.get('content-type')?.includes('json')) return;
    const routes = (await r.json()) as unknown;
    if (!Array.isArray(routes)) return;
    fresh = { projectId, base, routes: new Set(routes.filter((x): x is string => typeof x === 'string')) };
    emit();
  } catch { /* no snapshot: the plain boot checklist */ }
}

/** The first boot is over (the canvas is live): the snapshot is not shown again. */
export function endTourSnapshot(projectId: string): void {
  if (fresh?.projectId !== projectId) return;
  fresh = null;
  emit();
}

/** The snapshot URL of this project's page, or null (not the fresh tour, page without a snapshot, or over). */
export function tourSnapshotUrl(projectId: string | null, pagePath: string | null | undefined): string | null {
  if (!fresh || !projectId || fresh.projectId !== projectId) return null;
  const route = `/${(pagePath ?? '/').replace(/^\/+|\/+$/g, '')}`;
  if (!fresh.routes.has(route)) return null;
  return `${fresh.base}${route === '/' ? '/' : `${route}/`}`;
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function useTourSnapshotUrl(projectId: string | null, pagePath: string | null | undefined): string | null {
  useSyncExternalStore(subscribe, () => fresh);
  return tourSnapshotUrl(projectId, pagePath);
}
