/**
 * v1 entrance classes (tailwindcss-animate: `animate-in fade-in slide-in-from-* …`), as agents and shadcn sites write
 * them. The Motion tab reads them as two key points (motionKeyframes.ts fromV1) and removes them on the first edit;
 * it writes its own format since v2 (design: docs/plans/2026-12-14-motion-keyframes-design.md).
 *
 * `motion-reduce:animate-none` guards reduced motion. `motion-safe:animate-in` cannot: Tailwind emits that rule after
 * `fade-in`, and `.animate-in` resets `--tw-enter-opacity: initial` (tailwindcss-animate/index.js:17), so fade, slide
 * and zoom would do nothing.
 */

import { parseClasses } from '@/components/DesignBar/utils';
import { V3_SPACING_SCALE_PX } from '@/core/classes/vocabulary';

export type MotionTrigger = 'none' | 'load' | 'scroll';
/** A start offset: px, or % of the element's own size (Tailwind's `full` and fractions). */
export interface Len { v: number; unit: 'px' | '%' }
export type MotionEase = 'linear' | 'in' | 'out' | 'in-out' | 'in-back' | 'out-back' | 'in-out-back';

export interface MotionState {
  trigger: MotionTrigger;
  /** Start opacity in % (0–100); null = 100, no fade. */
  fade: number | null;
  /** Start offset from the element's place: +x starts right of it, +y below it; null = 0. */
  x: Len | null;
  y: Len | null;
  /** Start scale in % (95 = 0.95); null = 100. */
  zoom: number | null;
  /** Start blur in px; null = none. */
  blur: number | null;
  duration: number;
  delay: number;
  ease: MotionEase;
}

/** What a first trigger pick starts from. */
export const MOTION_DEFAULTS: MotionState = {
  trigger: 'load', fade: 0, x: null, y: { v: 24, unit: 'px' }, zoom: null, blur: null, duration: 700, delay: 0, ease: 'out',
};

const PLUGIN_DURATION_MS = 150; // tailwindcss-animate's animationDuration.DEFAULT
const REDUCE = 'motion-reduce:animate-none';
const SCROLL = ['[animation-timeline:view()]', '[animation-range:entry]'];
const FIXED = new Set(['animate-in', 'fill-mode-both', REDUCE, ...SCROLL]);
const FADE_RE = /^fade-in(?:-(\d+))?$/;
const ZOOM_RE = /^zoom-in(?:-(\d+))?$/;
const SLIDE_RE = /^slide-in-from-(top|bottom|left|right)(?:-(.+))?$/;
const BLUR_RE = /^\[--tw-enter-blur:([\d.]+)px\]$/;
const isStart = (t: string) => [FADE_RE, ZOOM_RE, SLIDE_RE, BLUR_RE].some(re => re.test(t));

/** A slide value as a length: a spacing key, px, full or bare (100%), a fraction, or an arbitrary px/rem/% value. */
function lenOf(value: string | undefined): Len | null {
  if (value === undefined || value === 'full') return { v: 100, unit: '%' };
  if (value === 'px') return { v: 1, unit: 'px' };
  if (/^\d+(\.\d+)?$/.test(value)) return { v: Number(value) * 4, unit: 'px' };
  const fraction = /^(\d+)\/(\d+)$/.exec(value);
  if (fraction) return { v: Math.round((Number(fraction[1]) / Number(fraction[2])) * 10000) / 100, unit: '%' };
  const arbitrary = /^\[([\d.]+)(px|rem|%)\]$/.exec(value);
  if (!arbitrary) return null;
  return arbitrary[2] === 'rem' ? { v: Number(arbitrary[1]) * 16, unit: 'px' } : { v: Number(arbitrary[1]), unit: arbitrary[2] as Len['unit'] };
}

/** A length as a slide value: Tailwind's spacing key when it has one, else an arbitrary value. */
function slideValue({ v, unit }: Len): string {
  if (unit === '%') return v === 100 ? 'full' : v === 50 ? '1/2' : `[${v}%]`;
  if (v === 1) return 'px';
  return V3_SPACING_SCALE_PX.has(v) ? String(v / 4) : `[${v}px]`;
}
const DURATION_RE = /^duration-(\d+)$/;
const DELAY_RE = /^delay-(\d+)$/;
/** Each easing as its Tailwind class and its CSS. The back curves are arbitrary values (easings.net), which set
 *  tailwindcss-animate's animation-timing-function like the named ones. */
export const EASES: Record<MotionEase, { label: string; css: string; token: string }> = {
  linear: { label: 'Linear', css: 'linear', token: 'ease-linear' },
  in: { label: 'Ease in', css: 'cubic-bezier(0.4, 0, 1, 1)', token: 'ease-in' },
  out: { label: 'Ease out', css: 'cubic-bezier(0, 0, 0.2, 1)', token: 'ease-out' },
  'in-out': { label: 'Ease in and out', css: 'cubic-bezier(0.4, 0, 0.2, 1)', token: 'ease-in-out' },
  'in-back': { label: 'Ease in back', css: 'cubic-bezier(0.36, 0, 0.66, -0.56)', token: 'ease-[cubic-bezier(0.36,0,0.66,-0.56)]' },
  'out-back': { label: 'Ease out back', css: 'cubic-bezier(0.34, 1.56, 0.64, 1)', token: 'ease-[cubic-bezier(0.34,1.56,0.64,1)]' },
  'in-out-back': { label: 'Ease in and out back', css: 'cubic-bezier(0.68, -0.6, 0.32, 1.6)', token: 'ease-[cubic-bezier(0.68,-0.6,0.32,1.6)]' },
};
const EASE_OF_TOKEN = new Map(Object.entries(EASES).map(([ease, e]) => [e.token, ease as MotionEase]));
const EASE_RE = /^ease-(linear|in|out|in-out|\[[^\]]+\])$/;
/** Animation classes the tab did not write: shown as "Custom, from code" and never rewritten. */
const ANIMATION_RE = /^animate-|^\[animation[\w-]*:/;

const lastSegment = (token: string) => token.slice(token.lastIndexOf(':') + 1);
const hasTransition = (tokens: string[]) => tokens.some(t => /^transition(-|$)/.test(t));

function isCustom(token: string): boolean {
  if (FIXED.has(token)) return false;
  // A slide value the tab cannot read back as a length is not one it can edit.
  if (SLIDE_RE.test(token)) return !lenOf(SLIDE_RE.exec(token)![2]);
  if (!token.includes(':') || token.startsWith('[')) return ANIMATION_RE.test(token);
  // A variant on an animation class (md:animate-in, motion-safe:animate-x): not one the tab can edit.
  const base = lastSegment(token);
  return ANIMATION_RE.test(base) || FIXED.has(base) || isStart(base);
}

export function readMotion(classes: string | null | undefined): { state: MotionState; custom: string[] } {
  const tokens = parseClasses(classes);
  const match = (re: RegExp) => tokens.map(t => re.exec(t)).find(Boolean);
  // A bare fade-in / zoom-in is the plugin's 0.
  const num = (re: RegExp) => { const m = match(re); return m ? Number(m[1] ?? 0) : null; };
  const trigger: MotionTrigger = !tokens.includes('animate-in') ? 'none' : tokens.includes(SCROLL[0]) ? 'scroll' : 'load';
  let x: Len | null = null;
  let y: Len | null = null;
  for (const token of tokens) {
    const m = SLIDE_RE.exec(token);
    const len = m && lenOf(m[2]);
    if (!m || !len) continue;
    const signed = m[1] === 'top' || m[1] === 'left' ? { ...len, v: -len.v } : len;
    if (m[1] === 'left' || m[1] === 'right') x = signed; else y = signed;
  }
  return {
    state: {
      trigger,
      fade: num(FADE_RE),
      x,
      y,
      zoom: num(ZOOM_RE),
      blur: num(BLUR_RE),
      duration: num(DURATION_RE) ?? (trigger === 'scroll' ? MOTION_DEFAULTS.duration : PLUGIN_DURATION_MS),
      delay: num(DELAY_RE) ?? 0,
      ease: tokens.map(t => EASE_OF_TOKEN.get(t)).find(Boolean) ?? MOTION_DEFAULTS.ease,
    },
    custom: tokens.filter(isCustom),
  };
}

const slide = (len: Len | null, negative: string, positive: string) =>
  !!len?.v && `slide-in-from-${len.v < 0 ? negative : positive}-${slideValue({ ...len, v: Math.abs(len.v) })}`;

/** The element's classes with its motion replaced by `state` (None removes it). Other classes keep their order. */
export function writeMotion(classes: string | null | undefined, state: MotionState): string {
  const tokens = parseClasses(classes);
  const transition = hasTransition(tokens);
  // Timing classes are shared with transitions: replaced while a trigger uses them, kept for a transition otherwise.
  const ownsDuration = state.trigger === 'load' || !transition;
  const ownsEase = state.trigger !== 'none' || !transition;
  const rest = tokens.filter(t => !(FIXED.has(t) || isStart(t)
    || (ownsDuration && (DURATION_RE.test(t) || DELAY_RE.test(t)))
    || (ownsEase && EASE_RE.test(t))));
  if (state.trigger === 'none') return rest.join(' ');
  const motion = [
    'animate-in', 'fill-mode-both',
    state.fade !== null && (state.fade === 0 ? 'fade-in' : `fade-in-${state.fade}`),
    slide(state.x, 'left', 'right'),
    slide(state.y, 'top', 'bottom'),
    state.zoom !== null && (state.zoom === 0 ? 'zoom-in' : `zoom-in-${state.zoom}`),
    state.blur && `[--tw-enter-blur:${state.blur}px]`,
    state.trigger === 'load' && `duration-${state.duration}`,
    state.trigger === 'load' && state.delay > 0 && `delay-${state.delay}`,
    EASES[state.ease].token,
    ...(state.trigger === 'scroll' ? SCROLL : []),
    REDUCE,
  ].filter((t): t is string => !!t);
  return [...rest, ...motion].join(' ');
}
