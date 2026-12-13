/**
 * Motion tab's class model: an entrance animation as tailwindcss-animate classes on the element's own line
 * (design: docs/plans/2026-12-13-motion-tab-design.md). The classes set the START state only; the element's own
 * look is the end state.
 *
 * `motion-reduce:animate-none` guards reduced motion. `motion-safe:animate-in` cannot: Tailwind emits that rule after
 * `fade-in`, and `.animate-in` resets `--tw-enter-opacity: initial` (tailwindcss-animate/index.js:17), so fade, slide
 * and zoom would do nothing.
 */

export type MotionTrigger = 'none' | 'load' | 'scroll';
export type SlideDir = 'top' | 'bottom' | 'left' | 'right';
export type MotionEase = 'linear' | 'in' | 'out' | 'in-out';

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
const START_RE = /^(fade-in|zoom-in)(-\d+)?$|^slide-in-from-(top|bottom|left|right)(-.+)?$|^\[--tw-enter-blur:[\d.]+px\]$/;
const DURATION_RE = /^duration-(\d+)$/;
const DELAY_RE = /^delay-(\d+)$/;
const EASE_RE = /^ease-(linear|in|out|in-out)$/;
/** Animation classes the tab did not write: shown as "Custom, from code" and never rewritten. */
const ANIMATION_RE = /^animate-|^\[animation[\w-]*:/;

const tokensOf = (classes: string | null | undefined) => (classes || '').split(/\s+/).filter(Boolean);
const lastSegment = (token: string) => token.slice(token.lastIndexOf(':') + 1);
const hasTransition = (tokens: string[]) => tokens.some(t => /^transition(-|$)/.test(t));

function isCustom(token: string): boolean {
  if (FIXED.has(token)) return false;
  if (!token.includes(':') || token.startsWith('[')) return ANIMATION_RE.test(token);
  // A variant on an animation class (md:animate-in, motion-safe:animate-x): not one the tab can edit.
  const base = lastSegment(token);
  return ANIMATION_RE.test(base) || FIXED.has(base) || START_RE.test(base);
}

export function readMotion(classes: string | null | undefined): { state: MotionState; custom: string[] } {
  const tokens = tokensOf(classes);
  const custom = tokens.filter(isCustom);
  const has = (t: string) => tokens.includes(t);
  const num = (re: RegExp) => { const t = tokens.find(x => re.test(x)); return t ? Number(re.exec(t)![1]) : null; };
  const trigger: MotionTrigger = !has('animate-in') ? 'none' : has(SCROLL[0]) ? 'scroll' : 'load';
  const fadeToken = tokens.find(t => /^fade-in(-\d+)?$/.test(t));
  const zoomToken = tokens.find(t => /^zoom-in(-\d+)?$/.test(t));
  const slideMatch = tokens.map(t => /^slide-in-from-(top|bottom|left|right)(?:-(.+))?$/.exec(t)).find(Boolean);
  const blur = num(/^\[--tw-enter-blur:([\d.]+)px\]$/);
  const ease = tokens.map(t => EASE_RE.exec(t)?.[1]).find(Boolean) as MotionEase | undefined;
  return {
    state: {
      trigger,
      fade: fadeToken ? Number(fadeToken.slice('fade-in-'.length) || 0) : null,
      slide: slideMatch ? { dir: slideMatch[1] as SlideDir, distance: slideMatch[2] ?? '' } : null,
      zoom: zoomToken ? Number(zoomToken.slice('zoom-in-'.length) || 0) : null,
      blur,
      duration: num(DURATION_RE) ?? (trigger === 'scroll' ? MOTION_DEFAULTS.duration : PLUGIN_DURATION_MS),
      delay: num(DELAY_RE) ?? 0,
      ease: ease ?? MOTION_DEFAULTS.ease,
    },
    custom,
  };
}

/** The element's classes with its motion replaced by `state` (None removes it). Other classes keep their order. */
export function writeMotion(classes: string | null | undefined, state: MotionState): string {
  const tokens = tokensOf(classes);
  const transition = hasTransition(tokens);
  // Timing classes are shared with transitions: replaced while a trigger uses them, kept for a transition otherwise.
  const ownsDuration = state.trigger === 'load' || !transition;
  const ownsEase = state.trigger !== 'none' || !transition;
  const rest = tokens.filter(t => !(FIXED.has(t) || START_RE.test(t)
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
    `ease-${state.ease}`,
    ...(state.trigger === 'scroll' ? SCROLL : []),
    REDUCE,
  ].filter((t): t is string => !!t);
  return [...rest, ...motion].join(' ');
}

const EASE_CSS: Record<MotionEase, string> = {
  linear: 'linear', in: 'cubic-bezier(0.4, 0, 1, 1)', out: 'cubic-bezier(0, 0, 0.2, 1)', 'in-out': 'cubic-bezier(0.4, 0, 0.2, 1)',
};

/** A Tailwind spacing key as CSS: '6' → 1.5rem, '1/2' → 50%, 'px' → 1px, '' and 'full' → 100%. */
function spacingCss(key: string): string {
  if (!key || key === 'full') return '100%';
  if (key === 'px') return '1px';
  const fraction = /^(\d+)\/(\d+)$/.exec(key);
  if (fraction) return `${(Number(fraction[1]) / Number(fraction[2])) * 100}%`;
  return /^\d+(\.\d+)?$/.test(key) ? `${Number(key) * 0.25}rem` : key.replace(/^\[|\]$/g, '');
}

export interface MotionPreview {
  from: { opacity?: string; transform?: string; filter?: string };
  duration: number;
  delay: number;
  easing: string;
}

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
  return { from, duration: scroll ? MOTION_DEFAULTS.duration : state.duration, delay: scroll ? 0 : state.delay, easing: EASE_CSS[state.ease] };
}

/** Warnings for the panel: the enter keyframe replaces the element's own transform at the start, and duration, delay
 *  and ease also time the element's transitions. */
export function motionNotes(classes: string | null | undefined): { ownTransform: boolean; transition: boolean } {
  const tokens = tokensOf(classes);
  return {
    ownTransform: tokens.some(t => /^-?(translate|scale|rotate|skew)-|^transform$/.test(lastSegment(t))),
    transition: hasTransition(tokens),
  };
}
