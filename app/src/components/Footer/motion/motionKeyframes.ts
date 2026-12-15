/**
 * Motion tab model (design: docs/plans/2026-12-14-motion-keyframes-design.md, v3: 2026-12-14-motion-v3-design.md): an
 * element's animation as key points on a time or scroll axis. Each key point holds CSS declarations; the pose (x, y,
 * scale, rotate, opacity, blur) is a view of them for the Animations section and canvas drag.
 * Own motions: one Tailwind class on the element, and `@keyframes sq-*` in a `<style is:global>` block at the end of
 * the same .astro file. The keyframes run 0% to 100% from the first key point to the last; the class places that span
 * (time: delay and duration, scroll: an animation range).
 * Found motions: keyframes in a Tailwind part the page already runs (keyframeSources.ts); the page's timing places them.
 */
import { parseClasses } from '@/components/DesignBar/utils';
import { EASES, REDUCE, TIMELINE, readMotion, stripMotion, type MotionEase, type MotionState } from './motionClasses';
import { camel, type SourceKeyframe } from './keyframeSources';

export type MotionAxis = 'time' | 'scroll';
/** CSS declarations by property name: kebab-case, custom properties as written. */
export type Css = Record<string, string>;
/** px offsets, % scale and opacity, deg rotation, px blur: the Animations section's fields, read from a point's CSS. */
export interface Pose { x: number; y: number; scale: number; rotate: number; opacity: number; blur: number }
export const NEUTRAL: Pose = { x: 0, y: 0, scale: 100, rotate: 0, opacity: 100, blur: 0 };
const FIELDS = Object.keys(NEUTRAL) as (keyof Pose)[];
/** Each pose field's CSS property: x and y share translate. */
export const PROP_OF: Record<keyof Pose, string> = { x: 'translate', y: 'translate', scale: 'scale', rotate: 'rotate', opacity: 'opacity', blur: 'filter' };
const POSE_PROPS = [...new Set(Object.values(PROP_OF))];
/**
 * `at`: ms from page load (time) or % of the element's trip (scroll). `ease` runs to the next point.
 * `pairGap`: read from a stop pair (the point before holds until here); written back as a pair with this gap (0 to 1).
 * `timing`: a found stop's `animation-timing-function` as written (`linear`, `ease-in`), written back while `ease` is unchanged.
 */
export interface KeyPoint { at: number; css: Css; ease: MotionEase; pairGap?: number; timing?: string }
/** A found motion: keyframes in a Tailwind part, run by the page. `start` and `end` place its 0% and 100% on the axis;
 *  the timing is the page's and stays read-only (design decision 13). */
/** `approx`: the page sets the scroll range in px; the row spans the whole ruler. `easing`: the timing function the
 *  page gives stops without their own (absent = linear). `direction`: the page's animation-direction (absent = normal). */
export interface Found { source: SourceKeyframe; start: number; end: number; pseudo: string | null; approx?: boolean; easing?: string; direction?: string }
export interface Motion { name: string; axis: MotionAxis; loop: boolean; points: KeyPoint[]; found?: Found }
/** One animation the page runs, as the bridge reports it (MOTION_QUERY 'animations'). */
export interface FoundAnimation { key: string; name: string; pseudo: string | null; axis: MotionAxis; start: number; end: number; loop: boolean; approx?: boolean; easing?: string; direction?: string }
/** The first and the last key point's `at`. */
export const ends = (m: Motion) => [m.points[0].at, m.points[m.points.length - 1].at] as const;
/** Where 0% and 100% of the keyframes sit on the axis. */
export const span = (m: Motion) => (m.found ? [m.found.start, m.found.end] as const : ends(m));

const SQ_RE = /^animate-\[(sq-[a-z0-9-]+)((?:_[^_\]]+)*)\]$/;
const RANGE_RE = /^\[animation-range:cover(?:_([\d.]+)%_cover_([\d.]+)%)?\]$/;
const isOwn = (t: string) => SQ_RE.test(t) || t === TIMELINE || RANGE_RE.test(t);

/** v on a grid of `step`. A step under 1 divides by 1/step: 95 × 0.01 is 0.9500000000000001, 95 / 100 is 0.95. */
export const round = (v: number, step = 1) => (step < 1 ? Math.round(v / step) / Math.round(1 / step) : Math.round(v / step) * step);
const num = (v: number) => String(round(v, 0.01));
/** A stop selector for an offset, to 0.001%: 0.26407 is '26.407%'. */
export const pct = (offset: number) => `${round(offset * 100, 0.001)}%`;
export const sameCss = (a: Css, b: Css) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => b[k] === a[k]);
};
/** Two stops closer than this (0.2%) whose first repeats the stop before it are one hold point. */
const PAIR_GAP = 0.002;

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
  const [first, last] = ends(m);
  if (m.axis === 'scroll') return [`animate-[${m.name}_auto_linear_both]`, TIMELINE, `[animation-range:cover_${num(first)}%_cover_${num(last)}%]`, REDUCE];
  return [`animate-[${m.name}_${num(last - first)}ms_linear_${num(first)}ms${m.loop ? '_infinite' : ''}_both]`, REDUCE];
}

/** The element's classes with its motion replaced (null removes it). A v1 entrance goes too; others keep their order. */
export function writeMotionClasses(classes: string, m: Motion | null): string {
  const tokens = parseClasses(classes).filter(t => !isOwn(t));
  const rest = tokens.includes('animate-in') ? stripMotion(tokens) : tokens.filter(t => t !== REDUCE);
  return [...rest, ...(m ? motionTokens(m) : [])].join(' ');
}

// ── The keyframes (own motions, CSS text) ──

/** A stop as the readers give it: one offset (0 to 1) and its declarations. */
export interface Stop { offset: number; css: Css }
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
      const props = decls.split(';').map(d => d.split(':')).filter(d => d.length >= 2)
        .map(([k, ...v]) => [k.trim(), v.join(':').trim()] as [string, string]);
      for (const s of selectors.split(',').map(x => x.trim())) {
        stops.push({ offset: s === 'from' ? 0 : s === 'to' ? 1 : parseFloat(s) / 100, css: Object.fromEntries(props) });
      }
    }
    found.set(m[1], { start, end, stops: stops.filter(s => Number.isFinite(s.offset)).sort((a, b) => a.offset - b.offset) });
  }
  return found;
}

// ── Pose view ──

/** One pose property's CSS value as fields; undefined = a value the fields cannot show (calc(), var(), 3D). */
function parsePose(prop: string, value: string): Partial<Pose> | undefined {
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
    default: return undefined;
  }
}

/** The pose fields a point's CSS sets as numbers. */
export function poseFieldsOf(css: Css): Partial<Pose> {
  const out: Partial<Pose> = {};
  for (const prop of POSE_PROPS) if (prop in css) Object.assign(out, parsePose(prop, css[prop]) ?? {});
  return out;
}

/** Pose properties a point sets that the fields cannot show: kept as text until the user edits them (decision 8). */
export const rawPoseProps = (css: Css) => POSE_PROPS.filter(p => p in css && !parsePose(p, css[p]));

/** CSS for pose fields; x and y share translate. */
export function poseCss(pose: Pose, fields: (keyof Pose)[]): Css {
  const out: Css = {};
  if (fields.includes('x') || fields.includes('y')) out.translate = `${num(pose.x)}px ${num(pose.y)}px`;
  if (fields.includes('scale')) out.scale = num(pose.scale / 100);
  if (fields.includes('rotate')) out.rotate = `${num(pose.rotate)}deg`;
  if (fields.includes('opacity')) out.opacity = num(pose.opacity / 100);
  if (fields.includes('blur')) out.filter = `blur(${num(pose.blur)}px)`;
  return out;
}

/**
 * The pose at `at`. Each field runs straight between the points that set it and holds past the ends; a hold segment
 * keeps the pose of the point it starts at. A field the first or last point leaves out is the element's own look
 * there (CSS's implicit 0% and 100% stops). Fields no point sets are neutral.
 */
export function poseAt(points: KeyPoint[], at: number): Pose {
  let i = -1;
  for (let j = 0; j < points.length; j++) if (points[j].at <= at) i = j;
  if (i >= 0 && i < points.length - 1 && points[i].ease === 'hold' && at > points[i].at) return poseAt(points, points[i].at);
  const known = points.map(p => poseFieldsOf(p.css));
  const pose = { ...NEUTRAL };
  for (const f of FIELDS) {
    const has = points.flatMap((p, j) => (known[j][f] === undefined ? [] : [{ at: p.at, v: known[j][f]! }]));
    if (!has.length) continue;
    if (known[0][f] === undefined) has.unshift({ at: points[0].at, v: NEUTRAL[f] });
    if (known[known.length - 1][f] === undefined) has.push({ at: points[points.length - 1].at, v: NEUTRAL[f] });
    const b = has.findIndex(q => q.at >= at);
    if (b === 0) pose[f] = has[0].v;
    else if (b < 0) pose[f] = has[has.length - 1].v;
    else pose[f] = round(has[b - 1].v + ((has[b].v - has[b - 1].v) * (at - has[b - 1].at)) / (has[b].at - has[b - 1].at), 0.1);
  }
  return pose;
}

// ── Reading ──

const EASE_OF_CSS = new Map<string, MotionEase>([
  ...(Object.keys(EASES) as MotionEase[]).filter(e => EASES[e].css).map(e => [EASES[e].css.replace(/\s/g, ''), e] as [string, MotionEase]),
  ['ease-in', 'in'], ['ease-out', 'out'], ['ease-in-out', 'in-out'], ['ease', 'in-out'],
  ['steps(1,end)', 'hold'], ['steps(1)', 'hold'], ['steps(1,jump-end)', 'hold'],
]);
const easeOfCss = (timing: string) => EASE_OF_CSS.get(timing.replace(/\s/g, ''));
/** The ease a found motion's stops have when they set none: the page's animation-timing-function. */
const baseEase = (m: Pick<Motion, 'found'>): MotionEase => (m.found?.easing ? easeOfCss(m.found.easing) ?? 'code' : 'linear');

/**
 * Key points of keyframe stops placed on the axis from `start` (0%) to `end` (100%); null = an own motion's easing the
 * tab cannot name (a found motion keeps it as 'code'). A stop's `animation-timing-function` is its segment's ease. A stop pair under 0.2% apart whose first stop
 * repeats the stop before it is one point, and the segment before it holds. `step` (own motions) rounds `at` and adds
 * CSS's implicit 0% and 100% stops at the element's own look; found motions keep exact offsets so their stops write back
 * unchanged.
 */
/** `base`: the ease of a stop without its own timing function (a found animation's default, else linear). */
export function pointsOf(stops: Stop[], start: number, end: number, step?: number, base: MotionEase = 'linear'): KeyPoint[] | null {
  // `timing`: the stop writes its own easing. A timed stop never merges into a pair: the writer would drop its easing.
  const parsed: { offset: number; css: Css; ease: MotionEase; timing?: string; pairGap?: number }[] = [];
  for (const s of [...stops].sort((a, b) => a.offset - b.offset)) {
    const { 'animation-timing-function': timing, ...css } = s.css;
    const ease = timing === undefined ? base : easeOfCss(timing) ?? (step === undefined ? 'code' : undefined);
    if (!ease) return null;
    const same = parsed.find(p => p.offset === s.offset);
    if (same) { same.css = { ...same.css, ...css }; if (timing !== undefined) { same.ease = ease; same.timing = timing; } }
    else parsed.push({ offset: s.offset, css: { ...css }, ease, timing });
  }
  for (let i = 2; i < parsed.length; i++) {
    const [a, b, c] = [parsed[i - 2], parsed[i - 1], parsed[i]];
    if (c.offset - b.offset >= PAIR_GAP || a.timing !== undefined || b.timing !== undefined || !sameCss(a.css, b.css)) continue;
    a.ease = 'hold';
    c.pairGap = c.offset - b.offset;
    parsed.splice(i - 1, 1);
    i--;
  }
  if (step !== undefined) {
    const used = FIELDS.filter(f => parsed.some(p => poseFieldsOf(p.css)[f] !== undefined));
    if (!parsed.some(p => p.offset === 0)) parsed.unshift({ offset: 0, css: poseCss(NEUTRAL, used), ease: 'linear' });
    if (!parsed.some(p => p.offset === 1)) parsed.push({ offset: 1, css: poseCss(NEUTRAL, used), ease: 'linear' });
  }
  const points: KeyPoint[] = [];
  for (const p of parsed) {
    const raw = start + p.offset * (end - start);
    const point: KeyPoint = { at: step === undefined ? raw : round(raw, step), css: p.css, ease: p.ease };
    if (p.pairGap !== undefined) point.pairGap = p.pairGap;
    // Own motions are rewritten whole in the tab's format; found stops keep their easing text.
    if (step === undefined && p.timing !== undefined) point.timing = p.timing;
    if (points.length && points[points.length - 1].at === point.at) points[points.length - 1] = point; else points.push(point);
  }
  return points;
}

// ── Writing ──

/** The stops a motion writes, in order. A hold before a pair point writes the pair; any other non-linear ease writes
 *  `animation-timing-function` (a new hold: step-end). */
export function desiredStops(m: Motion): Stop[] {
  const [first, last] = span(m);
  const offsetOf = (at: number) => (last > first ? (at - first) / (last - first) : 0);
  const base = baseEase(m);
  const out: Stop[] = [];
  m.points.forEach((p, i) => {
    const next = m.points[i + 1];
    const pair = p.ease === 'hold' && next?.pairGap !== undefined;
    const css = { ...p.css };
    if (p.timing !== undefined && (easeOfCss(p.timing) ?? 'code') === p.ease) css['animation-timing-function'] = p.timing;
    else if (next && p.ease !== base && !pair) css['animation-timing-function'] = EASES[p.ease].css;
    out.push({ offset: offsetOf(p.at), css });
    if (pair) out.push({ offset: offsetOf(next.at) - next.pairGap!, css: { ...p.css } });
  });
  return out;
}

/** The `@keyframes` block of an own motion, indented for the Starquix style block. A single key point holds from 0% to 100%. */
export function keyframesCss(m: Motion): string {
  const stops = desiredStops(m).map(({ offset, css }) => {
    const decls = Object.entries(css).map(([k, v]) => `${k}: ${v}`);
    return `    ${m.points.length === 1 ? '0%, 100%' : pct(offset)} { ${decls.join('; ')} }`;
  });
  return `  @keyframes ${m.name} {\n${stops.join('\n')}\n  }`;
}

// ── The file ──

const MARK = '/* Starquix motion: edit in the Motion tab */';
const BLOCK_RE = /\n?<style is:global>\s*\/\* Starquix motion[^*]*\*\/([\s\S]*?)<\/style>\n?/;
const lineStartOf = (s: string, i: number) => s.lastIndexOf('\n', i - 1) + 1;
/** The text with its trailing blank space cut to one newline. */
const endLine = (s: string) => s.replace(/\s*$/, '\n');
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
    const lineStart = lineStartOf(out, existing.start);
    const from = /^\s*$/.test(out.slice(lineStart, existing.start)) ? lineStart : existing.start;
    out = out.slice(0, from) + (css ?? '') + out.slice(existing.end + (css || out[existing.end] !== '\n' ? 0 : 1));
  } else if (css) {
    const block = BLOCK_RE.exec(out);
    if (block) {
      const close = block.index + block[0].lastIndexOf('</style>');
      out = `${endLine(out.slice(0, close))}${css}\n${out.slice(close)}`;
    } else {
      out = `${endLine(out)}\n<style is:global>\n  ${MARK}\n${css}\n</style>\n`;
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
    out = out.slice(0, lineStartOf(out, k.start)) + out.slice(out[k.end] === '\n' ? k.end + 1 : k.end);
  }
  const after = BLOCK_RE.exec(out)!;
  return findKeyframes(after[0]).size ? out : `${endLine(out.slice(0, after.index))}${out.slice(after.index + after[0].length)}`;
}

// ── Editing ──

export const newName = (tag: string) =>
  `sq-${tag.toLowerCase().replace(/[^a-z0-9]/g, '') || 'el'}-${Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0')}`;

/** A fresh entrance: from 0 opacity and 24px lower to the element's own look. */
export function defaultMotion(tag: string, axis: MotionAxis): Motion {
  return { name: newName(tag), axis, loop: false, points: [
    { at: 0, css: { translate: '0px 24px', opacity: '0' }, ease: 'out' },
    { at: axis === 'time' ? 700 : 40, css: { translate: '0px 0px', opacity: '1' }, ease: 'linear' },
  ] };
}

export const pointIndexAt = (m: Motion, at: number) =>
  m.points.findIndex(p => Math.abs(p.at - at) < (m.axis === 'time' ? 1 : 0.05));

/** Auto-key: set and remove CSS at `at`, on the key point there or on a new one. A new point holds only what is set:
 *  the browser runs each other property between the points that set it, so the look at `at` does not change. */
export function setCss(m: Motion, at: number, set: Css, remove: string[] = []): Motion {
  let points = m.points;
  let i = pointIndexAt(m, at);
  if (i < 0) {
    // A lone key point has no segment, so its ease reads back from CSS as linear: the first segment eases out.
    if (points.length === 1 && !m.found) points = [{ ...points[0], ease: 'out' }];
    const before = points.filter(p => p.at < at).pop();
    points = [...points, { at, css: {}, ease: before?.ease ?? 'out' }].sort((a, b) => a.at - b.at);
    i = points.findIndex(p => p.at === at);
  }
  return { ...m, points: points.map((p, j) => {
    if (j !== i) return p;
    const css = { ...p.css, ...set };
    for (const prop of remove) delete css[prop];
    return { ...p, css };
  }) };
}

/** Auto-key for the pose fields and canvas drag. Own motions also write every pose property the motion uses on every
 *  point at its current value, as v2 did: their 0% and 100% stops would otherwise show the element's own look. */
export function setPose(m: Motion, at: number, patch: Partial<Pose>): Motion {
  const fields = (Object.keys(patch) as (keyof Pose)[]).flatMap(f => (f === 'x' || f === 'y' ? ['x', 'y'] as const : [f]));
  const next = setCss(m, at, poseCss({ ...poseAt(m.points, at), ...patch }, fields));
  if (m.found) return next;
  const used = FIELDS.filter(f => fields.includes(f) || m.points.some(p => poseFieldsOf(p.css)[f] !== undefined));
  const props = [...new Set(used.map(f => PROP_OF[f]))];
  return { ...next, points: next.points.map(p => (props.every(k => k in p.css) ? p
    : { ...p, css: { ...poseCss(poseAt(m.points, p.at), used), ...p.css } })) };
}

/** A key point moved in time, kept between its neighbours (one step away); a found motion also stays inside its span. */
export function movePoint(m: Motion, index: number, at: number): Motion {
  const step = m.axis === 'time' ? 10 : 0.5;
  const lo = index > 0 ? m.points[index - 1].at + step : m.found ? m.found.start : 0;
  const hi = index < m.points.length - 1 ? m.points[index + 1].at - step : m.found ? m.found.end : m.axis === 'time' ? Infinity : 100;
  const clamped = Math.min(hi, Math.max(lo, at));
  return { ...m, points: m.points.map((p, j) => (j === index ? { ...p, at: clamped } : p)) };
}

/** v1's tailwindcss-animate entrance as two key points; null for a % slide, which has no px value. */
export function fromV1(state: MotionState, tag: string): Motion | null {
  if (state.x?.unit === '%' || state.y?.unit === '%') return null;
  const scroll = state.trigger === 'scroll';
  const start = scroll ? 0 : state.delay;
  const from: Pose = { x: state.x?.v ?? 0, y: state.y?.v ?? 0, scale: state.zoom ?? 100, rotate: 0, opacity: state.fade ?? 100, blur: state.blur ?? 0 };
  const fields = FIELDS.filter(f => from[f] !== NEUTRAL[f]);
  return { name: newName(tag), axis: scroll ? 'scroll' : 'time', loop: false, points: [
    { at: start, css: poseCss(from, fields), ease: state.ease },
    { at: scroll ? 40 : start + state.duration, css: poseCss(NEUTRAL, fields), ease: 'linear' },
  ] };
}

export interface ElementMotion {
  motion: Motion | null;
  /** Animation classes or reasons the tab cannot edit: shown as "Custom". */
  custom: string[];
  /** The element's file, or the page's animation report, has not been read yet. */
  loading?: boolean;
  /** The element's other CSS animations (decision 16). */
  others?: string[];
  /** How many elements run the same found keyframes (decision 12). */
  users?: number;
}

/** The page's animations on an element the tab can edit, the edited one first: the element's own before a
 *  pseudo-element's (decision 16). v2's own sq-* animations are read from their class. */
export function foundOrder(found: FoundAnimation[]): FoundAnimation[] {
  const running = found.filter(f => !f.name.startsWith('sq-'));
  const first = running.find(a => !a.pseudo) ?? running[0];
  return first ? [first, ...running.filter(a => a !== first)] : [];
}

/**
 * An element's motion. In order: v2's own class with its file's keyframes (undefined = not read yet); a found
 * animation from the page's report (null = not reported yet) with the Tailwind part keyframes (undefined = not read
 * yet); a v1 entrance; else the animation classes as custom.
 */
export function readElementMotion(classes: string, keyframes: Map<string, { stops: Stop[] }> | undefined, tag: string,
  found: FoundAnimation[] | null = [], sources?: Map<string, SourceKeyframe>): ElementMotion {
  const tokens = parseClasses(classes);
  const cls = readMotionClass(tokens);
  if (cls) {
    const others = readMotion(tokens.filter(t => !isOwn(t)).join(' ')).custom.filter(t => t !== REDUCE);
    const own = tokens.filter(isOwn);
    if (others.length) return { motion: null, custom: [...own, ...others] };
    if (!keyframes) return { motion: null, custom: [], loading: true };
    const stops = keyframes.get(cls.name)?.stops;
    const points = stops && pointsOf(stops, cls.start, cls.end, cls.axis === 'time' ? 1 : 0.1);
    return points ? { motion: { name: cls.name, axis: cls.axis, loop: cls.loop, points }, custom: [] } : { motion: null, custom: own };
  }
  const [f, ...rest] = foundOrder(found ?? []);
  if (f) {
    const others = rest.map(a => (a.pseudo ? `${a.name} on ${a.pseudo}` : a.name));
    if (!sources) return { motion: null, custom: [], loading: true };
    const source = sources.get(f.name);
    if (!source) return { motion: null, custom: [`${f.name}: keyframes not in a Tailwind part`], others };
    if (source.problem) return { motion: null, custom: [source.problem], others };
    const found: Found = { source, start: f.start, end: f.end, pseudo: f.pseudo, ...(f.approx && { approx: true }),
      ...(f.easing && f.easing !== 'linear' && { easing: f.easing }), ...(f.direction && f.direction !== 'normal' && { direction: f.direction }) };
    const points = pointsOf(source.stops.flatMap(s => s.offsets.map(offset => ({ offset, css: s.css }))), f.start, f.end, undefined, baseEase({ found }));
    if (!points) return { motion: null, custom: [`${f.name}: an easing the tab cannot read`], others };
    return { motion: { name: f.name, axis: f.axis, loop: f.loop, points, found }, custom: [], others };
  }
  const { state, custom } = readMotion(classes);
  if (found === null && custom.some(t => /(^|:)animate-/.test(t))) return { motion: null, custom: [], loading: true };
  if (custom.length || state.trigger === 'none') return { motion: null, custom };
  const motion = fromV1(state, tag);
  return motion ? { motion, custom: [] } : { motion: null, custom: tokens.filter(t => /^(animate-in|slide-in-)/.test(t)) };
}

/** A time on the axis as people read it: seconds, or % of the trip. */
export const formatAt = (axis: MotionAxis, at: number) => (axis === 'time' ? `${(at / 1000).toFixed(2)}s` : `${Math.round(at * 10) / 10}%`);

// ── Canvas preview (Web Animations API) ──

export interface MotionPreviewTiming { keyframes: Record<string, string | number>[]; duration: number; delay: number; iterations: number; pseudo: string | null; direction?: string }

/** Preview ms of a time on the axis: scroll previews 1% as 10 ms. */
export const previewTime = (axis: MotionAxis, at: number) => (axis === 'time' ? at : at * 10);

export function previewOf(m: Motion): MotionPreviewTiming {
  const keyframes: Record<string, string | number>[] = desiredStops(m).map(({ offset, css }) => {
    const { 'animation-timing-function': easing = m.found?.easing ?? 'linear', ...rest } = css;
    return { offset: Math.min(1, Math.max(0, offset)), easing, ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [camel(k), v])) };
  });
  if (keyframes.length === 1) keyframes.push({ ...keyframes[0], offset: 1 });
  const [first, last] = span(m).map(v => previewTime(m.axis, v));
  return { keyframes, delay: first, duration: Math.max(1, last - first), iterations: m.loop ? Infinity : 1, pseudo: m.found?.pseudo ?? null,
    ...(m.found?.direction && { direction: m.found.direction }) };
}
