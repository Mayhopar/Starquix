import { describe, it, expect } from 'vitest';
import {
  readMotionClass, motionTokens, writeMotionClasses, findKeyframes, pointsOf, keyframesCss, upsertKeyframes,
  readElementMotion, setPose, movePoint, poseAt, previewOf, NEUTRAL, type Motion,
} from './motionKeyframes';

const M: Motion = { name: 'sq-h1-3fa2', axis: 'time', loop: false, points: [
  { at: 500, pose: { ...NEUTRAL, y: 24, opacity: 0 }, ease: 'out' },
  { at: 1700, pose: { ...NEUTRAL, x: 120, y: -40, rotate: 8 }, ease: 'linear' },
  { at: 3000, pose: NEUTRAL, ease: 'linear' },
] };
const fileWith = (m: Motion, classes = 'text-5xl') =>
  upsertKeyframes(`---\n---\n<h1 class="${writeMotionClasses(classes, m)}">Hi</h1>\n`, m.name, keyframesCss(m));
const read = (source: string, classes: string) => readElementMotion(classes, findKeyframes(source), 'h1');

describe('the class', () => {
  it('places a time span by delay and duration, a loop by infinite', () => {
    expect(motionTokens(M)).toEqual(['animate-[sq-h1-3fa2_2500ms_linear_500ms_both]', 'motion-reduce:animate-none']);
    expect(motionTokens({ ...M, loop: true })[0]).toBe('animate-[sq-h1-3fa2_2500ms_linear_500ms_infinite_both]');
    expect(readMotionClass(['animate-[sq-h1-3fa2_2.5s_linear_500ms_infinite_both]'])).toEqual({ name: 'sq-h1-3fa2', axis: 'time', loop: true, start: 500, end: 3000 });
  });

  it('places a scroll span by an animation range over the element\'s trip', () => {
    const scroll: Motion = { ...M, axis: 'scroll', points: [{ ...M.points[0], at: 10 }, { ...M.points[2], at: 60 }] };
    expect(motionTokens(scroll)).toEqual(['animate-[sq-h1-3fa2_auto_linear_both]', '[animation-timeline:view()]', '[animation-range:cover_10%_cover_60%]', 'motion-reduce:animate-none']);
    expect(readMotionClass(['animate-[sq-x_auto_linear_both]', '[animation-timeline:view()]', '[animation-range:cover]'])).toMatchObject({ axis: 'scroll', start: 0, end: 100 });
  });

  it('replaces its own classes and a v1 entrance, keeping the rest in order', () => {
    const v1 = 'p-4 animate-in fill-mode-both fade-in duration-700 ease-out motion-reduce:animate-none text-lg';
    expect(writeMotionClasses(v1, M)).toBe('p-4 text-lg animate-[sq-h1-3fa2_2500ms_linear_500ms_both] motion-reduce:animate-none');
    expect(writeMotionClasses(writeMotionClasses('p-4 duration-300', M), null)).toBe('p-4 duration-300');
  });
});

describe('the keyframes', () => {
  it('round-trips time, scroll, a loop and a single key point', () => {
    const scroll: Motion = { ...M, axis: 'scroll', points: [{ ...M.points[0], at: 10 }, { ...M.points[1], at: 35.5 }, { ...M.points[2], at: 60 }] };
    const single: Motion = { ...M, points: [{ at: 0, pose: { ...NEUTRAL, x: 40 }, ease: 'linear' }] };
    for (const m of [M, { ...M, loop: true }, scroll, single]) {
      const source = fileWith(m);
      expect(read(source, writeMotionClasses('text-5xl', m)).motion).toEqual(m);
    }
  });

  it('writes a property only when a key point moves it, then in every stop', () => {
    expect(keyframesCss(M)).toBe([
      '  @keyframes sq-h1-3fa2 {',
      '    0% { translate: 0px 24px; rotate: 0deg; opacity: 0; animation-timing-function: cubic-bezier(0, 0, 0.2, 1) }',
      '    48% { translate: 120px -40px; rotate: 8deg; opacity: 1 }',
      '    100% { translate: 0px 0px; rotate: 0deg; opacity: 1 }',
      '  }',
    ].join('\n'));
    // 95 × 0.01 is 0.9500000000000001 in floating point.
    expect(keyframesCss(setPose(M, 3000, { opacity: 95 }))).toContain('100% { translate: 0px 0px; rotate: 0deg; opacity: 0.95 }');
  });

  it('reads an agent\'s keyframes: from/to, comma lists, missing values, implicit ends', () => {
    const source = `<style>@keyframes sq-p-1 { from, 20% { opacity: 0 } 50% { translate: 10px; scale: 1.5 } to { translate: 0 0 } }</style>`;
    const points = pointsOf(findKeyframes(source).get('sq-p-1')!.stops, { name: 'sq-p-1', axis: 'time', loop: false, start: 0, end: 1000 })!;
    expect(points.map(p => p.at)).toEqual([0, 200, 500, 1000]);
    expect(points[0].pose).toEqual({ ...NEUTRAL, opacity: 0 });
    // 20% has no translate: 2/5 of the way from 0 (from, the element's own place) to 10px at 50%.
    expect(points[1].pose.x).toBeCloseTo(4);
    expect(points[2].pose).toMatchObject({ x: 10, scale: 150, opacity: 37.5 });
    expect(points[3].pose).toEqual(NEUTRAL);
  });

  it('anything else is custom: other units, properties, easings, a hand-coded animation', () => {
    const custom = (body: string) => read(`<style>@keyframes sq-h1-1 { 0% { ${body} } }</style>`, 'animate-[sq-h1-1_1s_linear_0ms_both]').custom;
    expect(custom('translate: 50% 0')).toEqual(['animate-[sq-h1-1_1s_linear_0ms_both]']);
    expect(custom('width: 10px')).toHaveLength(1);
    expect(custom('opacity: 0; animation-timing-function: steps(4)')).toHaveLength(1);
    expect(custom('opacity: 0')).toEqual([]);
    expect(read('', 'lg:motion-safe:animate-edm-scene p-4').custom).toEqual(['lg:motion-safe:animate-edm-scene']);
  });

  it('a file not read yet is loading; a v1 entrance reads as two key points', () => {
    expect(readElementMotion('animate-[sq-h1-1_1s_linear_0ms_both]', undefined, 'h1')).toEqual({ motion: null, custom: [], loading: true });
    const { motion } = readElementMotion('animate-in fade-in slide-in-from-bottom-6 duration-700 delay-150 ease-out', undefined, 'h1');
    expect(motion?.points).toEqual([
      { at: 150, pose: { ...NEUTRAL, y: 24, opacity: 0 }, ease: 'out' },
      { at: 850, pose: NEUTRAL, ease: 'linear' },
    ]);
  });
});

describe('the file', () => {
  const page = '---\n---\n<h1 class="a">Hi</h1>\n';

  it('adds a Starquix style block at the end, then adds to it', () => {
    const one = upsertKeyframes(page, 'sq-h1-1', '  @keyframes sq-h1-1 {\n    0% { opacity: 0 }\n  }');
    expect(one).toBe(`${page}\n<style is:global>\n  /* Starquix motion: edit in the Motion tab */\n  @keyframes sq-h1-1 {\n    0% { opacity: 0 }\n  }\n</style>\n`);
    const two = upsertKeyframes(one.replace('class="a"', 'class="a animate-[sq-h1-1_1s]"'), 'sq-p-2', '  @keyframes sq-p-2 {}');
    expect(findKeyframes(two).size).toBe(2);
    expect(two.match(/<style/g)).toHaveLength(1);
  });

  it('replaces a block where it is, an agent\'s too', () => {
    const agent = `${page}<style>\n  @keyframes sq-h1-1 { 0% { opacity: 0 } }\n</style>\n`.replace('class="a"', 'class="animate-[sq-h1-1_1s]"');
    const next = upsertKeyframes(agent, 'sq-h1-1', '  @keyframes sq-h1-1 { 0% { opacity: 0.5 } }');
    expect(next).toBe(agent.replace('opacity: 0 }', 'opacity: 0.5 }'));
  });

  it('deletes keyframes nothing uses, never the one being written, and the block once empty', () => {
    let source = upsertKeyframes(page, 'sq-h1-1', '  @keyframes sq-h1-1 {}');
    source = upsertKeyframes(source, 'sq-p-2', '  @keyframes sq-p-2 {}');
    // Neither name is in a class in the file: only the one being written survives.
    expect([...findKeyframes(source).keys()]).toEqual(['sq-p-2']);
    expect(upsertKeyframes(source, 'sq-p-2', null)).toBe(page);
  });
});

describe('editing', () => {
  it('auto-key changes the key point at the playhead, or adds one with the pose there', () => {
    expect(setPose(M, 1700, { x: 0 }).points[1].pose.x).toBe(0);
    const added = setPose(M, 1100, { y: 100 });
    expect(added.points.map(p => p.at)).toEqual([500, 1100, 1700, 3000]);
    expect(added.points[1]).toEqual({ at: 1100, pose: { ...poseAt(M.points, 1100), y: 100 }, ease: 'out' });
    expect(poseAt(M.points, 1100)).toMatchObject({ x: 60, opacity: 50 });
    const lone: Motion = { ...M, points: [{ at: 0, pose: NEUTRAL, ease: 'linear' }] };
    expect(setPose(lone, 1000, { y: 10 }).points.map(p => p.ease)).toEqual(['out', 'out']);
  });

  it('a moved key point stays between its neighbours', () => {
    expect(movePoint(M, 1, 9000).points[1].at).toBe(2990);
    expect(movePoint(M, 0, -50).points[0].at).toBe(0);
  });

  it('previews with offsets over the span, delay, and one frame doubled for a single point', () => {
    const p = previewOf({ ...M, loop: true });
    expect(p).toMatchObject({ delay: 500, duration: 2500, iterations: Infinity });
    expect(p.keyframes.map(k => k.offset)).toEqual([0, 0.48, 1]);
    expect(p.keyframes[0]).toMatchObject({ translate: '0px 24px', opacity: '0', easing: 'cubic-bezier(0, 0, 0.2, 1)' });
    expect(previewOf({ ...M, points: [M.points[1]] }).keyframes).toHaveLength(2);
  });
});
