import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mergeSources, partFiles, readPartKeyframes } from './keyframeSources';
import { desiredStops, previewOf, readElementMotion } from './motionKeyframes';
import { rewriteKeyframe } from './keyframeWrite';

const dir = join(__dirname, '__fixtures__/landing');
const read = (f: string) => readFileSync(join(dir, f), 'utf8');
/** Offsets to 6 decimals: 26.417 / 100 is not exactly 0.26417 in floating point. */
const six = (offsets: number[]) => offsets.map(o => Math.round(o * 1e6) / 1e6);

describe('partFiles', () => {
  it('lists the config, then its parts in parts-array order', () => {
    expect(partFiles('tailwind.config.mjs', read('tailwind.config.mjs'))).toEqual([
      'tailwind.config.mjs', 'tailwind/pages.mjs', 'tailwind/mocks.mjs', 'tailwind/mocks-fade.mjs',
      'tailwind/snippets-a.mjs', 'tailwind/snippets-b.mjs', 'tailwind/snippets-c.mjs', 'tailwind/docs.mjs',
    ]);
  });
});

describe('readPartKeyframes', () => {
  it('reads bare camelCase keys, comma selectors and from/to (pages.mjs)', () => {
    const k = readPartKeyframes('tailwind/pages.mjs', read('tailwind/pages.mjs'));
    expect(k.get('dl-z')!.stops.map(s => [six(s.offsets), s.css])).toEqual([
      [[0, 0.499], { 'z-index': '0' }], [[0.5, 1], { 'z-index': '2' }],
    ]);
    expect(k.get('dl-z')!.quote).toBe('');
    expect(k.get('dl-a')!.stops[0].offsets).toEqual([0]);
    expect(k.get('dl-a')!.stops[0].css.translate).toMatch(/^calc\(-1 \* var\(--dl-rx\)/);
  });

  it('reads quoted kebab keys (mocks.mjs) and keeps each keyframe text', () => {
    const src = read('tailwind/mocks.mjs');
    const spin = readPartKeyframes('tailwind/mocks.mjs', src).get('edm-c1-spin1')!;
    expect(spin.quote).toBe('"');
    expect(spin.stops).toHaveLength(6);
    expect(six(spin.stops[2].offsets)).toEqual([0.26417]);
    expect(spin.stops[2].css).toEqual({ opacity: '1', visibility: 'visible', 'max-height': '28px' });
    expect(src.slice(spin.start, spin.end)).toBe(spin.text);
    expect(spin.problem).toBeNull();
  });

  it('marks a keyframe built by code', () => {
    const k = readPartKeyframes('p.mjs', `export default { keyframes: { a: { from: { opacity: x } }, b: { ...c } } };`);
    expect(k.get('a')!.problem).toMatch(/built by code/);
    expect(k.get('b')!.problem).toMatch(/built by code/);
  });

  it('finds all 130 landing keyframes across the parts', () => {
    const files = partFiles('tailwind.config.mjs', read('tailwind.config.mjs'));
    const all = mergeSources(files.map(f => [f, existsSync(join(dir, f)) ? read(f) : null]));
    expect(all.size).toBe(130);
  });
});

describe('a found scroll animation with a px range', () => {
  it('reads as a motion across the whole ruler, marked approx (split-t1 on the landing)', () => {
    const sources = mergeSources([['tailwind/pages.mjs', read('tailwind/pages.mjs')]]);
    const found = [{ key: 'k', name: 'split-t1', pseudo: null, axis: 'scroll' as const, start: 0, end: 100, loop: false, approx: true }];
    const { motion, custom } = readElementMotion('lg:animate-split-t1', undefined, 'div', found, sources);
    expect(custom).toEqual([]);
    expect(motion?.axis).toBe('scroll');
    expect(motion?.found?.approx).toBe(true);
    expect(motion?.points.map(p => p.at)).toEqual([0, 8, 20, 33.3, 42, 100]);
  });
});

describe('a found animation with the page\'s own easing and direction', () => {
  const src = read('tailwind/pages.mjs');
  const sources = mergeSources([['tailwind/pages.mjs', src]]);
  const found = (name: string, easing: string, direction = 'normal') =>
    [{ key: 'k', name, pseudo: null, axis: 'time' as const, start: 0, end: 1000, loop: true, easing, direction }];

  it('previews split-box with its ease-in-out and writes nothing back for it (no-op save)', () => {
    const { motion } = readElementMotion('animate-split-box', undefined, 'div', found('split-box', 'ease-in-out'), sources);
    expect(motion!.points.map(p => p.ease)).toEqual(Array(7).fill('in-out'));
    expect(previewOf(motion!).keyframes.every(k => k.easing === 'ease-in-out')).toBe(true);
    expect(rewriteKeyframe(src, sources.get('split-box')!, desiredStops(motion!))).toBe(src);
  });

  it('reads step-end as Hold and previews dl-b alternate', () => {
    const scene = readElementMotion('animate-split-pause-in', undefined, 'div', found('split-pause-in', 'step-end'), sources).motion!;
    expect(scene.points.slice(0, -1).every(p => p.ease === 'hold')).toBe(true);
    expect(rewriteKeyframe(src, sources.get('split-pause-in')!, desiredStops(scene))).toBe(src);
    const dl = readElementMotion('animate-dl-sat-b', undefined, 'div', found('dl-b', 'cubic-bezier(0.37, 0, 0.63, 1)', 'alternate'), sources).motion!;
    expect(previewOf(dl).direction).toBe('alternate');
    expect(previewOf(dl).keyframes[0].easing).toBe('cubic-bezier(0.37, 0, 0.63, 1)');
  });
});

