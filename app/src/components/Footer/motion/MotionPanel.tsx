/**
 * Motion tab panel: the selected element's entrance animation (design: docs/plans/2026-12-13-motion-tab-design.md).
 * Writes through the class store like the Classes tab (one undo step); previews in every canvas frame through
 * MOTION_PREVIEW (forwarded by ViewportFrame), so Play works before the project's CSS has the new classes.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Button, Field, Labeled, SegmentedControl, type SelectOption } from '@/components/ui';
import { PlayIcon } from '@/assets/icons';
import { useSelectedElement, useSelectionContext, useScannedElements } from '@/context/SelectionContext';
import { useClassStore, useElementClasses } from '@/context/ClassStoreContext';
import { useTool } from '@/context/ToolContext';
import { useProjectId } from '@/store/hooks';
import { findLocalProjectEntry, PROJECT_NOT_READY } from '@/utils/localMode';
import { localFetch } from '@/utils/sqLocalBase';
import { selectOptionsFor } from '@/utils/selectOptions';
import { DURATION_SCALE } from '@/core/classes/vocabulary';
import {
  readMotion, writeMotion, previewKeyframe, motionNotes, MOTION_DEFAULTS,
  type MotionState, type MotionTrigger, type SlideDir, type MotionEase,
} from './motionClasses';
import type { MotionPreviewMessage } from '@/bridge/types';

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
const DELAYS = [...DURATION_SCALE.values()];
const DURATIONS = DELAYS.filter(v => Number(v) >= 150);
const EASES: { value: MotionEase; label: string }[] = [
  { value: 'out', label: 'Ease out' }, { value: 'in-out', label: 'Ease in-out' }, { value: 'in', label: 'Ease in' }, { value: 'linear', label: 'Linear' },
];

/** Options for a value list, keeping a value an agent or a person wrote by hand that the list lacks. */
function options(values: string[], current: string, label: (v: string) => string): SelectOption[] {
  const all = values.includes(current) ? values : [...values, current];
  return all.map(v => ({ value: v, label: v === OFF ? 'Off' : label(v) }));
}
const distanceLabel = (k: string) => (k ? `${Number(k) * 4 || k}px` : '100%');
const percent = (v: string) => `${v}%`;
const ms = (v: string) => `${v} ms`;
const NOTE = 'text-xs text-text-secondary px-1';

/** A labelled select over a nullable number (null = Off). */
function pick(label: string, values: string[], value: number | null, unit: (v: string) => string, onChange: (v: number | null) => void) {
  const current = value === null ? OFF : String(value);
  return (
    <Labeled label={label}>
      <Field as="select" aria-label={label} value={current} options={options(values, current, unit)}
        onChange={v => onChange(v === OFF ? null : Number(v))} />
    </Labeled>
  );
}

type SetupProblem = { error: string; manual: string | null };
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

function postPreview(payload: MotionPreviewMessage['payload']) {
  window.postMessage({ type: 'SYNC_MOTION_PREVIEW', payload }, '*');
}

export const MotionPanel = React.memo(function MotionPanel() {
  const { key, classes: selectedClasses } = useSelectedElement();
  const { select } = useSelectionContext();
  const { scannedElements, scannedByKey } = useScannedElements();
  const { setClasses, getStoredClasses } = useClassStore();
  const { setPreview } = useTool();
  const projectId = useProjectId();
  const storeClasses = useElementClasses(key);
  const scanned = scannedByKey.get(key ?? '')?.classes ?? selectedClasses ?? '';
  // `??`: an entry holding '' is the user's deliberate empty class list (DesignBar.fullClasses).
  const classes = storeClasses ?? scanned;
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

  const animated = useMemo(() => scannedElements.filter((e) => {
    const m = readMotion(e.classes);
    return m.state.trigger !== 'none' || m.custom.length > 0;
  }), [scannedElements]);

  const play = (next: MotionState) => {
    if (!key) return;
    setProgress(100);
    postPreview(next.trigger === 'none' ? { key, action: 'stop' } : { key, action: 'play', ...previewKeyframe(next) });
  };

  const apply = async (next: MotionState) => {
    if (!key) return;
    const on = next.trigger !== 'none';
    // A refusal writes nothing. The config edit comes after the class write: it restarts the site's server, and a
    // class write in flight during that restart is lost.
    const refused = on ? await motionSetup(projectId, true) : null;
    setProblem(refused);
    if (refused) return;
    // The merge base at write time, never the render's (a quick second change must not drop the first).
    const written = setClasses(key, writeMotion(getStoredClasses(key) ?? scanned, next));
    play(next);
    if (on && await written) setProblem(await motionSetup(projectId, false));
  };

  const set = (patch: Partial<MotionState>) => void apply({ ...state, ...patch });

  if (!key) {
    return (
      <div data-testid="motion-panel" className="flex flex-col gap-1 p-1 max-w-[480px]">
        <span className={NOTE}>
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
          {pick('Fade from', FADES, state.fade, percent, fade => set({ fade }))}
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
          {pick('Zoom from', ZOOMS, state.zoom, percent, zoom => set({ zoom }))}
          {pick('Blur from', BLURS, state.blur, v => `${v}px`, blur => set({ blur }))}
        </>)}
      </div>
      {on && (<>
        <div className="flex items-end gap-2">
          {load && (<>
            {pick('Duration', DURATIONS, state.duration, ms, duration => set({ duration: duration ?? MOTION_DEFAULTS.duration }))}
            {pick('Delay', DELAYS, state.delay, ms, delay => set({ delay: delay ?? 0 }))}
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
        {!load && <span className={NOTE}>Scrolling sets the timing: the element finishes as it fully enters the screen.</span>}
        {notes.ownTransform && <span className={NOTE}>This element has its own transform, so slide and zoom start a little off.</span>}
        {notes.transition && <span className={NOTE}>Duration, delay and easing also time this element&apos;s transitions.</span>}
      </>)}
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
});
