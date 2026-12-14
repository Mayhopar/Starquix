/**
 * Project tabs in the desktop app (owner 2026-12-13, docs/plans/2026-12-13-project-tabs-ledger.md). Each open project is
 * its own page, kept running while hidden, so its agents keep working on Home and in other tabs. Main holds the tab
 * list (desktop/src/tabs.mjs) and sends it to every page; every page draws the same strip from it.
 * Absent (null) in the browser and the web demo: Home and a project share one page there, as before.
 */
import { useSyncExternalStore } from 'react';
import { db } from '@/db';

export interface ProjectTab { id: string; name: string; working: boolean }
export interface TabsState { tabs: ProjectTab[]; active: string | null }
interface TabsApi {
  /** The project this page shows as a tab; null on Home. */
  id: string | null;
  state(): Promise<TabsState>;
  onState(callback: (state: TabsState) => void): () => void;
  open(id: string, name?: string): Promise<void>;
  activate(id: string): Promise<void>;
  close(id: string): Promise<void>;
  home(): Promise<void>;
  /** A tab's own name or working state; Home names a project's tab with `id` (a rename). */
  report(info: { id?: string; name?: string; working?: boolean }): void;
}

export const desktopTabs = (): TabsApi | null =>
  (globalThis as { sqDesktop?: { tabs?: TabsApi } }).sqDesktop?.tabs ?? null;

const EMPTY: TabsState = { tabs: [], active: null };
let current: TabsState = EMPTY;
let started = false;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  const api = desktopTabs();
  if (api && !started) {
    started = true;
    const set = (state: TabsState) => { current = state; for (const l of listeners) l(); };
    api.onState(set);
    void api.state().then(set, error => console.error('[tabs]', error));
  }
  return () => { listeners.delete(listener); };
}

/** The open project tabs and the active one (null = Home); empty outside the desktop app. */
export function useTabs(): TabsState {
  return useSyncExternalStore(subscribe, () => current, () => EMPTY);
}

/** Only the active tab (null = Home): no render when a tab's name or working state changes. */
export function useActiveTab(): string | null {
  return useSyncExternalStore(subscribe, () => current.active, () => null);
}

/** Opens project `id` in its tab (made if it has none). Its name comes from the projects list when not given. */
export async function openProjectTab(id: string, name?: string): Promise<void> {
  await desktopTabs()?.open(id, name ?? (await db.projects.get(id))?.name);
}
