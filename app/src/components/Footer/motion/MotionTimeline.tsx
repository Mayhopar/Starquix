/**
 * Motion tab: the page's entrances on one timeline, after Figma Motion's. One row per animated element; a bar runs
 * from its delay to delay + duration. Drag a bar to move its delay, its right edge to change its duration (both snap
 * to Tailwind's scale). Drag on the ruler to scrub every element at once; Play runs them all. Effects are edited in
 * the right panel's Animations section (DesignBar/blocks/AnimationsBlock.tsx).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, cx } from '@/components/ui';
import { PlayIcon, StopIcon } from '@/assets/icons';
import { useSelectedElement, useSelectionContext, useScannedElements, type ScannedElement } from '@/context/SelectionContext';
import { useClassStore } from '@/context/ClassStoreContext';
import { DURATION_SCALE } from '@/core/classes/vocabulary';
import { selectOptionsFor } from '@/utils/selectOptions';
import { readMotion, previewKeyframe, MOTION_DEFAULTS, type MotionState } from './motionClasses';
import { postPreview, playMotion, useMotionWriter } from './useMotion';

const DELAYS = [...DURATION_SCALE.keys()];
const DURATIONS = DELAYS.filter(v => v >= 150);
const EDGE_PX = 6;

/** The scale value nearest `ms`. */
export const snap = (ms: number, scale: readonly number[]) =>
  scale.reduce((best, v) => (Math.abs(v - ms) < Math.abs(best - ms) ? v : best), scale[0]);

/** A row's span on the timeline. A scroll entrance has no clock: it previews over the default duration. */
export function spanOf(state: MotionState): { delay: number; duration: number } {
  return state.trigger === 'load' ? { delay: state.delay, duration: state.duration } : { delay: 0, duration: MOTION_DEFAULTS.duration };
}

/** The timeline's length: every entrance fits, at least 1 s, in 0.5 s steps. */
export const timelineLength = (ends: number[]) => Math.max(1000, Math.ceil(Math.max(0, ...ends) / 500) * 500);

const EFFECT_NAMES = (s: MotionState) => [s.fade !== null && 'Fade', s.slide && 'Move', s.zoom !== null && 'Scale', s.blur !== null && 'Blur'].filter(Boolean).join(' · ');

interface Item { element: ScannedElement; classes: string; state: MotionState; custom: string[] }
type Drag = { key: string; mode: 'move' | 'end'; x0: number; width: number; delay: number; duration: number; moved: boolean };

export function MotionTimeline() {
  const { key: selectedKey } = useSelectedElement();
  const { select } = useSelectionContext();
  const { scannedElements } = useScannedElements();
  const { state: store, getStoredClasses } = useClassStore();
  const write = useMotionWriter();
  const [time, setTime] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const frame = useRef(0);
  const track = useRef<HTMLDivElement>(null);

  const items = useMemo<Item[]>(() => scannedElements.flatMap((element) => {
    const classes = getStoredClasses(element.key) ?? element.classes;
    const { state, custom } = readMotion(classes);
    return state.trigger !== 'none' || custom.length ? [{ element, classes, state, custom }] : [];
    // `store` re-runs the read after a class write.
  }), [scannedElements, getStoredClasses, store]); // eslint-disable-line react-hooks/exhaustive-deps

  const spanFor = (item: Item) => (drag?.key === item.element.key ? drag : spanOf(item.state));
  const total = timelineLength(items.filter(i => !i.custom.length).map(i => { const s = spanFor(i); return s.delay + s.duration; }));
  const pct = (ms: number) => `${(ms / total) * 100}%`;

  const stopAll = () => { cancelAnimationFrame(frame.current); setPlaying(false); postPreview({ action: 'stop' }); };
  useEffect(() => () => { cancelAnimationFrame(frame.current); postPreview({ action: 'stop' }); }, []);

  const seekAll = (t: number) => {
    setTime(t);
    for (const i of items) {
      if (i.custom.length) continue;
      const { delay, duration } = spanOf(i.state);
      postPreview({ key: i.element.key, action: 'seek', ...previewKeyframe(i.state), progress: (t - delay) / duration });
    }
  };

  const play = () => {
    stopAll();
    for (const i of items) if (!i.custom.length) playMotion(i.element.key, i.state);
    setPlaying(true);
    const start = performance.now();
    const tick = () => {
      const t = performance.now() - start;
      if (t >= total) { setTime(null); setPlaying(false); return; }
      setTime(t);
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };

  const timeAt = (clientX: number) => {
    const box = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(total, ((clientX - box.left) / box.width) * total));
  };
  const scrub = (e: React.PointerEvent) => {
    if (e.type === 'pointerdown') { stopAll(); e.currentTarget.setPointerCapture(e.pointerId); }
    else if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    seekAll(timeAt(e.clientX));
  };

  const grab = (item: Item) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const bar = e.currentTarget.getBoundingClientRect();
    const mode = item.state.trigger === 'load' && bar.right - e.clientX <= EDGE_PX ? 'end' : 'move';
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ key: item.element.key, mode, x0: e.clientX, width: track.current!.getBoundingClientRect().width, moved: false, ...spanOf(item.state) });
  };
  const move = (item: Item) => (e: React.PointerEvent) => {
    if (!drag || drag.key !== item.element.key || item.state.trigger !== 'load') return;
    const dms = ((e.clientX - drag.x0) / drag.width) * total;
    const base = spanOf(item.state);
    setDrag({
      ...drag, moved: drag.moved || Math.abs(e.clientX - drag.x0) > 2,
      delay: drag.mode === 'move' ? snap(base.delay + dms, DELAYS) : base.delay,
      duration: drag.mode === 'end' ? snap(base.duration + dms, DURATIONS) : base.duration,
    });
  };
  const drop = (item: Item) => () => {
    if (!drag || drag.key !== item.element.key) return;
    const { delay, duration, moved } = drag;
    setDrag(null);
    if (!moved) { select(item.element.key, selectOptionsFor(item.element)); return; }
    if (delay === item.state.delay && duration === item.state.duration) return;
    const next = { ...item.state, delay, duration };
    void write(item.element.key, item.classes, next, () => playMotion(item.element.key, next));
  };

  const ticks = Array.from({ length: total / 100 + 1 }, (_, i) => i * 100);
  return (
    <div data-testid="motion-timeline" className="flex flex-col gap-1 w-[640px] max-w-[calc(100vw-48px)] p-1 select-none">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" iconOnly aria-label={playing ? 'Stop' : 'Play all'} title={playing ? 'Stop' : 'Play all'}
          disabled={!items.length} onClick={playing ? stopAll : play}>
          {playing ? <StopIcon className="w-4 h-4" /> : <PlayIcon className="w-4 h-4" />}
        </Button>
        <span className="text-xs tabular-nums text-text w-24">{((time ?? 0) / 1000).toFixed(2)}s / {(total / 1000).toFixed(1)}s</span>
        <span className="text-xs text-text-secondary truncate">
          {items.length ? 'Drag a bar to delay it, its edge to change its length.' : 'No entrances on this page. Select an element, then + under Animations on the right.'}
        </span>
      </div>

      <div className="grid grid-cols-[112px_1fr] max-h-56 overflow-y-auto">
        <div />
        {/* Ruler: drag to scrub every entrance */}
        <div ref={track} data-testid="motion-ruler" className="relative h-6 border-b border-stroke cursor-ew-resize"
          onPointerDown={scrub} onPointerMove={scrub}>
          {ticks.map(ms => (
            <div key={ms} className={cx('absolute bottom-0 w-px bg-stroke-darker', ms % 500 ? 'h-1' : 'h-2')} style={{ left: pct(ms) }}>
              {ms % 500 === 0 && <span className={cx('absolute bottom-2 text-3xs text-text-secondary tabular-nums',
                ms === 0 ? '' : ms === total ? '-translate-x-full' : '-translate-x-1/2')}>{ms / 1000}s</span>}
            </div>
          ))}
          {time !== null && <div className="absolute -bottom-px size-2 -translate-x-1/2 rotate-45 bg-accent-strong" style={{ left: pct(time) }} />}
        </div>

        {items.map((item) => {
          const { key } = item.element;
          const span = spanFor(item);
          const selected = key === selectedKey;
          const custom = item.custom.length > 0;
          const scroll = item.state.trigger === 'scroll';
          return (
            <React.Fragment key={key}>
              <Button variant="ghost" size="sm" className={cx('justify-start rounded-none', selected && 'bg-bg-selected')}
                label={`<${item.element.tagName.toLowerCase()}>`} onClick={() => select(key, selectOptionsFor(item.element))} />
              <div className={cx('relative h-7', selected && 'bg-bg-selected')}>
                {time !== null && <div className="absolute inset-y-0 w-px bg-accent-strong pointer-events-none z-10" style={{ left: pct(time) }} />}
                <div
                  data-testid={`motion-bar-${key}`}
                  title={custom ? item.custom.join(' ') : undefined}
                  className={cx(
                    'absolute inset-y-1 rounded-md border px-1.5 flex items-center text-2xs truncate touch-none',
                    custom ? 'border-stroke-darker bg-bg-hover text-text-secondary' : scroll ? 'border-dashed border-accent bg-info-subtle text-text' : 'border-accent bg-info-subtle text-text',
                    !custom && !scroll ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
                    selected && !custom && 'border-accent-strong',
                  )}
                  style={custom || scroll ? { left: 0, right: 0 } : { left: pct(span.delay), width: pct(span.duration) }}
                  onPointerDown={grab(item)} onPointerMove={move(item)} onPointerUp={drop(item)}
                >
                  {custom ? `Custom: ${item.custom.join(' ')}` : scroll ? `${EFFECT_NAMES(item.state)} · while scrolling into view` : `${EFFECT_NAMES(item.state)} · ${span.duration}ms`}
                  {!custom && !scroll && <div className="absolute right-0 inset-y-0 w-1.5 cursor-ew-resize rounded-r-md" />}
                </div>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}
