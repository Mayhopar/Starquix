/**
 * Motion tab: the page's key point animations on one timeline, after Figma Motion's
 * (design: docs/plans/2026-12-14-motion-keyframes-design.md). Time shows every time animation on a seconds ruler,
 * Scroll every scroll animation on a 0 to 100% ruler. One row per element, a ◆ per key point. While the tab is open
 * every row is held at the playhead on the canvas, and the selected element can be dragged there: SelectionOverlay
 * hands the press to motionDragStore, and the offset is written as a key point at the playhead (auto-key). The right
 * panel's Animations section edits the values.
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, SegmentedControl, cx } from '@/components/ui';
import { MinusIcon, PlayIcon, PlusIcon, StopIcon } from '@/assets/icons';
import { useSelectedElement, useSelectionContext } from '@/context/SelectionContext';
import { selectOptionsFor } from '@/utils/selectOptions';
import { motionDragStore } from '@/components/Canvas/motionDragStore';
import { ends, formatAt, movePoint, pointIndexAt, poseAt, previewTime, round, span, type Motion, type MotionAxis } from './motionKeyframes';
import {
  autoKey, playMotion, postPreview, seekMotion, setMotionUi, setRecordTarget, useMotionItems, useMotionUi, useMotionWriter, type MotionItem,
} from './useMotion';
import { TIMELINE_ZOOMS, scrollToKeep, stepZoom, tickSpacing, timeTicks, wheelZoom } from './timelineZoom';

const AXES = [{ value: 'time', label: 'Time' }, { value: 'scroll', label: 'Scroll' }];
/** The names column's width; the track's visible width is the rest of the scroll box. */
const NAMES_WIDTH = 112;
/** Snap steps: 50 ms, or 1% of the trip. */
const STEP: Record<MotionAxis, number> = { time: 50, scroll: 1 };
export const snapTo = (axis: MotionAxis, v: number) => round(v, STEP[axis]);

/** The ruler's length: time fits every animation plus 0.5 s to add one after it, at least 3 s, in 0.5 s steps. */
export const timelineLength = (axis: MotionAxis, ends: number[]) =>
  axis === 'scroll' ? 100 : Math.max(3000, Math.ceil((Math.max(0, ...ends) + 500) / 500) * 500);

type Drag = { key: string; index: number | null; x0: number; width: number; motion: Motion; moved: boolean };

export function MotionTimeline() {
  const { key: selectedKey } = useSelectedElement();
  const { select } = useSelectionContext();
  const items = useMotionItems();
  const write = useMotionWriter();
  const ui = useMotionUi();
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const frame = useRef(0);
  const track = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pendingAnchor = useRef<{ at: number; x: number } | null>(null);
  const pendingWheel = useRef<{ zoom: number; anchor: { at: number; x: number } } | null>(null);
  const wheelFrame = useRef(0);
  const held = useRef(new Set<string>());

  const selected = items.find(i => i.element.key === selectedKey);
  const rows = items.filter(i => i.read.motion?.axis === ui.axis || (ui.axis === 'time' && i.read.custom.length)
    || (i === selected && !i.read.motion && !i.read.custom.length));
  const motionOf = (i: MotionItem) => (drag?.key === i.element.key ? drag.motion : i.read.motion);
  const total = timelineLength(ui.axis, rows.map(i => { const m = motionOf(i); return m ? span(m)[1] : 0; }));
  const at = playhead ?? ui.at;
  const z = zoom;
  // A found time motion can start before 0 (a negative delay): its part before 0 sits at 0.
  const pct = (at: number) => `${(Math.max(0, at) / total) * 100}%`;
  /** The element a ◆ click started recording for: selecting another element ends it. */
  const recordingKey = useRef<string | null>(null);
  const latest = useRef({ items, ui, write });
  latest.current = { items, ui, write };
  const live = useRef({ zoom, axis: ui.axis, total, at });
  live.current = { zoom, axis: ui.axis, total, at };

  // A pending wheel frame would otherwise re-zoom after Fit, −/+ or an axis switch.
  const dropWheel = () => {
    cancelAnimationFrame(wheelFrame.current);
    wheelFrame.current = 0;
    pendingWheel.current = null;
  };

  // Zoom controls and the wheel listener read the current zoom/axis/total through `live`.
  const zoomTo = (next: number, anchor?: { at: number; x: number }) => {
    const cur = live.current;
    if (next === cur.zoom) return;
    let target = anchor;
    if (!target) {
      const el = scroller.current;
      const w = Math.max(0, (el?.clientWidth ?? 0) - NAMES_WIDTH);
      const left = el?.scrollLeft ?? 0;
      const playX = cur.total > 0 ? (cur.at / cur.total) * w * cur.zoom - left : 0;
      const visible = playX >= 0 && playX <= w;
      target = { at: cur.at, x: NAMES_WIDTH + (visible ? playX : w / 2) };
    }
    pendingAnchor.current = target;
    live.current = { ...live.current, zoom: next };
    setZoom(next);
  };

  useLayoutEffect(() => {
    const el = scroller.current;
    const anchor = pendingAnchor.current;
    if (!el || !anchor) return;
    pendingAnchor.current = null;
    const w = Math.max(0, el.clientWidth - NAMES_WIDTH);
    el.scrollLeft = scrollToKeep(anchor.at, live.current.total, w * live.current.zoom, anchor.x - NAMES_WIDTH, w);
  }, [zoom]);

  const lastAxis = useRef(ui.axis);
  useEffect(() => {
    if (lastAxis.current === ui.axis) return;
    lastAxis.current = ui.axis;
    dropWheel();
    setZoom(1);
  }, [ui.axis]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const cur = live.current;
      const box = track.current?.getBoundingClientRect();
      // Over the sticky names, anchor both coordinates to the first visible point on the track.
      const left = el.getBoundingClientRect().left;
      const anchorX = Math.max(NAMES_WIDTH, e.clientX - left);
      const anchorAt = box && box.width > 0
        ? Math.max(0, Math.min(cur.total, ((left + anchorX - box.left) / box.width) * cur.total))
        : cur.at;
      pendingWheel.current = {
        zoom: wheelZoom(pendingWheel.current?.zoom ?? cur.zoom, e.deltaY),
        anchor: { at: anchorAt, x: anchorX },
      };
      if (wheelFrame.current) return;
      wheelFrame.current = requestAnimationFrame(() => {
        wheelFrame.current = 0;
        const pending = pendingWheel.current;
        pendingWheel.current = null;
        if (pending) zoomTo(pending.zoom, pending.anchor);
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      cancelAnimationFrame(wheelFrame.current);
      wheelFrame.current = 0;
      pendingWheel.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setMotionUi({ open: true });
    return () => { cancelAnimationFrame(frame.current); setMotionUi({ open: false }); postPreview({ action: 'stop' }); };
  }, []);

  // A selected element's animation opens its axis.
  const selectedAxis = selected?.read.motion?.axis;
  useEffect(() => { if (selectedAxis && selectedAxis !== latest.current.ui.axis) setMotionUi({ axis: selectedAxis }); }, [selectedKey, selectedAxis]);
  useEffect(() => { if (selectedKey !== recordingKey.current) setMotionUi({ recording: false }); }, [selectedKey]);
  // The Design bar records into the selected element's key point through this target (useMotionRecorder).
  const recordItem = ui.recording && selected?.read.motion ? selected : null;
  useEffect(() => { setRecordTarget(recordItem && { item: recordItem, write: (i, next) => latest.current.write(i, next) }); }, [recordItem]);
  useEffect(() => () => setRecordTarget(null), []);
  useEffect(() => {
    if (!ui.recording) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMotionUi({ recording: false }); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ui.recording]);

  // Hold every row at the playhead; the selected element can be dragged there.
  // The found keyframe's parsed source is left out: the points carry every change, and the source is large.
  const holdKey = JSON.stringify(rows.map(i => [i.element.key, motionOf(i)]), (k, v) => (k === 'source' ? undefined : v));
  useEffect(() => {
    if (playhead !== null) return;
    const now = new Set<string>();
    for (const i of rows) {
      const { key } = i.element;
      if (i.read.custom.length) continue;
      seekMotion(key, motionOf(i), ui.at);
      now.add(key);
    }
    for (const key of held.current) if (!now.has(key)) postPreview({ key, action: 'stop' });
    held.current = now;
  }, [holdKey, ui.at, selectedKey, playhead === null]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-key from the canvas: dragging the selected element offsets its pose at the playhead, written on release.
  // A pseudo-element's values are read-only (decision 10): the canvas drag moves the element itself.
  const canDrag = !!selectedKey && !!selected && !selected.read.custom.length && !selected.read.motion?.found?.pseudo && playhead === null;
  useEffect(() => {
    if (!canDrag) return;
    const moved = (dx: number, dy: number) => {
      const { items: all, ui: now } = latest.current;
      const item = all.find(i => i.element.key === selectedKey);
      if (!item) return null;
      const pose = poseAt(item.read.motion?.points ?? [], now.at);
      return { item, motion: autoKey(item, now.at, now.axis, { x: Math.round(pose.x + dx), y: Math.round(pose.y + dy) }) };
    };
    motionDragStore.set({
      move: (dx, dy) => { const m = moved(dx, dy); if (m) seekMotion(selectedKey, m.motion, latest.current.ui.at); },
      end: (dx, dy) => {
        const m = moved(dx, dy);
        if (!m) return;
        void latest.current.write(m.item, m.motion).then((problem) => {
          setProblem(problem);
          // A refused write puts the element back at its saved pose.
          if (problem) seekMotion(selectedKey, m.item.read.motion, latest.current.ui.at);
        });
      },
    });
    return () => motionDragStore.set(null);
  }, [selectedKey, canDrag]);

  const stop = () => { cancelAnimationFrame(frame.current); setPlayhead(null); };
  const play = () => {
    stop();
    for (const i of rows) { const m = motionOf(i); if (m) playMotion(i.element.key, m); }
    const start = performance.now();
    const end = previewTime(ui.axis, total);
    const tick = () => {
      const t = performance.now() - start;
      if (t >= end) { setPlayhead(null); return; }
      setPlayhead(ui.axis === 'time' ? t : t / 10);
      frame.current = requestAnimationFrame(tick);
    };
    setPlayhead(0);
    frame.current = requestAnimationFrame(tick);
  };

  const atOf = (clientX: number) => {
    const box = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(total, ((clientX - box.left) / box.width) * total));
  };
  const scrub = (e: React.PointerEvent) => {
    if (e.type === 'pointerdown') { stop(); e.currentTarget.setPointerCapture(e.pointerId); }
    else if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const at = snapTo(ui.axis, atOf(e.clientX));
    setMotionUi({ at, recording: false });
  };

  // A row: drag a ◆ to move that key point, the bar to move them all; a click selects (a ◆ also moves the playhead).
  const grab = (item: MotionItem, index: number | null) => (e: React.PointerEvent) => {
    e.stopPropagation();
    const m = item.read.motion;
    // A found motion's timing is the page's (decision 13): its bar only selects.
    if (!m || (index === null && m.found)) { select(item.element.key, selectOptionsFor(item.element)); return; }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ key: item.element.key, index, x0: e.clientX, width: track.current!.getBoundingClientRect().width, motion: m, moved: false });
  };
  const move = (item: MotionItem) => (e: React.PointerEvent) => {
    const m = item.read.motion;
    if (!drag || drag.key !== item.element.key || !m) return;
    const d = ((e.clientX - drag.x0) / drag.width) * total;
    const moved = drag.moved || Math.abs(e.clientX - drag.x0) > 2;
    if (drag.index !== null) { setDrag({ ...drag, moved, motion: movePoint(m, drag.index, snapTo(ui.axis, m.points[drag.index].at + d)) }); return; }
    const [first, last] = ends(m);
    const shift = Math.max(-first, Math.min(ui.axis === 'scroll' ? 100 - last : Infinity, snapTo(ui.axis, d)));
    setDrag({ ...drag, moved, motion: { ...m, points: m.points.map(p => ({ ...p, at: p.at + shift })) } });
  };
  const drop = (item: MotionItem) => () => {
    if (!drag || drag.key !== item.element.key) return;
    setDrag(null);
    if (drag.moved) { void write(item, drag.motion).then(setProblem); return; }
    select(item.element.key, selectOptionsFor(item.element));
    if (drag.index === null) return;
    recordingKey.current = item.element.key;
    setMotionUi({ at: drag.motion.points[drag.index].at, recording: true });
  };

  const recordingIndex = recordItem ? pointIndexAt(recordItem.read.motion!, ui.at) : -1;
  const scrollerWidth = scroller.current?.clientWidth ?? 0;
  const trackWidth = Math.max(0, scrollerWidth - NAMES_WIDTH);
  const { minor, major } = tickSpacing(total, trackWidth * z, ui.axis);
  const ticks = timeTicks(total, minor, major);
  return (
    <div data-testid="motion-timeline" className="flex flex-col gap-1 w-[640px] max-w-[calc(100vw-48px)] p-1 select-none">
      <div className="flex items-center gap-2">
        <SegmentedControl options={AXES} className="w-32 shrink-0" value={ui.axis} onChange={v => { stop(); dropWheel(); setZoom(1); pendingAnchor.current = null; setMotionUi({ axis: v as MotionAxis, at: 0 }); }} />
        <Button variant="ghost" size="sm" iconOnly aria-label={playhead !== null ? 'Stop' : 'Play all'} title={playhead !== null ? 'Stop' : 'Play all'}
          disabled={!rows.some(i => i.read.motion)} onClick={playhead !== null ? stop : play}>
          {playhead !== null ? <StopIcon className="w-4 h-4" /> : <PlayIcon className="w-4 h-4" />}
        </Button>
        <Button variant="ghost" size="sm" iconOnly aria-label="Zoom out" data-testid="motion-zoom-out"
          disabled={zoom <= TIMELINE_ZOOMS[0]} onClick={() => { dropWheel(); zoomTo(stepZoom(zoom, -1)); }}>
          <MinusIcon className="w-4 h-4" />
        </Button>
        <Button variant="ghost" size="sm" iconOnly aria-label="Zoom in" data-testid="motion-zoom-in"
          disabled={zoom >= TIMELINE_ZOOMS[TIMELINE_ZOOMS.length - 1]} onClick={() => { dropWheel(); zoomTo(stepZoom(zoom, 1)); }}>
          <PlusIcon className="w-4 h-4" />
        </Button>
        <Button variant="ghost" size="sm" label="Fit" aria-label="Zoom to fit" data-testid="motion-zoom-fit"
          disabled={zoom <= TIMELINE_ZOOMS[0]} onClick={() => { dropWheel(); zoomTo(TIMELINE_ZOOMS[0]); }} />
        {/* One line, at least as wide as "10.00s / 12.50s": a wrap would make the whole timeline jump. */}
        <span data-testid="motion-readout" className="text-xs tabular-nums text-text min-w-28 shrink-0 whitespace-nowrap">{formatAt(ui.axis, at)} / {formatAt(ui.axis, total)}</span>
        <span className={cx('text-xs truncate', problem ? 'text-error' : 'text-text-secondary')}>
          {problem ?? (recordingIndex >= 0 ? `Recording key point ${recordingIndex + 1}. Design bar edits go into it. Esc ends.`
            : selected ? 'Move the playhead, then drag the selected element on the canvas to set a key point.' : 'Select an element, move the playhead, then drag it on the canvas.')}
        </span>
      </div>

      <div ref={scroller} data-testid="motion-scroller" className="max-h-56 overflow-auto">
        <div data-testid="motion-content" className="flex" style={{ width: `calc(${NAMES_WIDTH}px + (100% - ${NAMES_WIDTH}px) * ${z})` }}>
          {/* Names column: one button per row, aligned with the tracks beside it; stays put sideways. */}
          <div className="sticky left-0 z-30 bg-bg w-[112px] shrink-0">
            <div className="h-6" />
            {rows.map((item) => {
              const { key } = item.element;
              const m = motionOf(item);
              const isSelected = key === selectedKey;
              return (
                <Button key={key} variant="ghost" size="sm" className={cx('w-full h-7 justify-start rounded-none', isSelected && 'bg-bg-selected')}
                  label={`<${item.element.tagName.toLowerCase()}>${m?.found?.pseudo ?? ''}`} onClick={() => select(key, selectOptionsFor(item.element))} />
              );
            })}
          </div>

          <div data-testid="motion-track" data-zoom={z} className="flex-1 min-w-0 relative overflow-x-clip">
              {/* Ruler: drag to scrub */}
              <div ref={track} data-testid="motion-ruler" className="relative h-6 border-b border-stroke cursor-ew-resize" onPointerDown={scrub} onPointerMove={scrub}>
                {ticks.map(({ v, major }) => (
                  <div key={v} className={cx('absolute bottom-0 w-px bg-stroke-darker', major ? 'h-2' : 'h-1')} style={{ left: pct(v) }}>
                    {major && <span className={cx('absolute bottom-2 text-3xs text-text-secondary tabular-nums',
                      v === 0 ? '' : v === total ? '-translate-x-full' : '-translate-x-1/2')}>{ui.axis === 'time' ? `${v / 1000}s` : `${v}%`}</span>}
                  </div>
                ))}
                <div className="absolute -bottom-px size-2 -translate-x-1/2 rotate-45 bg-accent-strong" style={{ left: pct(at) }} />
              </div>

              {rows.map((item) => {
                const { key } = item.element;
                const m = motionOf(item);
                const isSelected = key === selectedKey;
                return (
                  <div key={key} className={cx('relative h-7', isSelected && 'bg-bg-selected')} data-testid={`motion-row-${key}`}>
                    <div className="absolute inset-y-0 w-px bg-accent-strong pointer-events-none z-10" style={{ left: pct(at) }} />
                    {item.read.custom.length > 0 ? (
                      <div title={item.read.custom.join(' ')} onPointerDown={grab(item, null)}
                        className="absolute inset-y-1 inset-x-0 rounded-md border border-stroke-darker bg-bg-hover px-1.5 flex items-center text-2xs text-text-secondary truncate cursor-pointer">
                        Custom: {item.read.custom.join(' ')}
                      </div>
                    ) : !m ? (
                      <span className="absolute inset-y-0 left-1.5 flex items-center text-2xs text-text-secondary">Drag it on the canvas to add a key point at {formatAt(ui.axis, ui.at)}</span>
                    ) : (
                      <>
                        <div data-testid={`motion-bar-${key}`} onPointerDown={grab(item, null)} onPointerMove={move(item)} onPointerUp={drop(item)}
                          className={cx('absolute inset-y-2 rounded-sm bg-info-subtle border touch-none cursor-grab active:cursor-grabbing',
                            isSelected ? 'border-accent-strong' : 'border-accent')}
                          style={{ left: pct(m.points[0].at), width: `max(2px, ${pct(m.points[m.points.length - 1].at - m.points[0].at)})` }} />
                        {m.points.map((p, i) => (
                          <div key={i} data-testid={`motion-point-${key}-${i}`} title={formatAt(ui.axis, p.at)}
                            onPointerDown={grab(item, i)} onPointerMove={move(item)} onPointerUp={drop(item)}
                            className={cx('absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-accent-strong touch-none cursor-ew-resize z-20',
                              isSelected && Math.abs(p.at - ui.at) < STEP[ui.axis] / 2 ? 'bg-accent-strong' : 'bg-bg',
                              isSelected && recordingIndex === i && 'ring-2 ring-accent-strong')}
                            style={{ left: pct(p.at) }} />
                        ))}
                      </>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      </div>
    </div>
  );
}
