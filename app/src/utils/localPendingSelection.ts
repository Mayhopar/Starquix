/**
 * task-133 Task 5: "select this element after the next scan" for local-mode
 * structural inserts.
 *
 * Mirrors ViewportFrame's pendingSelectRef precedent (sq:pending-select →
 * consumed in viewportMessages/scanning.ts) but lives at module level: the
 * setter runs in Editor's insert flow, not inside a ViewportFrame instance,
 * and the existing ref-based mechanism neither restricts matches to the exact
 * line nor clears when unmatched — both required here (carry-forward b).
 *
 * Semantics: ONE pending at a time; the first ELEMENTS_SCANNED whose keys
 * cover the inserted file consumes it — matched or not — so a component that
 * never surfaces its own key (no Astro.props spread → no data-sq-source on
 * its root) can't leave a sticky pending that later grabs an unrelated
 * element at that line. Scans of other surfaces leave it untouched.
 */
import { matchPredictedKey, predictSelectionKey } from './localStructural';
import type { SourceLocation } from '@/bridge';
import { getActiveSaveProjectGeneration, getActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { getLocalAcceptedSourceLocation, getLocalSurfaceGeneration, rendersSupersededSource } from './localPageSync';

export interface LocalPendingSelection {
  /** Project-relative file the insert landed in. */
  file: string;
  /** `file:line:` prefix from predictSelectionKey. */
  predicted: string;
  projectId?: string;
  projectGeneration?: number;
  surfaceGeneration?: number;
  sourceLocation?: SourceLocation;
  /** Several results, or two on one line: exactly these places, the first one the primary. */
  also?: readonly SourceLocation[];
  /** getSelectionEpoch() when the gesture began. */
  selectionEpoch?: number;
  /** An undo / redo: select exactly this key once the file rescans — or nothing (null). */
  exact?: string | null;
}

let pending: LocalPendingSelection | null = null;

// The user's newest selection wins (e2e A2 2026-11-10, log-proven: ⌘D's pending
// resolved after Escape + a click on another element, re-selected the copy, and
// Backspace deleted the copy). SelectionContext bumps this whenever the selected
// key changes; a gesture's pending applies only if nothing re-selected since it began.
let selectionEpoch = 0;
export function noteSelectionChanged(): void { selectionEpoch++; }
export function getSelectionEpoch(): number { return selectionEpoch; }

// SelectionContext's live key, for a structural undo step to carry the selection it started with (#18).
let readSelectedKey: () => string | null = () => null;
export function registerSelectedKeyReader(read: () => string | null): void { readSelectedKey = read; }
export function getSelectedKey(): string | null { return readSelectedKey(); }

/** ⌘Z / ⌘⇧Z rewrote `file`, and keys are positions: the selected one may now name another element (an undone
 *  ⌘D hands the copy's address to the next one). The next scan of the file selects exactly `key` — the selection
 *  the step started with — or nothing (#18). */
export function setLocalPendingRestore(file: string, key: string | null, sinceEpoch: number): void {
  const projectId = getActiveSaveProjectId();
  if (sinceEpoch === selectionEpoch && projectId) pending = { file, predicted: `${file}:`, exact: key, selectionEpoch: sinceEpoch,
    projectId, projectGeneration: getActiveSaveProjectGeneration(), surfaceGeneration: getLocalSurfaceGeneration() };
}

/** `sinceEpoch` = getSelectionEpoch() at the gesture's start: a gesture the user
 *  re-selected past sets nothing (and never clears a newer gesture's pending).
 *  `also`: every place to select, the first included; line and column must match. */
export function setLocalPendingSelection(file: string, insertedLine: number, sinceEpoch?: number, also?: readonly SourceLocation[]): void {
  if (sinceEpoch !== undefined && sinceEpoch !== selectionEpoch) return;
  const projectId = getActiveSaveProjectId();
  pending = { file, predicted: predictSelectionKey(file, insertedLine), ...(also ? { also } : {}), ...(sinceEpoch !== undefined ? { selectionEpoch: sinceEpoch } : {}), ...(projectId ? {
    projectId, projectGeneration: getActiveSaveProjectGeneration(), surfaceGeneration: getLocalSurfaceGeneration(),
    sourceLocation: getLocalAcceptedSourceLocation(projectId, file, insertedLine),
  } : {}) };
}

/** A pending the user re-selected past is gone: no reader can apply it. */
export function peekLocalPendingSelection(): LocalPendingSelection | null {
  if (pending?.selectionEpoch !== undefined && pending.selectionEpoch !== selectionEpoch) pending = null;
  return pending;
}

/** Resolves once no gesture's result is still waiting to be selected — at most
 *  2 s: a canvas that never refreshes must not hold the keyboard. */
export async function localSelectionSettled(): Promise<void> {
  const until = Date.now() + 2000;
  do await new Promise(resolve => setTimeout(resolve, 16)); while (peekLocalPendingSelection() && Date.now() < until);
}

export function clearLocalPendingSelection(): void {
  pending = null;
}

/**
 * Pure matcher for one scan. `consumed` = the scan covered `p.file` (caller
 * must then clear the pending, match or not). `key` = the fresh key at the
 * EXACT predicted line (never ±1 — carry-forward b), instance copies skipped.
 */
export function resolveLocalPendingMatch(
  p: LocalPendingSelection,
  freshKeys: string[]
): { key: string | null; consumed: boolean } {
  const covers = freshKeys.some((k) => k.startsWith(`${p.file}:`));
  if (!covers) return { key: null, consumed: false };
  if (p.exact !== undefined) return { key: p.exact !== null && freshKeys.includes(p.exact) ? p.exact : null, consumed: true };
  return { key: matchPredictedKey(p.predicted, freshKeys, { exactLineOnly: true }), consumed: true };
}

/** Where `place` stands by now, or null when it is gone. */
async function throughLaterEdits(projectId: string, place: SourceLocation, scanRevision: number): Promise<SourceLocation | null> {
  const { resolveProjectedSourceLocation } = await import('@/services/durableEdits/sourceIdentity');
  return resolveProjectedSourceLocation(projectId, place, place.sourceRevision, scanRevision).catch(() => null);
}

/** Resolve the accepted insertion through later edits, never through a
 * neighboring line. A component root may expose its page address as usage. */
export async function resolveOwnedLocalPendingMatch(p: LocalPendingSelection,
  elements: Array<{ key: string; sourceLocation?: SourceLocation; usageLocation?: SourceLocation }>,
  projectId: string | undefined, scanRevision: number): Promise<{ key: string | null; others?: string[]; consumed: boolean }> {
  if (p.projectId && (p.projectId !== projectId || p.projectGeneration !== getActiveSaveProjectGeneration() || p.surfaceGeneration !== getLocalSurfaceGeneration())) return { key: null, consumed: true };
  // The canvas still shows the file as it was before the gesture: its lines name other layers. The next scan answers.
  // (Nothing on it is current: a refresh may leave an old stamp on one element, as on a layout's body.)
  const shown = elements.flatMap(el => [el.sourceLocation, el.usageLocation]).filter(loc => loc?.file === p.file);
  if (shown.length && shown.every(loc => rendersSupersededSource(projectId, loc))) return { key: null, consumed: false };
  if (p.also) {
    if (!shown.length) return { key: null, consumed: false };
    const keys: string[] = [];
    for (const place of p.also) {
      const at = p.projectId && place.sourceVersion ? await throughLaterEdits(p.projectId, place, scanRevision) : place;
      const isAt = (loc?: SourceLocation) => !!at && !rendersSupersededSource(projectId, loc) && loc?.file === at.file && loc.line === at.line && loc.column === at.column;
      const own = elements.filter(el => !/#\d+$/.test(el.key));
      // A plain layer stands there itself; a component's outermost layer, the first with that tag, stands for it.
      const match = own.find(el => isAt(el.sourceLocation)) ?? own.find(el => isAt(el.usageLocation));
      if (match && !keys.includes(match.key)) keys.push(match.key);
    }
    // A page back at earlier bytes (⌥⌘K then ⌥⌘B): an old stamp left on one element reads as the newest again,
    // so a scan of the page in between is not all old. What was detached shows on the new page: wait for that.
    if (!keys.length && shown.some(loc => rendersSupersededSource(projectId, loc))) return { key: null, consumed: false };
    return { key: keys[0] ?? null, others: keys.slice(1), consumed: true };
  }
  // A page of components only has no key of its own: their tags show that the scan covers it.
  if (p.exact !== undefined && shown.length) return { key: elements.some(el => el.key === p.exact) ? p.exact : null, consumed: true };
  if (!p.sourceLocation || !p.projectId) {
    const byKey = resolveLocalPendingMatch(p, elements.map(el => el.key));
    if (byKey.key || !byKey.consumed || p.exact !== undefined) return byKey;
    // A plain file batch leaves no accepted point. A component's root has no key
    // in the page file: it answers by its usage tag, on the exact predicted line.
    const line = Number(/:(\d+):$/.exec(p.predicted)?.[1]);
    const usage = elements.find(el => !/#\d+$/.test(el.key) && el.usageLocation?.file === p.file && el.usageLocation.line === line);
    return { key: usage?.key ?? null, consumed: true };
  }
  const covers = elements.some(el => el.sourceLocation?.file === p.file || el.usageLocation?.file === p.file);
  if (!covers) return { key: null, consumed: false };
  try {
    const { resolveProjectedSourceLocation } = await import('@/services/durableEdits/sourceIdentity');
    const location = await resolveProjectedSourceLocation(p.projectId, p.sourceLocation, p.sourceLocation.sourceRevision, scanRevision);
    if (p.projectGeneration !== getActiveSaveProjectGeneration() || p.surfaceGeneration !== getLocalSurfaceGeneration()) return { key: null, consumed: true };
    const match = elements.find(el => !/#\d+$/.test(el.key) && [el.sourceLocation, el.usageLocation].some(loc =>
      loc?.file === location.file && loc.line === location.line && loc.column === location.column));
    return { key: match?.key ?? null, consumed: true };
  } catch { return { key: null, consumed: true }; }
}
