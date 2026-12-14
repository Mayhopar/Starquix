import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readPartKeyframes } from './keyframeSources';
import { CHANGED, rewriteKeyframe, writeFound } from './keyframeWrite';
import { pointsOf, setCss, type Motion } from './motionKeyframes';

const dir = join(__dirname, '__fixtures__/landing/tailwind');
const PARTS = ['pages.mjs', 'mocks.mjs', 'mocks-fade.mjs'];

const motionOf = (file: string, src: string, name: string, start = 0, end = 10000): Motion => {
  const source = readPartKeyframes(file, src).get(name)!;
  const points = pointsOf(source.stops.flatMap(s => s.offsets.map(offset => ({ offset, css: s.css }))), start, end)!;
  return { name, axis: 'time', loop: true, points, found: { source, start, end, pseudo: null, timeline: 'auto' } };
};

describe('writeFound', () => {
  it('saves every landing keyframe byte-identical when nothing changed', () => {
    for (const f of PARTS) {
      const src = readFileSync(join(dir, f), 'utf8');
      for (const [name, k] of readPartKeyframes(f, src)) {
        if (k.problem) continue;
        expect(writeFound(src, motionOf(f, src, name)), `${f} ${name}`).toBe(src);
      }
    }
  });

  it('changes one line for one opacity edit (mocks.mjs edm-c1-spin1, third point)', () => {
    const src = readFileSync(join(dir, 'mocks.mjs'), 'utf8');
    const m = motionOf('tailwind/mocks.mjs', src, 'edm-c1-spin1');
    const next = setCss(m, m.points[2].at, { opacity: '0.5' });
    const out = writeFound(src, next).split('\n');
    const before = src.split('\n');
    const changed = out.filter((l, i) => l !== before[i]);
    expect(out).toHaveLength(before.length);
    expect(changed).toEqual(['    "30.583%": { "opacity": "0.5", "visibility": "hidden", "max-height": "0" },']);
  });

  it('changes both lines of a pair for an edit on a hold point (second point)', () => {
    const src = readFileSync(join(dir, 'mocks.mjs'), 'utf8');
    const m = motionOf('tailwind/mocks.mjs', src, 'edm-c1-spin1');
    const out = writeFound(src, setCss(m, m.points[1].at, { opacity: '0.5' })).split('\n');
    const before = src.split('\n');
    expect(out.filter((l, i) => l !== before[i])).toEqual([
      '    "26.417%": { "opacity": "0.5", "visibility": "visible", "max-height": "28px" },',
      '    "30.573%": { "opacity": "0.5", "visibility": "visible", "max-height": "28px" },',
    ]);
  });

  it('splits a comma selector when one of its points changes (pages.mjs split-t1)', () => {
    const src = readFileSync(join(dir, 'pages.mjs'), 'utf8');
    const m = motionOf('tailwind/pages.mjs', src, 'split-t1');
    const at20 = m.points.find(p => Math.abs(p.at - 2000) < 1)!.at;
    const out = writeFound(src, setCss(m, at20, { opacity: '0.8' }));
    expect(out).toContain(`'split-t1': { '0%, 8%': { opacity: '0' }, '20%': { opacity: '0.8' }, '33.3%': { opacity: '1' }, '42%, 100%': { opacity: '0' } },`);
  });

  it('refuses when the keyframe changed on disk', () => {
    const src = readFileSync(join(dir, 'pages.mjs'), 'utf8');
    const m = motionOf('tailwind/pages.mjs', src, 'split-t1');
    expect(() => writeFound(src.replace(`'0%, 8%'`, `'0%, 9%'`), m)).toThrow(CHANGED);
  });

  it('writes a new property in the keyframe key style', () => {
    const src = `export default { keyframes: {\n  a: {\n    from: { opacity: '0' },\n    to: { opacity: '1' },\n  },\n} };\n`;
    const k = readPartKeyframes('p.mjs', src).get('a')!;
    const out = rewriteKeyframe(src, k, [{ offset: 0, css: { opacity: '0', 'max-height': '0' } }, { offset: 1, css: { opacity: '1' } }]);
    expect(out).toBe(`export default { keyframes: {\n  a: {\n    '0%': { opacity: '0', maxHeight: '0' },\n    to: { opacity: '1' },\n  },\n} };\n`);
  });
});
