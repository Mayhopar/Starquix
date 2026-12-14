import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mergeSources, partFiles, readPartKeyframes } from './keyframeSources';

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
