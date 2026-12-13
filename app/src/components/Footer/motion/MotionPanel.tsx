/**
 * Motion tab panel: the selected element's entrance animation (design: docs/plans/2026-12-13-motion-tab-design.md).
 * Writes through the class store like the Classes tab (one undo step); previews in every canvas frame through
 * MOTION_PREVIEW (forwarded by ViewportFrame), so Play works before the project's CSS has the new classes.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Button, Field, Labeled, SegmentedControl, type SelectOption } from '@/components/ui';
import { PlayIcon } from '@/assets/icons';
import { useSelectedElement, useSelectionContext, useScannedElements } from '@/context/SelectionContext';
import { useClassStore, useElementClasses } from '@/context/ClassStoreContext';
import { useTool } from '@/context/ToolContext';
import { useProjectId } from '@/store/hooks';
import { findLocalProjectEntry, PROJECT_NOT_READY } from '@/utils/localMode';
import { localFetch } from '@/utils/sqLocalBase';
import { selectOptionsFor } from '@/utils/selectOptions';
import {
  readMotion, writeMotion, previewKeyframe, motionNotes, MOTION_DEFAULTS,
  type MotionState, type MotionTrigger, type SlideDir, type MotionEase,
} from './motionClasses';

const TRIGGERS = [
  { value: 'none', label: 'None' },
  { value: 'load', label: 'Page load' },
  { value: 'scroll', label: 'Scroll into view' },
];
const OFF = 'off';
const FADES = [OFF, '0', '25', '50', '75'];
const SLIDE_DIRS: { value: SlideDir | typeof OFF; label: string }[] = [
  { value: OFF, label: 'Off' }, { value: 'bottom', label: 'From below' }, { value: 'top', label: 'From above' },
  { value: 'left', label: 'From left' }, { value: 'right', label: 'From right' },
];
// Tailwind spacing keys; '' = the plugin's default, 100% of the element.
const DISTANCES = ['2', '4', '6', '8', '12', '16', '24', ''];
const ZOOMS = [OFF, '0', '50', '75', '90', '95', '105', '110', '125', '150'];
const BLURS = [OFF, '4', '8', '12', '16', '24'];
const DURATIONS = ['150', '200', '300', '500', '700', '1000'];
const DELAYS = ['0', '75', '100', '150', '200', '300', '500', '700', '1000'];
const EASES: { value: MotionEase; label: string }[] = [
  { value: 'out', label: 'Ease out' }, { value: 'in-out', label: 'Ease in-out' }, { value: 'in', label: 'Ease in' }, { value: 'linear', label: 'Linear' },
];

/** Options for a value list, keeping a value an agent or a person wrote by hand that the list lacks. */
function options(values: string[], current: string, label: (v: string) => string): SelectOption[] {
  const all = values.includes(current) ? values : [...values, current];
  return all.map(v => ({ value: v, label: v === OFF ? 'Off' : label(v) }));
}
const distanceLabel = (k: string) => (k ? `${Number(k) * 4 || k}px` : '100%');

type SetupProblem = { error: string; manual: string | null };
/** One setup call per project per session; the route itself is idempotent. */
const setups = new Map<string, Promise<SetupProblem | null>>();
function ensureMotionSetup(projectId: string): Promise<SetupProblem | null> {
  const cached = setups.get(projectId);
  if (cached) return cached;
  const entry = findLocalProjectEntry(projectId);
  if (!entry) return Promise.resolve({ error: PROJECT_NOT_READY, manual: null });
  const run = localFetch('/__sq/local/motion-setup', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: entry.path }),
  }).then(async (res) => {
    if (res.ok) return null;
    const body = (await res.json().catch(() => ({}))) as { error?: string; manual?: string | null };
    return { error: body.error || `Adding animations failed (${res.status}).`, manual: body.manual ?? null };
  }, (e: unknown) => ({ error: e instanceof Error ? e.message : String(e), manual: null }));
  // A refusal or a failure is asked again next time (the user may have fixed the config); success is kept.
  setups.set(projectId, run.then((problem) => { if (problem) setups.delete(projectId); return problem; }));
  return setups.get(projectId)!;
}

function postPreview(payload: Record<string, unknown>) {
  window.postMessage({ type: 'SYNC_MOTION_PREVIEW', payload }, '*');
}

export function MotionPanel() {
  const { key, classes: selectedClasses } = useSelectedElement();
  const { select } = useSelectionContext();
  const { scannedElements, scannedByKey } = useScannedElements();
  const { setClasses, getStoredClasses } = useClassStore();
  const { setPreview } = useTool();
  const projectId = useProjectId();
  const storeClasses = useElementClasses(key);
  // `??`: an entry holding '' is the user's deliberate empty class list (DesignBar.fullClasses).
  const classes = storeClasses ?? scannedByKey.get(key ?? '')?.classes ?? selectedClasses ?? '';
  const { state, custom } = readMotion(classes);
  const notes = motionNotes(classes);
  const [problem, setProblem] = useState<SetupProblem | null>(null);
  const [progress, setProgress] = useState(100);

  // A new selection starts at the end state with no preview running.
  useEffect(() => {
    setProblem(null);
    setProgress(100);
    return () => { if (key) postPreview({ key, action: 'stop' }); };
  }, [key]);

  const play = useCallback((next: MotionState) => {
    if (!key) return;
    setProgress(100);
    postPreview(next.trigger === 'none' ? { key, action: 'stop' } : { key, action: 'play', ...previewKeyframe(next) });
  }, [key]);

  const apply = useCallback(async (next: MotionState) => {
    if (!key) return;
    if (next.trigger !== 'none') {
      const refused = projectId ? await ensureMotionSetup(projectId) : { error: PROJECT_NOT_READY, manual: null };
      setProblem(refused);
      if (refused) return;
    }
    // The merge base at write time, never the render's (a quick second change must not drop the first).
    const fresh = getStoredClasses(key) ?? scannedByKey.get(key)?.classes ?? selectedClasses ?? '';
    void setClasses(key, writeMotion(fresh, next));
    play(next);
  }, [key, projectId, getStoredClasses, scannedByKey, selectedClasses, setClasses, play]);

  const set = (patch: Partial<MotionState>) => void apply({ ...state, ...patch });

  if (!key) {
    const animated = scannedElements.filter(e => readMotion(e.classes).state.trigger !== 'none' || readMotion(e.classes).custom.length);
    return (
      <div data-testid="motion-panel" className="flex flex-col gap-1 p-1 max-w-[480px]">
        <span className="text-xs text-text-secondary px-1">
          {animated.length ? 'Animated on this page. Select one, or any element, to change its entrance.' : 'Select an element to give it an entrance animation.'}
        </span>
        {animated.slice(0, 8).map(e => (
          <Button key={e.key} variant="ghost" size="sm" className="justify-start"
            label={`<${e.tagName.toLowerCase()}> ${e.classes.split(/\s+/).filter(t => /animate|^\[animation/.test(t)).join(' ')}`}
            onClick={() => select(e.key, selectOptionsFor(e))} />
        ))}
      </div>
    );
  }

  if (custom.length) {
    return (
      <div data-testid="motion-panel" className="flex items-center gap-2 p-1 max-w-[640px]">
        <span className="text-xs text-text-secondary truncate" title={custom.join(' ')}>Custom, from code: {custom.join(' ')}</span>
        <Button variant="outline" size="sm" label="Open preview" icon={<PlayIcon className="w-4 h-4" />} onClick={() => setPreview(true)} />
      </div>
    );
  }

  const on = state.trigger !== 'none';
  const load = state.trigger === 'load';
  return (
    <div data-testid="motion-panel" className="flex flex-col gap-2 p-1">
      <div className="flex items-end gap-2">
        <Labeled label="Entrance">
          <SegmentedControl options={TRIGGERS} value={state.trigger}
            onChange={v => set(v !== 'none' && !on ? { ...MOTION_DEFAULTS, trigger: v as MotionTrigger } : { trigger: v as MotionTrigger })} />
        </Labeled>
        {on && (<>
          <Labeled label="Fade from">
            <Field as="select" aria-label="Fade from" value={state.fade === null ? OFF : String(state.fade)}
              options={options(FADES, state.fade === null ? OFF : String(state.fade), v => `${v}%`)}
              onChange={v => set({ fade: v === OFF ? null : Number(v) })} />
          </Labeled>
          <Labeled label="Slide">
            <div className="flex gap-1">
              <Field as="select" aria-label="Slide direction" value={state.slide?.dir ?? OFF} options={SLIDE_DIRS}
                onChange={v => set({ slide: v === OFF ? null : { dir: v as SlideDir, distance: state.slide?.distance ?? '6' } })} />
              {state.slide && (
                <Field as="select" aria-label="Slide distance" value={state.slide.distance}
                  options={options(DISTANCES, state.slide.distance, distanceLabel)}
                  onChange={v => set({ slide: { dir: state.slide!.dir, distance: v } })} />
              )}
            </div>
          </Labeled>
          <Labeled label="Zoom from">
            <Field as="select" aria-label="Zoom from" value={state.zoom === null ? OFF : String(state.zoom)}
              options={options(ZOOMS, state.zoom === null ? OFF : String(state.zoom), v => `${v}%`)}
              onChange={v => set({ zoom: v === OFF ? null : Number(v) })} />
          </Labeled>
          <Labeled label="Blur from">
            <Field as="select" aria-label="Blur from" value={state.blur === null ? OFF : String(state.blur)}
              options={options(BLURS, state.blur === null ? OFF : String(state.blur), v => `${v}px`)}
              onChange={v => set({ blur: v === OFF ? null : Number(v) })} />
          </Labeled>
        </>)}
      </div>
      {on && (
        <div className="flex items-end gap-2">
          {load && (<>
            <Labeled label="Duration">
              <Field as="select" aria-label="Duration" value={String(state.duration)}
                options={options(DURATIONS, String(state.duration), v => `${v} ms`)} onChange={v => set({ duration: Number(v) })} />
            </Labeled>
            <Labeled label="Delay">
              <Field as="select" aria-label="Delay" value={String(state.delay)}
                options={options(DELAYS, String(state.delay), v => `${v} ms`)} onChange={v => set({ delay: Number(v) })} />
            </Labeled>
          </>)}
          <Labeled label="Easing">
            <Field as="select" aria-label="Easing" value={state.ease} options={EASES} onChange={v => set({ ease: v as MotionEase })} />
          </Labeled>
          <Button variant="outline" size="md" label="Play" icon={<PlayIcon className="w-4 h-4" />} onClick={() => play(state)} />
          <Labeled label="Start → end">
            <input type="range" min={0} max={100} value={progress} aria-label="Scrub from start to end" className="w-32 h-7 accent-accent"
              onChange={e => { const p = Number(e.target.value); setProgress(p); postPreview({ key, action: 'seek', progress: p / 100, ...previewKeyframe(state) }); }} />
          </Labeled>
        </div>
      )}
      {on && !load && <span className="text-xs text-text-secondary px-1">Scrolling sets the timing: the element finishes as it fully enters the screen.</span>}
      {on && notes.ownTransform && <span className="text-xs text-text-secondary px-1">This element has its own transform, so slide and zoom start a little off.</span>}
      {on && notes.transition && <span className="text-xs text-text-secondary px-1">Duration, delay and easing also time this element&apos;s transitions.</span>}
      {problem && (
        <div className="flex items-start gap-2 px-1 max-w-[640px]">
          <span className="text-xs text-error">{problem.error}</span>
          {problem.manual && (
            <Button variant="outline" size="sm" label="Copy lines" onClick={() => { void navigator.clipboard?.writeText(problem.manual!); }} />
          )}
        </div>
      )}
    </div>
  );
}
