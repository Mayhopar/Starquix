/**
 * Motion tab model (design: docs/plans/2026-12-14-motion-keyframes-design.md): an element's animation as key points
 * on a time or scroll axis. Code form: one Tailwind class on the element, and `@keyframes sq-*` in a
 * `<style is:global>` block at the end of the same .astro file. The keyframes always run 0% to 100% from the first
 * key point to the last; the class places that span (time: delay and duration, scroll: an animation range).
 */
import { parseClasses } from '@/components/DesignBar/utils';
import { EASES, MOTION_DEFAULTS, readMotion, writeMotion, type MotionEase, type MotionState } from './motionClasses';

export type MotionAxis = 'time' | 'scroll';
/** px offsets, % scale and opacity, deg rotation, px blur. */
export interface Pose { x: number; y: number; scale: number; rotate: number; opacity: number; blur: number }
export const NEUTRAL: Pose = { x: 0, y: 0, scale: 100, rotate: 0, opacity: 100, blur: 0 };
const FIELDS = Object.keys(NEUTRAL) as (keyof Pose)[];
/** `at`: ms from page load (time) or % of the element's trip through the screen (scroll). `ease` runs to the next point. */
export interface KeyPoint { at: number; pose: Pose; ease: MotionEase }
export interface Motion { name: string; axis: MotionAxis; loop: boolean; points: KeyPoint[] }

const SQ_RE = /^animate-\[(sq-[a-z0-9-]+)((?:_[^_\]]+)*)\]$/;
const TIMELINE = '[animation-timeline:view()]';
const RANGE_RE = /^\[animation-range:cover(?:_([\d.]+)%_cover_([\d.]+)%)?\]$/;
const REDUCE = 'motion-reduce:animate-none';
const isOwn = (t: string) => SQ_RE.test(t) || t === TIMELINE || RANGE_RE.test(t);

/** v on a grid of `step`. A step under 1 divides by 1/step: 95 × 0.01 is 0.9500000000000001, 95 / 100 is 0.95. */
export const round = (v: number, step = 1) => (step < 1 ? Math.round(v / step) / Math.round(1 / step) : Math.round(v / step) * step);
const num = (v: number) => String(round(v, 0.01)).replace(/\.0+$/, '');

// ── The class ──

interface MotionClass { name: string; axis: MotionAxis; loop: boolean; start: number; end: number }

/** The element's `animate-[sq-…]` class: its name and where its span sits (ms, or % of the trip). */
export function readMotionClass(tokens: string[]): MotionClass | null {
  const token = tokens.find(t => SQ_RE.test(t));
  if (!token) return null;
  const [, name, rest] = SQ_RE.exec(token)!;
  const parts = rest.split('_').filter(Boolean);
  if (tokens.includes(TIMELINE)) {
    const range = tokens.map(t => RANGE_RE.exec(t)).find(Boolean);
    return { name, axis: 'scroll', loop: false, start: Number(range?.[1] ?? 0), end: Number(range?.[2] ?? 100) };
  }
  const [duration = 0, delay = 0] = parts.filter(p => /^[\d.]+m?s$/.test(p)).map(p => parseFloat(p) * (p.endsWith('ms') ? 1 : 1000));
  return { name, axis: 'time', loop: parts.includes('infinite'), start: delay, end: delay + duration };
}

export function motionTokens(m: Motion): string[] {
  const first = m.points[0].at, last = m.points[m.points.length - 1].at;
  if (m.axis === 'scroll') return [`animate-[${m.name}_auto_linear_both]`, TIMELINE, `[animation-range:cover_${num(first)}%_cover_${num(last)}%]`, REDUCE];
  return [`animate-[${m.name}_${num(last - first)}ms_linear_${num(first)}ms${m.loop ? '_infinite' : ''}_both]`, REDUCE];
}

/** The element's classes with its motion replaced (null removes it). A v1 entrance goes too; others keep their order. */
export function writeMotionClasses(classes: string, m: Motion | null): string {
  const tokens = parseClasses(classes).filter(t => !isOwn(t));
  const v1 = readMotion(tokens.join(' ')).state.trigger !== 'none';
  const rest = v1 ? parseClasses(writeMotion(tokens.join(' '), { ...MOTION_DEFAULTS, trigger: 'none' })) : tokens.filter(t => t !== REDUCE);
  return [...rest, ...(m ? motionTokens(m) : [])].join(' ');
}

// ── The keyframes ──

export interface Stop { offset: number; props: Map<string, string> }
const KEYFRAMES_RE = /@keyframes\s+(sq-[a-z0-9-]+)\s*\{/g;

/** The index just past the brace that closes the one at `open`. */
function closeOf(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return i + 1;
  }
  return source.length;
}

/** Every `@keyframes sq-*` in a file's text: its stops and where it sits. */
export function findKeyframes(source: string): Map<string, { start: number; end: number; stops: Stop[] }> {
  const found = new Map<string, { start: number; end: number; stops: Stop[] }>();
  for (const m of source.matchAll(KEYFRAMES_RE)) {
    const start = m.index!, end = closeOf(source, start + m[0].length - 1);
    const body = source.slice(start + m[0].length, end - 1).replace(/\/\*[\s\S]*?\*\//g, '');
    const stops: Stop[] = [];
    for (const [, selectors, decls] of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const props = new Map(decls.split(';').map(d => d.split(':')).filter(d => d.length >= 2)
        .map(([k, ...v]) => [k.trim(), v.join(':').trim()] as [string, string]));
      for (const s of selectors.split(',').map(x => x.trim())) {
        stops.push({ offset: s === 'from' ? 0 : s === 'to' ? 1 : parseFloat(s) / 100, props });
      }
    }
    found.set(m[1], { start, end, stops: stops.filter(s => Number.isFinite(s.offset)).sort((a, b) => a.offset - b.offset) });
  }
  return found;
}

const EASE_OF_CSS = new Map<string, MotionEase>([
  ...(Object.keys(EASES) as MotionEase[]).map(e => [EASES[e].css.replace(/\s/g, ''), e] as [string, MotionEase]),
  ['ease-in', 'in'], ['ease-out', 'out'], ['ease-in-out', 'in-out'], ['ease', 'in-out'],
]);

/** One CSS value as pose fields; undefined = a value the tab cannot edit. */
function parseProp(prop: string, value: string): Partial<Pose> | MotionEase | undefined {
  const v = value.trim();
  const px = (s: string) => (s === '0' ? 0 : /^-?[\d.]+px$/.test(s) ? parseFloat(s) : NaN);
  const ok = (p: Partial<Pose>) => (Object.values(p).every(Number.isFinite) ? p : undefined);
  switch (prop) {
    case 'translate': {
      if (v === 'none') return { x: 0, y: 0 };
      const [x, y = '0', z] = v.split(/\s+/);
      return z === undefined ? ok({ x: px(x), y: px(y) }) : undefined;
    }
    case 'scale': {
      if (v === 'none') return { scale: 100 };
      const [a, b] = v.split(/\s+/);
      const s = (t: string) => (t.endsWith('%') ? parseFloat(t) : parseFloat(t) * 100);
      return b === undefined || s(a) === s(b) ? ok({ scale: s(a) }) : undefined;
    }
    case 'rotate': {
      if (v === 'none' || v === '0') return { rotate: 0 };
      const m = /^(-?[\d.]+)(deg|turn)$/.exec(v);
      return m ? { rotate: parseFloat(m[1]) * (m[2] === 'turn' ? 360 : 1) } : undefined;
    }
    case 'opacity': return ok({ opacity: v.endsWith('%') ? parseFloat(v) : parseFloat(v) * 100 });
    case 'filter': {
      if (v === 'none') return { blur: 0 };
      const m = /^blur\(([^)]*)\)$/.exec(v);
      return m ? ok({ blur: px(m[1].trim()) }) : undefined;
    }
    case 'animation-timing-function': return EASE_OF_CSS.get(v.replace(/\s/g, ''));
    default: return undefined;
  }
}

/**
 * The key points of keyframes placed by their class; null = something the tab cannot edit. Missing 0% and 100% stops
 * are the element's own look (CSS's implicit stops); a property missing from a middle stop takes the value between
 * the neighbours that have it.
 */
export function pointsOf(stops: Stop[], cls: MotionClass): KeyPoint[] | null {
  const parsed: { offset: number; pose: Partial<Pose>; ease: MotionEase }[] = [];
  for (const stop of stops) {
    const pose: Partial<Pose> = {};
    let ease: MotionEase = 'linear';
    for (const [prop, value] of stop.props) {
      const p = parseProp(prop, value);
      if (p === undefined) return null;
      if (typeof p === 'string') ease = p; else Object.assign(pose, p);
    }
    const same = parsed.find(q => q.offset === stop.offset);
    if (same) { Object.assign(same.pose, pose); same.ease = ease; } else parsed.push({ offset: stop.offset, pose, ease });
  }
  if (!parsed.some(p => p.offset === 0)) parsed.unshift({ offset: 0, pose: {}, ease: 'linear' });
  if (!parsed.some(p => p.offset === 1)) parsed.push({ offset: 1, pose: {}, ease: 'linear' });
  for (const p of [parsed[0], parsed[parsed.length - 1]]) p.pose = { ...NEUTRAL, ...p.pose };
  for (const f of FIELDS) {
    parsed.forEach((p, i) => {
      if (p.pose[f] !== undefined) return;
      const a = parsed.slice(0, i).reverse().find(q => q.pose[f] !== undefined)!;
      const b = parsed.slice(i + 1).find(q => q.pose[f] !== undefined)!;
      p.pose[f] = a.pose[f]! + ((b.pose[f]! - a.pose[f]!) * (p.offset - a.offset)) / (b.offset - a.offset);
    });
  }
  const points: KeyPoint[] = [];
  for (const p of parsed) {
    const at = round(cls.start + p.offset * (cls.end - cls.start), cls.axis === 'time' ? 1 : 0.1);
    const point = { at, pose: p.pose as Pose, ease: p.ease };
    if (points.length && points[points.length - 1].at === at) points[points.length - 1] = point; else points.push(point);
  }
  return points;
}

/** The pose fields some key point moves away from neutral. */
export const usedFields = (m: Motion) => FIELDS.filter(f => m.points.some(p => p.pose[f] !== NEUTRAL[f]));
const offsetsOf = (m: Motion) => {
  const first = m.points[0].at, span = m.points[m.points.length - 1].at - first;
  return m.points.map(p => (span ? (p.at - first) / span : 0));
};

function cssOf(pose: Pose, fields: (keyof Pose)[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (fields.includes('x') || fields.includes('y')) out.translate = `${num(pose.x)}px ${num(pose.y)}px`;
  if (fields.includes('scale')) out.scale = num(pose.scale / 100);
  if (fields.includes('rotate')) out.rotate = `${num(pose.rotate)}deg`;
  if (fields.includes('opacity')) out.opacity = num(pose.opacity / 100);
  if (fields.includes('blur')) out.filter = `blur(${num(pose.blur)}px)`;
  return out;
}

/** The `@keyframes` block, indented for the Starquix style block. A single key point holds from 0% to 100%. */
export function keyframesCss(m: Motion): string {
  const fields = usedFields(m);
  const offsets = offsetsOf(m);
  const stops = m.points.map((p, i) => {
    const decls = Object.entries(cssOf(p.pose, fields)).map(([k, v]) => `${k}: ${v}`);
    if (i < m.points.length - 1 && p.ease !== 'linear') decls.push(`animation-timing-function: ${EASES[p.ease].css}`);
    const at = m.points.length === 1 ? '0%, 100%' : `${num(offsets[i] * 100)}%`;
    return `    ${at} { ${decls.join('; ')} }`;
  });
  return `  @keyframes ${m.name} {\n${stops.join('\n')}\n  }`;
}

// ── The file ──

const MARK = '/* Starquix motion: edit in the Motion tab */';
const BLOCK_RE = /\n?<style is:global>\s*\/\* Starquix motion[^*]*\*\/([\s\S]*?)<\/style>\n?/;
const usedOutside = (source: string, name: string, start: number, end: number) =>
  new RegExp(`${name}(?![a-z0-9-])`).test(source.slice(0, start) + source.slice(end));

/**
 * A file's text with `@keyframes name` set to `css` (null deletes it). An existing block is replaced where it is;
 * a new one goes in the Starquix block at the end of the file. Keyframes in that block that nothing in the file uses
 * any more are deleted, and so is the block once empty. The writer lands the class first, so a new name is in use.
 */
export function upsertKeyframes(source: string, name: string, css: string | null): string {
  const existing = findKeyframes(source).get(name);
  let out = source;
  if (existing) {
    const lineStart = out.lastIndexOf('\n', existing.start - 1) + 1;
    const from = /^\s*$/.test(out.slice(lineStart, existing.start)) ? lineStart : existing.start;
    out = out.slice(0, from) + (css ? `${css}` : '') + out.slice(existing.end + (css || out[existing.end] !== '\n' ? 0 : 1));
  } else if (css) {
    const block = BLOCK_RE.exec(out);
    if (block) {
      const close = block.index + block[0].lastIndexOf('</style>');
      out = `${out.slice(0, close).replace(/\s*$/, '\n')}${css}\n${out.slice(close)}`;
    } else {
      out = `${out.replace(/\s*$/, '\n')}\n<style is:global>\n  ${MARK}\n${css}\n</style>\n`;
    }
  }
  const block = BLOCK_RE.exec(out);
  if (!block) return out;
  const unused = [...findKeyframes(block[0]).entries()]
    .filter(([n]) => n !== name)
    .map(([n, k]) => ({ start: block.index + k.start, end: block.index + k.end, n }))
    .filter(k => !usedOutside(out, k.n, k.start, k.end))
    .reverse();
  for (const k of unused) {
    const lineStart = out.lastIndexOf('\n', k.start - 1) + 1;
    out = out.slice(0, lineStart) + out.slice(out[k.end] === '\n' ? k.end + 1 : k.end);
  }
  const after = BLOCK_RE.exec(out)!;
  return findKeyframes(after[0]).size ? out : `${out.slice(0, after.index).replace(/\s*$/, '\n')}${out.slice(after.index + after[0].length)}`;
}

// ── Editing ──

export const newName = (tag: string) =>
  `sq-${tag.toLowerCase().replace(/[^a-z0-9]/g, '') || 'el'}-${Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0')}`;

/** A fresh entrance: from 0 opacity and 24px lower to the element's own look. */
export function defaultMotion(tag: string, axis: MotionAxis): Motion {
  return { name: newName(tag), axis, loop: false, points: [
    { at: 0, pose: { ...NEUTRAL, opacity: 0, y: 24 }, ease: 'out' },
    { at: axis === 'time' ? 700 : 40, pose: NEUTRAL, ease: 'linear' },
  ] };
}

/** The pose at `at`: held before the first point and after the last, straight lines between. */
export function poseAt(points: KeyPoint[], at: number): Pose {
  if (!points.length) return NEUTRAL;
  if (at <= points[0].at) return points[0].pose;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (at > b.at) continue;
    const t = (at - a.at) / (b.at - a.at);
    return Object.fromEntries(FIELDS.map(f => [f, round(a.pose[f] + (b.pose[f] - a.pose[f]) * t, 0.1)])) as unknown as Pose;
  }
  return points[points.length - 1].pose;
}

export const pointIndexAt = (m: Motion, at: number) =>
  m.points.findIndex(p => Math.abs(p.at - at) < (m.axis === 'time' ? 1 : 0.05));

/** Auto-key: change the pose at `at`, adding a key point there when none sits on it. */
export function setPose(m: Motion, at: number, patch: Partial<Pose>): Motion {
  const i = pointIndexAt(m, at);
  if (i >= 0) return { ...m, points: m.points.map((p, j) => (j === i ? { ...p, pose: { ...p.pose, ...patch } } : p)) };
  // A lone key point has no segment, so its ease reads back from CSS as linear: the first segment eases out.
  const points = m.points.length === 1 ? [{ ...m.points[0], ease: 'out' as const }] : m.points;
  const before = points.filter(p => p.at < at).pop();
  const point = { at, pose: { ...poseAt(points, at), ...patch }, ease: before?.ease ?? 'out' };
  return { ...m, points: [...points, point].sort((a, b) => a.at - b.at) };
}

/** A key point moved in time, kept between its neighbours (one step away). */
export function movePoint(m: Motion, index: number, at: number): Motion {
  const step = m.axis === 'time' ? 10 : 0.5;
  const lo = index > 0 ? m.points[index - 1].at + step : 0;
  const hi = index < m.points.length - 1 ? m.points[index + 1].at - step : m.axis === 'time' ? Infinity : 100;
  const clamped = Math.min(hi, Math.max(lo, at));
  return { ...m, points: m.points.map((p, j) => (j === index ? { ...p, at: clamped } : p)) };
}

/** v1's tailwindcss-animate entrance as two key points; null for a % slide, which has no px value. */
export function fromV1(state: MotionState, tag: string): Motion | null {
  if (state.x?.unit === '%' || state.y?.unit === '%') return null;
  const scroll = state.trigger === 'scroll';
  const start = scroll ? 0 : state.delay;
  return { name: newName(tag), axis: scroll ? 'scroll' : 'time', loop: false, points: [
    { at: start, pose: { x: state.x?.v ?? 0, y: state.y?.v ?? 0, scale: state.zoom ?? 100, rotate: 0, opacity: state.fade ?? 100, blur: state.blur ?? 0 }, ease: state.ease },
    { at: scroll ? 40 : start + state.duration, pose: NEUTRAL, ease: 'linear' },
  ] };
}

export interface ElementMotion {
  motion: Motion | null;
  /** Animation classes the tab cannot edit: shown as "Custom animation from code". */
  custom: string[];
  /** The element's file has not been read yet. */
  loading?: boolean;
}

/** An element's motion from its classes and its file's keyframes (undefined = not read yet). */
export function readElementMotion(classes: string, keyframes: Map<string, { stops: Stop[] }> | undefined, tag: string): ElementMotion {
  const tokens = parseClasses(classes);
  const cls = readMotionClass(tokens);
  if (cls) {
    const others = readMotion(tokens.filter(t => !isOwn(t)).join(' ')).custom.filter(t => t !== REDUCE);
    const own = tokens.filter(isOwn);
    if (others.length) return { motion: null, custom: [...own, ...others] };
    if (!keyframes) return { motion: null, custom: [], loading: true };
    const stops = keyframes.get(cls.name)?.stops;
    const points = stops && pointsOf(stops, cls);
    return points ? { motion: { name: cls.name, axis: cls.axis, loop: cls.loop, points }, custom: [] } : { motion: null, custom: own };
  }
  const { state, custom } = readMotion(classes);
  if (custom.length || state.trigger === 'none') return { motion: null, custom };
  const motion = fromV1(state, tag);
  return motion ? { motion, custom: [] } : { motion: null, custom: tokens.filter(t => /^(animate-in|slide-in-)/.test(t)) };
}

/** A time on the axis as people read it: seconds, or % of the trip. */
export const formatAt = (axis: MotionAxis, at: number) => (axis === 'time' ? `${(at / 1000).toFixed(2)}s` : `${Math.round(at * 10) / 10}%`);

// ── Canvas preview (Web Animations API) ──

export interface MotionPreviewTiming { keyframes: Record<string, string | number>[]; duration: number; delay: number; iterations: number }

/** Preview ms of a time on the axis: scroll previews 1% as 10 ms. */
export const previewTime = (axis: MotionAxis, at: number) => (axis === 'time' ? at : at * 10);

export function previewOf(m: Motion): MotionPreviewTiming {
  const fields = usedFields(m);
  const offsets = offsetsOf(m);
  const first = previewTime(m.axis, m.points[0].at);
  const keyframes = m.points.map((p, i) => ({ offset: offsets[i], easing: EASES[p.ease].css, ...cssOf(p.pose, fields) }));
  if (keyframes.length === 1) keyframes.push({ ...keyframes[0], offset: 1 });
  return {
    keyframes, delay: first,
    duration: Math.max(1, previewTime(m.axis, m.points[m.points.length - 1].at) - first),
    iterations: m.loop ? Infinity : 1,
  };
}
