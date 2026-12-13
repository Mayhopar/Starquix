/**
 * Motion tab's class model: an entrance animation as tailwindcss-animate classes on the element's own line
 * (design: docs/plans/2026-12-13-motion-tab-design.md). The classes set the START state only; the element's own
 * look is the end state.
 *
 * `motion-reduce:animate-none` guards reduced motion. `motion-safe:animate-in` cannot: Tailwind emits that rule after
 * `fade-in`, and `.animate-in` resets `--tw-enter-opacity: initial` (tailwindcss-animate/index.js:17), so fade, slide
 * and zoom would do nothing.
 */

import { parseClasses } from '@/components/DesignBar/utils';
import type { MotionPreviewMessage } from '@/bridge/types';

export type MotionTrigger = 'none' | 'load' | 'scroll';
export type SlideDir = 'top' | 'bottom' | 'left' | 'right';
export type MotionEase = 'linear' | 'in' | 'out' | 'in-out' | 'in-back' | 'out-back' | 'in-out-back';

export interface MotionState {
  trigger: MotionTrigger;
  /** Start opacity in % (0–100); null = no fade. */
  fade: number | null;
  /** Start offset: a direction and a Tailwind spacing key ('6' = 1.5rem, '' = the plugin's 100%). */
  slide: { dir: SlideDir; distance: string } | null;
  /** Start scale in % (95 = 0.95); null = no zoom. */
  zoom: number | null;
  /** Start blur in px; null = none. */
  blur: number | null;
  duration: number;
  delay: number;
  ease: MotionEase;
}

/** What a first trigger pick starts from. */
export const MOTION_DEFAULTS: MotionState = {
  trigger: 'load', fade: 0, slide: { dir: 'bottom', distance: '6' }, zoom: null, blur: null, duration: 700, delay: 0, ease: 'out',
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
  const slide = match(SLIDE_RE);
  return {
    state: {
      trigger,
      fade: num(FADE_RE),
      slide: slide ? { dir: slide[1] as SlideDir, distance: slide[2] ?? '' } : null,
      zoom: num(ZOOM_RE),
      blur: num(BLUR_RE),
      duration: num(DURATION_RE) ?? (trigger === 'scroll' ? MOTION_DEFAULTS.duration : PLUGIN_DURATION_MS),
      delay: num(DELAY_RE) ?? 0,
      ease: tokens.map(t => EASE_OF_TOKEN.get(t)).find(Boolean) ?? MOTION_DEFAULTS.ease,
    },
    custom: tokens.filter(isCustom),
  };
}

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
    state.slide && `slide-in-from-${state.slide.dir}${state.slide.distance ? `-${state.slide.distance}` : ''}`,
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

/** A Tailwind spacing key as CSS: '6' → 1.5rem, '1/2' → 50%, 'px' → 1px, '' and 'full' → 100%. */
function spacingCss(key: string): string {
  if (!key || key === 'full') return '100%';
  if (key === 'px') return '1px';
  const fraction = /^(\d+)\/(\d+)$/.exec(key);
  if (fraction) return `${(Number(fraction[1]) / Number(fraction[2])) * 100}%`;
  return /^\d+(\.\d+)?$/.test(key) ? `${Number(key) * 0.25}rem` : key.replace(/^\[|\]$/g, '');
}

export type MotionPreview = Required<Pick<MotionPreviewMessage['payload'], 'from' | 'duration' | 'delay' | 'easing'>>;

/** The start state as one Web Animations keyframe, so the canvas can play it before the project's CSS has the classes.
 *  A scroll animation previews on a clock. */
export function previewKeyframe(state: MotionState): MotionPreview {
  const from: MotionPreview['from'] = {};
  if (state.fade !== null) from.opacity = String(state.fade / 100);
  const transform: string[] = [];
  if (state.slide) {
    const d = spacingCss(state.slide.distance);
    const neg = state.slide.dir === 'top' || state.slide.dir === 'left' ? '-' : '';
    transform.push(state.slide.dir === 'top' || state.slide.dir === 'bottom' ? `translate3d(0, ${neg}${d}, 0)` : `translate3d(${neg}${d}, 0, 0)`);
  }
  if (state.zoom !== null) transform.push(`scale(${state.zoom / 100})`);
  if (transform.length) from.transform = transform.join(' ');
  if (state.blur) from.filter = `blur(${state.blur}px)`;
  const scroll = state.trigger === 'scroll';
  return { from, duration: scroll ? MOTION_DEFAULTS.duration : state.duration, delay: scroll ? 0 : state.delay, easing: EASES[state.ease].css };
}

/** Warnings for the panel: the enter keyframe replaces the element's own transform at the start, and duration, delay
 *  and ease also time the element's transitions. */
export function motionNotes(classes: string | null | undefined): { ownTransform: boolean; transition: boolean } {
  const tokens = parseClasses(classes);
  return {
    ownTransform: tokens.some(t => /^-?(translate|scale|rotate|skew)-|^transform$/.test(lastSegment(t))),
    transition: hasTransition(tokens),
  };
}
