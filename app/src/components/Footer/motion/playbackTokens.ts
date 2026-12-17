/**
 * Token codec shared by the playback reader and the class writer. A binding is decoded as a complete set: reserved
 * tokens only count together with a valid mode marker and matching longhands, so hand edits keep their source intact.
 */
import { splitToken, type Definition, type Mode } from './playbackSource';
import type { Binding } from './playbackIndex';

export type DecodedPlayback = Pick<
  Binding, 'mode' | 'timeline' | 'range' | 'detached' | 'clock' | 'generatedScroll' | 'problem'
>;

const clockTokens = (mode: Mode, ms: number) => [
  '[--sq-motion-play:' + mode + ']',
  '![animation-duration:' + (mode === 'scroll' ? 'auto' : ms + 'ms') + ']',
  '![animation-iteration-count:' + (mode === 'loop' ? 'infinite' : '1') + ']',
];
const remember = (payload: string) => '[--sq-motion-timeline:timeline(' + payload + ')]';
const savedRange = (payload: string) => '[--sq-motion-range:' + payload + ']';
const generated = ['[animation-timeline:view()]', '[animation-range:cover_0%_cover_50%]'];
const DETACHED = '[--sq-motion-detached:1]';

const NATIVE_TIMELINE_RE = /^\[animation-timeline:([\s\S]+)\]$/;
const NATIVE_RANGE_RE = /^\[animation-range:([\s\S]+)\]$/;
const REMEMBER_RE = /^\[--sq-motion-timeline:timeline\(([\s\S]+)\)\]$/;
const SAVED_RANGE_RE = /^\[--sq-motion-range:([\s\S]+)\]$/;
const PLAY_RE = /^\[--sq-motion-play:(once|loop|scroll)\]$/;
const DETACHED_RE = /^\[--sq-motion-detached:1\]$/;
const DURATION_RE = /^(!?)\[animation-duration:([\s\S]+)\]$/;
const ITERATION_RE = /^(!?)\[animation-iteration-count:([\s\S]+)\]$/;
const RESERVED_RE = /^!?\[--sq-motion-/;

const positive = (n: number | null | undefined): number | null => (n != null && n > 0 ? n : null);
const durationMs = (value: string): number | null => {
  const m = /^(\d+\.?\d*|\.\d+)ms$/.exec(value);
  return m ? parseFloat(m[1]) : null;
};

/** Decodes one binding's utilities (prefix already removed) into its playback state. */
export function decodeTokens(tokens: string[], def: Definition): DecodedPlayback {
  const problems: string[] = [];
  const fail = (reason: string) => { if (!problems.includes(reason)) problems.push(reason); };
  const animationUtilities = tokens.filter(token => /^!?animate-/.test(token));
  if (animationUtilities.length > 1) fail(`multiple animation utilities in one prefix (${animationUtilities.length})`);

  const plays: Mode[] = [];
  const remembers: string[] = [];
  const savedRanges: string[] = [];
  const nativeTimelines: string[] = [];
  const nativeRanges: string[] = [];
  const durations: { important: boolean; value: string }[] = [];
  const iterations: { important: boolean; value: string }[] = [];
  let detachedCount = 0;

  for (const utility of tokens) {
    const play = PLAY_RE.exec(utility);
    if (play) { plays.push(play[1] as Mode); continue; }
    if (DETACHED_RE.test(utility)) { detachedCount++; continue; }
    const remembered = REMEMBER_RE.exec(utility);
    if (remembered) { remembers.push(remembered[1]); continue; }
    const saved = SAVED_RANGE_RE.exec(utility);
    if (saved) { savedRanges.push(saved[1]); continue; }
    if (RESERVED_RE.test(utility)) { fail(`conflicting use of reserved playback property ${utility}`); continue; }
    const timeline = NATIVE_TIMELINE_RE.exec(utility);
    if (timeline) { nativeTimelines.push(timeline[1]); continue; }
    const range = NATIVE_RANGE_RE.exec(utility);
    if (range) { nativeRanges.push(range[1]); continue; }
    const duration = DURATION_RE.exec(utility);
    if (duration) { durations.push({ important: duration[1] === '!', value: duration[2] }); continue; }
    const iteration = ITERATION_RE.exec(utility);
    if (iteration) { iterations.push({ important: iteration[1] === '!', value: iteration[2] }); continue; }
    const competing = /^!?\[animation-([a-z-]+):/.exec(utility);
    if (competing) {
      const prop = competing[1];
      fail(utility.startsWith('!')
        ? `important animation-${prop} longhand conflicts with playback: ${utility}`
        : `unsupported competing animation-${prop} longhand: ${utility}`);
      continue;
    }
  }

  const duplicate = (count: number) => { if (count > 1) fail(`duplicate playback tokens (${count})`); };
  duplicate(plays.length);
  duplicate(detachedCount);
  duplicate(remembers.length);
  duplicate(savedRanges.length);
  duplicate(nativeTimelines.length);
  duplicate(nativeRanges.length);
  duplicate(durations.length);
  duplicate(iterations.length);
  if (durations.some(d => !d.important)) fail(`conflicting animation-duration longhand ${durations.find(d => !d.important)!.value}`);
  if (iterations.some(i => !i.important)) fail(`conflicting animation-iteration-count longhand ${iterations.find(i => !i.important)!.value}`);

  const clockMs = positive(def.ms) ?? 1000;
  const expectedDuration = (mode: Mode) => (mode === 'scroll' ? 'auto' : `${clockMs}ms`);
  const expectedIterations = (mode: Mode) => (mode === 'loop' ? 'infinite' : '1');

  const rememberPayload = remembers[0] ?? null;
  const savedRangePayload = savedRanges[0] ?? null;
  const nativeTimeline = nativeTimelines[0] ?? null;
  const nativeRange = nativeRanges[0] ?? null;
  const detached = detachedCount > 0;

  let mode: Mode;
  let timeline: string | null = null;
  let range: string | null = null;
  let generatedScroll = false;
  let clock: number | null = positive(def.ms);

  if (plays.length > 0) {
    mode = plays[0];
    const duration = durations[0];
    const iteration = iterations[0];
    if (!duration) fail('incomplete playback override bundle: missing animation-duration');
    if (!iteration) fail('incomplete playback override bundle: missing animation-iteration-count');
    if (duration && duration.value !== expectedDuration(mode)) {
      fail(/^(?:auto|-?(?:\d+\.?\d*|\.\d+)m?s)$/.test(duration.value)
        ? `conflicting animation-duration override ${duration.value}`
        : `unsupported animation-duration expression ${duration.value}`);
    }
    if (iteration && iteration.value !== expectedIterations(mode)) {
      fail(/^(?:infinite|\d+\.?\d*|\.\d+)$/.test(iteration.value)
        ? `conflicting animation-iteration-count override ${iteration.value}`
        : `unsupported animation-iteration-count expression ${iteration.value}`);
    }
    const matchingOverrides = durations.length === 1 && iterations.length === 1
      && !!duration && !!iteration
      && duration.value === expectedDuration(mode)
      && iteration.value === expectedIterations(mode)
      && durations.every(d => d.important) && iterations.every(i => i.important);
    const ms = duration ? durationMs(duration.value) : null;
    if (ms !== null && ms > 0) clock = ms;

    if (mode === 'scroll') {
      if (remembers.length || savedRanges.length) fail('conflicting saved scroll tokens with scroll playback');
      timeline = nativeTimeline ?? rememberPayload;
      range = nativeRange ?? savedRangePayload;
      const pair = timeline === 'view()' && range === 'cover_0%_cover_50%';
      if (!pair) {
        if (!nativeTimeline || !nativeRange) fail('incomplete generated scroll markers');
        else fail('unsupported generated scroll timeline or range');
      }
      generatedScroll = problems.length === 0 && pair && matchingOverrides && plays.length === 1
        && remembers.length === 0 && savedRanges.length === 0;
    } else {
      if (remembers.length) {
        if (nativeTimelines.length) fail('conflicting animation-timeline with time playback');
        if (nativeRanges.length) fail('conflicting animation-range with time playback');
        timeline = rememberPayload;
        range = savedRangePayload;
      } else {
        if (savedRanges.length) fail('saved animation-range without saved timeline');
        if (nativeTimelines.length) fail('conflicting animation-timeline with time playback');
        if (nativeRanges.length) fail('conflicting animation-range with time playback');
        timeline = rememberPayload ?? nativeTimeline;
        range = savedRangePayload ?? nativeRange;
      }
    }
  } else {
    if (remembers.length || savedRanges.length) fail('incomplete playback override bundle: missing --sq-motion-play');
    if (durations.length) fail('conflicting animation-duration longhand without --sq-motion-play');
    if (iterations.length) fail('conflicting animation-iteration-count longhand without --sq-motion-play');
    if (remembers.length && nativeTimelines.length) fail('conflicting animation-timeline and saved timeline');
    if (savedRanges.length && nativeRanges.length) fail('conflicting animation-range and saved range');
    timeline = nativeTimeline ?? rememberPayload;
    range = nativeRange ?? savedRangePayload;
    mode = timeline !== null ? 'scroll' : def.iterations === Infinity ? 'loop' : 'once';
  }

  return {
    mode, timeline, range, detached, clock, generatedScroll,
    problem: problems.length ? problems.join('; ') : null,
  };
}

type Span = { start: number; end: number; prefix: string; utility: string };
function tokenSpans(classes: string): Span[] {
  const spans: Span[] = [];
  const re = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(classes))) {
    const [prefix, utility] = splitToken(match[0]);
    spans.push({ start: match.index, end: match.index + match[0].length, prefix, utility });
  }
  return spans;
}

type Change = { start: number; end: number; text: string };
const applyChanges = (src: string, changes: Change[]): string => {
  const sorted = [...changes].sort((a, b) => (b.start - a.start) || (b.end - a.end));
  let out = src;
  for (const change of sorted) out = out.slice(0, change.start) + change.text + out.slice(change.end);
  return out;
};

function validateGenerated(def: Definition): void {
  if (def.problem) throw new Error(def.problem);
  if (def.delay !== 0) throw new Error('This animation has a delay and cannot use scroll playback.');
  if (def.direction !== 'normal') throw new Error(`This animation direction ${def.direction} cannot use scroll playback.`);
  if (positive(def.ms) === null) throw new Error('This animation has no positive duration for scroll playback.');
}

/** Rewrites one binding's classes for a new mode, preserving unrelated tokens and whitespace. */
export function rewriteTokens(classes: string, b: Binding, mode: Mode, detach: boolean): string {
  if (mode === b.mode) return classes;
  const mine = tokenSpans(classes).filter(t => t.prefix === b.prefix);
  const utilitySpan = mine.find(t => t.utility === b.utility);
  if (!utilitySpan) throw new Error('Animation utility is missing.');
  const playSpan = mine.find(t => PLAY_RE.test(t.utility));
  const durationSpan = mine.find(t => /^!\[animation-duration:[\s\S]+\]$/.test(t.utility));
  const iterationSpan = mine.find(t => /^!\[animation-iteration-count:[\s\S]+\]$/.test(t.utility));
  const detachedSpan = mine.find(t => t.utility === DETACHED);
  const allClocks = !!playSpan && !!durationSpan && !!iterationSpan;
  const lastClockEnd = allClocks ? Math.max(playSpan!.end, durationSpan!.end, iterationSpan!.end) : utilitySpan.end;
  const detachedExtra = detach && !detachedSpan ? [DETACHED] : [];
  const ms = positive(b.clock) ?? positive(b.def.ms) ?? 1000;
  const literalMode: Mode = b.def.iterations === Infinity ? 'loop' : 'once';
  const changes: Change[] = [];

  const replaceToken = (span: Span, utility: string) => {
    changes.push({ start: span.start, end: span.end, text: b.prefix + utility });
  };
  const removeToken = (span: Span) => {
    const start = span.start > 0 && classes[span.start - 1] === ' ' ? span.start - 1 : span.start;
    changes.push({ start, end: span.end, text: '' });
  };
  const insertAfter = (pos: number, utilities: string[]) => {
    if (!utilities.length) return;
    changes.push({ start: pos, end: pos, text: utilities.map(u => ' ' + b.prefix + u).join('') });
  };
  const putClock = (target: Mode) => {
    const next = clockTokens(target, ms);
    if (allClocks) {
      [playSpan!, durationSpan!, iterationSpan!].forEach((span, i) => replaceToken(span, next[i]));
      insertAfter(lastClockEnd, detachedExtra);
    } else {
      insertAfter(utilitySpan.end, [...next, ...detachedExtra]);
    }
  };
  const removeClock = () => {
    [playSpan, durationSpan, iterationSpan].forEach(span => { if (span) removeToken(span); });
    insertAfter(utilitySpan.end, detachedExtra);
  };

  if (b.mode === 'scroll') {
    if (b.generatedScroll) {
      for (const utility of generated) {
        const span = mine.find(t => t.utility === utility);
        if (span) removeToken(span);
      }
      if (mode === literalMode) removeClock();
      else putClock(mode);
    } else {
      if (b.timeline === null) throw new Error('Animation timeline is missing.');
      const timelineSpan = mine.find(t => t.utility === `[animation-timeline:${b.timeline}]`);
      if (!timelineSpan) throw new Error('Animation timeline is missing.');
      replaceToken(timelineSpan, remember(b.timeline));
      if (b.range !== null) {
        const rangeSpan = mine.find(t => t.utility === `[animation-range:${b.range}]`);
        if (!rangeSpan) throw new Error('Animation range is missing.');
        replaceToken(rangeSpan, savedRange(b.range));
      }
      insertAfter(utilitySpan.end, [...clockTokens(mode, ms), ...detachedExtra]);
    }
  } else if (mode === 'scroll') {
    const savedTimeline = b.timeline;
    if (savedTimeline !== null) {
      const timelineSpan = mine.find(t => t.utility === remember(savedTimeline));
      if (!timelineSpan) throw new Error('Saved animation timeline is missing.');
      replaceToken(timelineSpan, `[animation-timeline:${savedTimeline}]`);
      const savedPayload = b.range;
      if (savedPayload !== null) {
        const rangeSpan = mine.find(t => t.utility === savedRange(savedPayload));
        if (!rangeSpan) throw new Error('Saved animation range is missing.');
        replaceToken(rangeSpan, `[animation-range:${savedPayload}]`);
      }
      removeClock();
    } else {
      validateGenerated(b.def);
      const next = clockTokens('scroll', ms);
      if (allClocks) {
        [playSpan!, durationSpan!, iterationSpan!].forEach((span, i) => replaceToken(span, next[i]));
        insertAfter(lastClockEnd, [...generated, ...detachedExtra]);
      } else {
        insertAfter(utilitySpan.end, [...next, ...generated, ...detachedExtra]);
      }
    }
  } else if (b.timeline !== null || mode !== literalMode) {
    putClock(mode);
  } else {
    removeClock();
  }

  return applyChanges(classes, changes);
}
