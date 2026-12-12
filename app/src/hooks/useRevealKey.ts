import { useCallback } from 'react';
import { normalizeLocalRoute } from '@/components/Canvas/previewSrc';
import { useScannedElementsRef, useSelectionContext } from '@/context/SelectionContext';
import { useLocalProjectPath } from '@/hooks/useLocalProjectPath';
import { requestPageView } from '@/services/localComponentView';
import { useEditorDoc, useSessionDispatch } from '@/store/hooks';
import { selectAllPages } from '@/store/selectors';
import { fetchComponentUsages } from '@/utils/imageUpload';
import { usagePagesOf } from '@/utils/localMode';
import { getLocalScannedRoute, subscribeLocalScan } from '@/utils/localPageSync';
import { selectOptionsFor } from '@/utils/selectOptions';

const PAGE_WAIT_MS = 15_000;
const sameRoute = (a: string | null, b: string) => a !== null && normalizeLocalRoute(a) === normalizeLocalRoute(b);

/** Resolves when the canvas has scanned `route` (false after the wait). */
export function onRoute(route: string): Promise<boolean> {
  if (sameRoute(getLocalScannedRoute(), route)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const off = subscribeLocalScan(() => { if (sameRoute(getLocalScannedRoute(), route)) { clearTimeout(timer); off(); resolve(true); } });
    const timer = setTimeout(() => { off(); resolve(false); }, PAGE_WAIT_MS);
  });
}

/** Select `key` as a Layers click does and bring it into view, once the canvas scan has it. False when it never shows. */
export function useRevealScanned(): (key: string) => Promise<boolean> {
  const { select } = useSelectionContext();
  const { scannedByKeyRef } = useScannedElementsRef();
  return useCallback(async (key: string) => {
    // A page just opened: its scan may reach the editor a moment after the canvas.
    for (let k = 0; k < 10 && !scannedByKeyRef.current.get(key); k++) await new Promise((r) => setTimeout(r, 100));
    const element = scannedByKeyRef.current.get(key);
    if (!element) return false;
    select(key, selectOptionsFor(element));
    if (element.rect) window.dispatchEvent(new CustomEvent('sq:canvas-reveal', { detail: { top: element.rect.top } }));
    return true;
  }, [select, scannedByKeyRef]);
}

/** Reveal `key` on the open page, else on the first page that renders `file` and shows it. False when none does.
 *  Reads pages when called: subscribing would re-render its host on every page-tree change. */
export function useRevealKey(): (key: string, file: string) => Promise<boolean> {
  const doc = useEditorDoc();
  const dispatch = useSessionDispatch();
  const localPath = useLocalProjectPath();
  const reveal = useRevealScanned();
  const { scannedByKeyRef } = useScannedElementsRef();
  return useCallback(async (key: string, file: string) => {
    if (scannedByKeyRef.current.has(key)) return reveal(key);
    const body = localPath ? await fetchComponentUsages(localPath, file).catch(() => null) : null;
    for (const page of body ? usagePagesOf(body, selectAllPages(doc)) : []) {
      if (sameRoute(getLocalScannedRoute(), page.name)) continue; // the open page: already looked
      requestPageView(); // leaves a component view or Assets, even when the target is the page it came from
      dispatch({ type: 'SET_CURRENT_PAGE', pageId: page.id });
      if (await onRoute(page.name) && await reveal(key)) return true;
    }
    return false;
  }, [doc, dispatch, localPath, reveal, scannedByKeyRef]);
}
