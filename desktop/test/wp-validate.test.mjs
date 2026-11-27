import { describe, it, expect } from 'vitest';
import { httpUrl, urlList, fontSources, stringList, captureOptions, widthList, byteBudget } from '../src/wp-import/validate.mjs';
import { sampleWidths } from '../src/wp-import/widths.mjs';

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
});

// Growth ledger, O: a sample wherever the page's layout can change.
describe('sampleWidths', () => {
  it('a phone, then every width where the layout starts anew — each once, in order; widths that are no screen’s are ignored', () => {
    expect(sampleWidths()).toEqual([{ width: 375 }]);
    expect(sampleWidths([1200, 600, 783, 1200, 320, 375, 2400, 0, NaN]).map(r => r.width)).toEqual([375, 600, 783, 1200]);
  });
  it('a stretch of a few px gets no sample of its own: the copy changes at the next start', () => {
    expect(sampleWidths([782, 783, 1024]).map(r => r.width)).toEqual([375, 783, 1024]); // `max-width: 782px` beside `min-width: 782px`
  });
  it('more starts than a capture can afford: the 11 that hold over the widest ranges', () => {
    const many = [...Array.from({ length: 20 }, (_, i) => 400 + i * 10), 1000]; // twenty 10 px stretches, then 590–999 and 1000–1919
    expect(sampleWidths(many).map(r => r.width)).toEqual([375, 400, 410, 420, 430, 440, 450, 460, 470, 480, 590, 1000]);
  });
});
