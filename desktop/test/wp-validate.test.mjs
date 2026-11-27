import { describe, it, expect } from 'vitest';
import { httpUrl, urlList, fontSources, stringList, captureOptions, widthList, byteBudget } from '../src/wp-import/validate.mjs';
import { captureRanges } from '../src/wp-import/widths.mjs';

describe('wp-import IPC validation', () => {
  it('accepts http(s) only', () => {
    expect(httpUrl('https://ex.com/a')).toBe('https://ex.com/a');
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 42, 'x'.repeat(3000)]) expect(() => httpUrl(bad)).toThrow();
  });
  it('caps lists and font sources', () => {
    expect(() => urlList(['https://a.com/'], 0)).toThrow();
    expect(fontSources([{ pageUrl: 'https://a.com/', sheets: ['https://a.com/s.css'], inlineCss: 1, families: ['A', 2] }]))
      .toEqual([{ pageUrl: 'https://a.com/', sheets: ['https://a.com/s.css'], inlineCss: '', families: ['A'] }]);
    expect(() => fontSources({ pageUrl: 'https://a.com/', sheets: [], inlineCss: '', families: [] })).toThrow();
  });
  it('click signatures: strings only, count and length capped; none is an empty list', () => {
    expect(stringList(undefined, 2, 5)).toEqual([]);
    expect(stringList(['a', 'b'], 2, 5)).toEqual(['a', 'b']);
    for (const bad of [['a', 'b', 'c'], ['toolong'], [1], 'a', null]) expect(() => stringList(bad, 2, 5)).toThrow();
  });
  it('compare widths: 1 to 4 whole widths between 200 and 4000', () => {
    expect(widthList([375, 768, 1440])).toEqual([375, 768, 1440]);
    for (const bad of [[], [375, 768, 1024, 1440, 1920], [100], [375.5], '375', null]) expect(() => widthList(bad)).toThrow();
  });
  it('capture options: the still wait is on unless asked off', () => {
    expect([byteBudget(1000), byteBudget(undefined), byteBudget(-1), byteBudget('9')]).toEqual([1000, Infinity, Infinity, Infinity]); // a budget, or none
    expect(captureOptions()).toEqual({ skip: [], still: true });
    expect(captureOptions({ skip: ['S'], still: false })).toEqual({ skip: ['S'], still: false });
    for (const bad of [null, 'x', { skip: 'S' }]) expect(() => captureOptions(bad)).toThrow();
  });
  // Growth ledger, N: the site's breakpoints, set by its first page, come back for every other page.
  it('capture options: the widths to sample at — the six breakpoints in order, whole widths, rising; anything else is refused', () => {
    const ranges = [{ bp: 'base', width: 375 }, { bp: 'sm', width: 641 }, { bp: 'md', width: 782 }, { bp: 'lg', width: 1025 }, { bp: 'xl', width: 1280 }, { bp: '2xl', width: 1536 }];
    expect(captureOptions({ ranges })).toEqual({ skip: [], still: true, ranges });
    const at = (k, patch) => ranges.map((r, i) => (i === k ? { ...r, ...patch } : r));
    for (const bad of [ranges.slice(1), at(2, { bp: 'lg' }), at(2, { width: 782.5 }), at(2, { width: 600 }), at(5, { width: 9000 }), 'md', [null]])
      expect(() => captureOptions({ ranges: bad })).toThrow();
  });
});

describe('captureRanges', () => {
  it('samples once at each editor breakpoint', () => {
    expect(captureRanges()).toEqual([{ bp: 'base', width: 375 }, { bp: 'sm', width: 640 }, { bp: 'md', width: 768 },
      { bp: 'lg', width: 1024 }, { bp: 'xl', width: 1280 }, { bp: '2xl', width: 1536 }]);
  });
  it('a breakpoint is sampled where the site’s own layout holds over most of its range (the widths its layouts start at cut it)', () => {
    // Elementor's defaults (mobile ≤ 767, tablet ≤ 1024): the desktop layout starts at 1025, one pixel into `lg`.
    expect(captureRanges([768, 1025]).map(r => r.width)).toEqual([375, 640, 768, 1025, 1280, 1536]);
    // elementor.com: a laptop layout up to 1280. Sampled at 1280, `xl` showed it (no desktop menu) all the way to 1535.
    expect(captureRanges([768, 1025, 1281, 1381]).map(r => r.width)).toEqual([375, 640, 768, 1025, 1381, 1536]);
    // A cut late in a range leaves the range's start as its longest stretch.
    expect(captureRanges([1201]).map(r => r.width)).toEqual([375, 640, 768, 1024, 1280, 1536]);
  });
  it('the phone sample stays a phone’s width; widths that are no screen’s are ignored', () => {
    expect(captureRanges([481, 600, 0, 99999, NaN]).map(r => r.width)).toEqual([375, 640, 768, 1024, 1280, 1536]);
  });
});
