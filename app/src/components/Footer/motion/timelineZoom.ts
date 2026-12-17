// Pure zoom helpers for the Motion tab's Time timeline. No React, no DOM.
// Zoom only widens the track; positions stay percentages of it.

import { ZOOM_LEVELS, wheelZoomFactor } from '@/components/Canvas/zoomMath';
import type { MotionAxis } from './motionKeyframes';

/** Canvas zoom ladder from Fit (1) up — timeline zoom never goes below 1. */
export const TIMELINE_ZOOMS: readonly number[] = ZOOM_LEVELS.filter((z) => z >= 1);

const STEP_EPS = 1e-3;

/** Next/previous timeline zoom level relative to `current` (epsilon-tolerant). */
export function stepZoom(zoom: number, dir: 1 | -1): number {
  if (dir === 1) {
    for (const level of TIMELINE_ZOOMS) {
      if (level > zoom + STEP_EPS) return level;
    }
    return TIMELINE_ZOOMS[TIMELINE_ZOOMS.length - 1];
  }
  for (let i = TIMELINE_ZOOMS.length - 1; i >= 0; i--) {
    if (TIMELINE_ZOOMS[i] < zoom - STEP_EPS) return TIMELINE_ZOOMS[i];
  }
  return TIMELINE_ZOOMS[0];
}

/** Continuous zoom for one ⌘/Ctrl+wheel event, like the canvas, clamped to the timeline range. */
export function wheelZoom(zoom: number, deltaY: number): number {
  return Math.min(Math.max(zoom * wheelZoomFactor(deltaY), TIMELINE_ZOOMS[0]), TIMELINE_ZOOMS[TIMELINE_ZOOMS.length - 1]);
}

/** Minor/major tick pairs in ms (Time) or % (Scroll), coarsest last. */
const TICK_PAIRS: readonly { minor: number; major: number }[] = [
  { minor: 50, major: 250 },
  { minor: 100, major: 500 },
  { minor: 250, major: 1000 },
  { minor: 500, major: 2000 },
  { minor: 1000, major: 5000 },
];
const SCROLL_TICK_PAIRS: readonly { minor: number; major: number }[] = [
  { minor: 1, major: 5 },
  { minor: 5, major: 25 },
];

/** First tick pair whose minor ticks are ≥ 8px and major ticks ≥ 48px apart. */
export function tickSpacing(total: number, trackPx: number, axis: MotionAxis = 'time'): { minor: number; major: number } {
  const pairs = axis === 'scroll' ? SCROLL_TICK_PAIRS : TICK_PAIRS;
  const fallback = axis === 'scroll' ? { minor: 5, major: 25 } : { minor: 100, major: 500 };
  const none = axis === 'scroll' ? { minor: 5, major: 25 } : { minor: 1000, major: 5000 };
  if (trackPx <= 0 || total <= 0) return fallback;
  const pxPerUnit = trackPx / total;
  for (const pair of pairs) {
    if (pair.minor * pxPerUnit >= 8 && pair.major * pxPerUnit >= 48) return pair;
  }
  return none;
}

/**
 * Time-axis ticks from 0 every `minor` ms up to `total`. A total that does not
 * land on a minor tick gets its own end tick, major only when it lands on a
 * major tick — so the end label never collides with the last major label.
 */
export function timeTicks(total: number, minor: number, major: number): { v: number; major: boolean }[] {
  const out: { v: number; major: boolean }[] = [];
  for (let v = 0; v <= total; v += minor) out.push({ v, major: v % major === 0 });
  if (out.length === 0 || out[out.length - 1].v !== total) out.push({ v: total, major: total % major === 0 });
  return out;
}

/**
 * The `scrollLeft` that puts time `at` at `viewportX` px from the viewport's
 * left edge, clamped to the scrollable range.
 */
export function scrollToKeep(
  at: number,
  total: number,
  trackPx: number,
  viewportX: number,
  viewportPx: number,
): number {
  const timePx = total > 0 ? (at / total) * trackPx : 0;
  const max = Math.max(0, trackPx - viewportPx);
  return Math.min(Math.max(timePx - viewportX, 0), max);
}
