/**
 * Motion editing shared by the right panel's Animations section and the footer timeline
 * (design: docs/plans/2026-12-13-motion-tab-design.md). Writes go through the class store like the Classes tab
 * (one undo step); previews go to every canvas frame through MOTION_PREVIEW (forwarded by ViewportFrame).
 */
import { useEffect, useState } from 'react';
import { useSelectedElement, useScannedElements } from '@/context/SelectionContext';
import { useClassStore, useElementClasses } from '@/context/ClassStoreContext';
import { useProjectId } from '@/store/hooks';
import { findLocalProjectEntry, PROJECT_NOT_READY } from '@/utils/localMode';
import { localFetch } from '@/utils/sqLocalBase';
import type { MotionPreviewMessage } from '@/bridge/types';
import { readMotion, writeMotion, previewKeyframe, motionNotes, type MotionState } from './motionClasses';

export type SetupProblem = { error: string; manual: string | null };

/** Projects whose setup succeeded this session; the route itself is idempotent. */
const ready = new Set<string>();

/** The setup route. A dry run checks only; a refusal is asked again next time (the user may have fixed the config). */
async function motionSetup(projectId: string | null, dryRun: boolean): Promise<SetupProblem | null> {
  if (projectId && ready.has(projectId)) return null;
  const entry = projectId ? findLocalProjectEntry(projectId) : null;
  if (!projectId || !entry) return { error: PROJECT_NOT_READY, manual: null };
  try {
    const res = await localFetch('/__sq/local/motion-setup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: entry.path, dryRun }),
    });
    if (res.ok) { if (!dryRun) ready.add(projectId); return null; }
    const body = (await res.json().catch(() => ({}))) as { error?: string; manual?: string | null };
    return { error: body.error || `Adding animations failed (${res.status}).`, manual: body.manual ?? null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), manual: null };
  }
}

export function postPreview(payload: MotionPreviewMessage['payload']) {
  window.postMessage({ type: 'SYNC_MOTION_PREVIEW', payload }, '*');
}

/** Plays `state` on the element, or stops its preview when the state has no entrance. */
export function playMotion(key: string, state: MotionState) {
  postPreview(state.trigger === 'none' ? { key, action: 'stop' } : { key, action: 'play', ...previewKeyframe(state) });
}

/**
 * Writes an element's motion. A refusal writes nothing. The config edit comes after the class write: it restarts
 * the site's server, and a class write in flight during that restart is lost. `onWrite` runs as the write starts.
 */
export function useMotionWriter() {
  const { setClasses, getStoredClasses } = useClassStore();
  const { scannedByKey } = useScannedElements();
  const projectId = useProjectId();
  return async (key: string, fallback: string, next: MotionState, onWrite?: () => void): Promise<SetupProblem | null> => {
    const on = next.trigger !== 'none';
    const refused = on ? await motionSetup(projectId, true) : null;
    if (refused) return refused;
    // The merge base at write time, never the render's (a quick second change must not drop the first).
    const written = setClasses(key, writeMotion(getStoredClasses(key) ?? scannedByKey.get(key)?.classes ?? fallback, next));
    onWrite?.();
    return on && await written ? motionSetup(projectId, false) : null;
  };
}

/** The selected element's motion, its setup problem, and the actions on it. */
export function useSelectedMotion() {
  const { key, classes: selectedClasses } = useSelectedElement();
  const { scannedByKey } = useScannedElements();
  const storeClasses = useElementClasses(key);
  const scanned = scannedByKey.get(key ?? '')?.classes ?? selectedClasses ?? '';
  // `??`: an entry holding '' is the user's deliberate empty class list (DesignBar.fullClasses).
  const classes = storeClasses ?? scanned;
  const { state, custom } = readMotion(classes);
  const [problem, setProblem] = useState<SetupProblem | null>(null);
  const write = useMotionWriter();

  // A new selection starts at the end state with no preview running.
  useEffect(() => {
    setProblem(null);
    return () => { if (key) postPreview({ key, action: 'stop' }); };
  }, [key]);

  const apply = async (next: MotionState) => {
    if (!key) return;
    setProblem(await write(key, scanned, next, () => playMotion(key, next)));
  };
  return {
    key, classes, state, custom, problem, notes: motionNotes(classes), apply,
    set: (patch: Partial<MotionState>) => void apply({ ...state, ...patch }),
    play: () => { if (key) playMotion(key, state); },
  };
}
