/**
 * A component insert's stand-in on the canvas (2026-12-03). The insert reaches the canvas only after its writes and
 * the server's render: a few hundred ms in the desktop app, seconds in the web demo, where each of the insert's
 * sequential calls is a round trip to Cloudflare. Meanwhile the canvas shows where it lands: a loading block of a
 * fixed height with "Adding <name>…" (bridge: dom-updates.ts handleShowInsertPlaceholder). Not the component's
 * look or size: those are known only once the server renders it.
 *
 * Shown only after SHOW_AFTER_MS, so a fast insert never flashes it. Cleared by the first scan holding more elements
 * than the gesture's (the component arrived), by a failed insert, or after GIVE_UP_MS (files are truth: no scan
 * brought it, stop pretending).
 */
import type { ScannedElement } from '@/context/SelectionContext';
import type { SourceLocation, ShowInsertPlaceholderPayload } from '@/bridge/types';
import { resolveInsertTarget, resolvePageFileAnchor } from '@/utils/localStructural';
import { getLocalAdmittedScanSize, subscribeLocalScan } from '@/utils/localPageSync';

export const SHOW_AFTER_MS = 400; // a local insert (desktop, dev) lands in ~300–400 ms: no flash
export const GIVE_UP_MS = 60000; // a backstop only (failures clear at once): Logos copies many assets, ~15 s in the demo

type Anchor = Pick<ShowInsertPlaceholderPayload, 'key' | 'position'>;

export const sameLoc = (a?: SourceLocation, b?: SourceLocation): boolean =>
  !!a && !!b && a.file === b.file && a.line === b.line && a.column === b.column;

/**
 * Where on the canvas the insert lands: the same target the insert resolves (resolveInsertTarget), as a scanned key.
 * A page-body append (a page of component tags) lands after the last component the page places; on an empty page,
 * at the end of the page (key null). Null: no target (the insert refuses anyway).
 */
export function placeholderAnchor(selection: ScannedElement | null, scanned: ScannedElement[], pageFile: string | null): Anchor | null {
  const anchor = resolvePageFileAnchor(selection, scanned, pageFile);
  const target = resolveInsertTarget(anchor, scanned, pageFile);
  if ('error' in target) return null;
  if ('pageBody' in target) {
    const byKey = new Map(scanned.map((e) => [e.key, e]));
    // A component's root: placed by the page, and its parent is not part of the same placement.
    const placed = scanned.filter((e) => e.usageLocation?.file === pageFile
      && !sameLoc(e.parentKey ? byKey.get(e.parentKey)?.usageLocation : undefined, e.usageLocation));
    if (placed.length === 0) return { key: null, position: 'inside-end' };
    const last = placed.reduce((a, b) => {
      const la = a.usageLocation!, lb = b.usageLocation!;
      return lb.line > la.line || (lb.line === la.line && lb.column > la.column) ? b : a;
    });
    return { key: last.key, position: 'after' };
  }
  const el = anchor && sameLoc(anchor.sourceLocation, target.loc)
    ? anchor
    : scanned.find((e) => sameLoc(e.sourceLocation, target.loc));
  return el ? { key: el.key, position: target.position } : null;
}

let nextId = 0;

/**
 * Starts the placeholder for an insert about to run; call the result once with whether the insert was saved.
 * `scanned` is the gesture's scan (the insert's own snapshot).
 */
export function beginInsertPlaceholder(label: string, selection: ScannedElement | null,
  scanned: ScannedElement[], pageFile: string | null): (saved: boolean) => void {
  // No canvas to show it on (the AI tools' and inserts' node tests): nothing, not a timer that outlives them.
  if (typeof window === 'undefined') return () => {};
  const anchor = placeholderAnchor(selection, scanned, pageFile);
  if (!anchor) return () => {};
  const id = `sq-insert-${++nextId}`;
  // The timers outlive the insert call: a test file's window can be gone by the time they fire.
  const post = (type: string, payload: unknown): void => globalThis.window?.postMessage({ type, payload }, '*');
  let shown = false; let done = false; let saved = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    clearTimeout(showTimer); clearTimeout(giveUpTimer); unsubscribe();
    if (shown) post('SYNC_CLEAR_INSERT_PLACEHOLDER', { id });
  };
  // "Arrived" = a scan bigger than the page before the gesture. The larger of the two counts: the gesture's list is
  // React state and can lag the last admitted scan, which would clear the placeholder the moment the insert is saved.
  const baseline = Math.max(scanned.length, getLocalAdmittedScanSize());
  // The scan the insert waits for may land before it returns: read the latest, not only new ones.
  const check = (): void => { if (saved && getLocalAdmittedScanSize() > baseline) finish(); };
  const showTimer = setTimeout(() => {
    shown = true;
    const payload: ShowInsertPlaceholderPayload = { id, ...anchor, label };
    post('SYNC_SHOW_INSERT_PLACEHOLDER', payload);
  }, SHOW_AFTER_MS);
  const giveUpTimer = setTimeout(finish, GIVE_UP_MS);
  const unsubscribe = subscribeLocalScan(check);
  return (ok) => { if (!ok) { finish(); return; } saved = true; check(); };
}
