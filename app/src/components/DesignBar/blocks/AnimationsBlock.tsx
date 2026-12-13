/**
 * Animations section of the right panel, after Figma Motion's: "+" stacks Fade, Move, Scale and Blur on the
 * selected element's entrance; they share one trigger, duration, delay and easing because they compile to ONE
 * tailwindcss-animate animation (design: docs/plans/2026-12-13-motion-tab-design.md). The timeline lives in the
 * footer's Motion tab.
 */
import React, { useRef, useState } from 'react';
import { Row, Button, Field, Menu, MenuItem, type SelectOption } from '@/components/ui';
import {
  PlusIcon, MinusIcon, PlayIcon, OpacityIcon, ScaleIcon, BlurIcon, ArrowUpIcon, ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon,
} from '@/assets/icons';
import { useTool } from '@/context/ToolContext';
import { DURATION_SCALE } from '@/core/classes/vocabulary';
import { useSelectedMotion } from '@/components/Footer/motion/useMotion';
import { EASES, MOTION_DEFAULTS, type MotionState, type MotionTrigger, type SlideDir, type MotionEase } from '@/components/Footer/motion/motionClasses';

type Effect = 'fade' | 'move' | 'scale' | 'blur';
const EFFECTS: { id: Effect; name: string; icon: React.ReactNode; add: Partial<MotionState> }[] = [
  { id: 'fade', name: 'Fade', icon: <OpacityIcon className="w-4 h-4" />, add: { fade: 0 } },
  { id: 'move', name: 'Move', icon: <ArrowUpIcon className="w-4 h-4" />, add: { slide: MOTION_DEFAULTS.slide } },
  { id: 'scale', name: 'Scale', icon: <ScaleIcon className="w-4 h-4" />, add: { zoom: 95 } },
  { id: 'blur', name: 'Blur', icon: <BlurIcon className="w-4 h-4" />, add: { blur: 8 } },
];
const REMOVE: Record<Effect, Partial<MotionState>> = { fade: { fade: null }, move: { slide: null }, scale: { zoom: null }, blur: { blur: null } };
const has = (s: MotionState, e: Effect) => (e === 'fade' ? s.fade : e === 'move' ? s.slide : e === 'scale' ? s.zoom : s.blur) !== null;

const TRIGGERS: SelectOption[] = [{ value: 'load', label: 'On page load' }, { value: 'scroll', label: 'On scroll into view' }];
const DIRS: { value: SlideDir; label: string; icon: React.ReactNode }[] = [
  { value: 'bottom', label: 'Below', icon: <ArrowUpIcon className="w-4 h-4" /> },
  { value: 'top', label: 'Above', icon: <ArrowDownIcon className="w-4 h-4" /> },
  { value: 'left', label: 'Left', icon: <ArrowRightIcon className="w-4 h-4" /> },
  { value: 'right', label: 'Right', icon: <ArrowLeftIcon className="w-4 h-4" /> },
];
// Tailwind spacing keys; '' = the plugin's default, 100% of the element.
const DISTANCES = ['2', '4', '6', '8', '12', '16', '24', ''];
const distanceLabel = (k: string) => (k ? `${Number(k) * 4 || k}px` : '100%');
const DELAYS = [...DURATION_SCALE.values()];
const DURATIONS = DELAYS.filter(v => Number(v) >= 150);
const EASE_OPTIONS: SelectOption[] = (Object.keys(EASES) as MotionEase[]).map(e => ({ value: e, label: EASES[e].label }));

/** Options for a value list, keeping a value an agent or a person wrote by hand that the list lacks. */
function options(values: string[], current: string, label: (v: string) => string): SelectOption[] {
  return (values.includes(current) ? values : [...values, current]).map(v => ({ value: v, label: label(v) }));
}
const LABEL = 'text-xs text-text-secondary w-14 shrink-0';
const NOTE = 'text-xs text-text-secondary';

export function AnimationsSection() {
  const m = useSelectedMotion();
  const { setPreview } = useTool();
  const addRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  if (!m.key) return null;
  const { state } = m;
  const on = state.trigger !== 'none';
  const custom = m.custom.length > 0;
  const missing = EFFECTS.filter(e => !has(state, e.id));

  const onAdd = () => {
    if (custom) return;
    if (!on) m.set({ ...MOTION_DEFAULTS });
    else if (missing.length) setMenuOpen(true);
  };
  // The last effect removed takes the entrance with it: an entrance that changes nothing is not one.
  const remove = (e: Effect) => {
    const next = { ...state, ...REMOVE[e] };
    m.set(EFFECTS.some(x => has(next, x.id)) ? REMOVE[e] : { trigger: 'none' });
  };
  const select = (label: string, value: string, opts: SelectOption[], onChange: (v: string) => void, icon?: React.ReactNode) => (
    <Field as="select" aria-label={label} value={value} options={opts} onChange={onChange} icon={icon} containerClassName="flex-1 min-w-0" />
  );
  const effectRow = (e: (typeof EFFECTS)[number], control: React.ReactNode) => (
    <div key={e.id} className="flex items-center gap-1" data-testid={`animation-${e.id}`}>
      <span className={LABEL}>{e.name}</span>
      {control}
      <Button variant="ghost" size="sm" iconOnly aria-label={`Remove ${e.name.toLowerCase()}`} onClick={() => remove(e.id)}>
        <MinusIcon className="w-4 h-4" />
      </Button>
    </div>
  );

  return (
    <div data-testid="animations-section">
      <Row
        title="Animations"
        hover={false}
        className="pl-1 pr-0"
        onClick={onAdd}
        right={<div className="flex items-center">
          {on && <Button variant="ghost" size="md" iconOnly title="Play" aria-label="Play entrance" onClick={(e) => { e.stopPropagation(); m.play(); }}>
            <PlayIcon className="w-4 h-4" />
          </Button>}
          {!custom && <Button ref={addRef} variant="ghost" size="md" iconOnly title="Add animation" aria-label="Add animation"
            disabled={on && !missing.length} onClick={(e) => { e.stopPropagation(); onAdd(); }}>
            <PlusIcon className="w-4 h-4" />
          </Button>}
        </div>}
      />
      <Menu isOpen={menuOpen} onClose={() => setMenuOpen(false)} triggerRef={addRef}>
        {missing.map(e => <MenuItem key={e.id} label={e.name} icon={e.icon} onSelect={() => { setMenuOpen(false); m.set(e.add); }} />)}
      </Menu>

      {custom && (
        <div className="flex flex-col gap-1 pb-2 pr-1">
          <span className={NOTE} title={m.custom.join(' ')}>Custom animation from code: {m.custom.join(' ')}</span>
          <Button variant="outline" size="sm" label="Open preview" icon={<PlayIcon className="w-4 h-4" />} onClick={() => setPreview(true)} />
        </div>
      )}

      {on && !custom && (
        <div className="flex flex-col gap-1 pb-2 pr-1">
          <div className="flex items-center gap-1 pr-8">
            <span className={LABEL}>Plays</span>
            {select('Plays', state.trigger, TRIGGERS, v => m.set({ trigger: v as MotionTrigger }))}
          </div>
          {state.fade !== null && effectRow(EFFECTS[0],
            select('Fade from', String(state.fade), options(['0', '25', '50', '75'], String(state.fade), v => `${v}%`), v => m.set({ fade: Number(v) }), EFFECTS[0].icon))}
          {state.slide && effectRow(EFFECTS[1], <div className="flex flex-1 min-w-0 gap-1">
            {select('Move from', state.slide.dir, DIRS, v => m.set({ slide: { dir: v as SlideDir, distance: state.slide!.distance } }),
              DIRS.find(d => d.value === state.slide!.dir)?.icon)}
            {select('Move distance', state.slide.distance, options(DISTANCES, state.slide.distance, distanceLabel),
              v => m.set({ slide: { dir: state.slide!.dir, distance: v } }))}
          </div>)}
          {state.zoom !== null && effectRow(EFFECTS[2],
            select('Scale from', String(state.zoom), options(['0', '50', '75', '90', '95', '105', '110', '125', '150'], String(state.zoom), v => `${v}%`),
              v => m.set({ zoom: Number(v) }), EFFECTS[2].icon))}
          {state.blur !== null && effectRow(EFFECTS[3],
            select('Blur from', String(state.blur), options(['4', '8', '12', '16', '24'], String(state.blur), v => `${v}px`), v => m.set({ blur: Number(v) }), EFFECTS[3].icon))}

          {state.trigger === 'load' && (
            <div className="flex items-center gap-1 pr-8">
              <span className={LABEL}>Timing</span>
              {select('Duration', String(state.duration), options(DURATIONS, String(state.duration), v => `${v}ms`), v => m.set({ duration: Number(v) }))}
              {select('Delay', String(state.delay), options(DELAYS, String(state.delay), v => `+${v}ms`), v => m.set({ delay: Number(v) }))}
            </div>
          )}
          <div className="flex items-center gap-1 pr-8">
            <span className={LABEL}>Easing</span>
            {select('Easing', state.ease, EASE_OPTIONS, v => m.set({ ease: v as MotionEase }))}
          </div>

          {state.trigger === 'scroll' && <span className={NOTE}>Scrolling sets the timing: it finishes as the element fully enters the screen.</span>}
          {m.notes.ownTransform && <span className={NOTE}>This element has its own transform, so Move and Scale start a little off.</span>}
          {m.notes.transition && <span className={NOTE}>Timing and easing also time this element&apos;s transitions.</span>}
        </div>
      )}

      {m.problem && (
        <div className="flex flex-col items-start gap-1 pb-2 pr-1">
          <span className="text-xs text-error">{m.problem.error}</span>
          {m.problem.manual && <Button variant="outline" size="sm" label="Copy lines" onClick={() => { void navigator.clipboard?.writeText(m.problem!.manual!); }} />}
        </div>
      )}
    </div>
  );
}
