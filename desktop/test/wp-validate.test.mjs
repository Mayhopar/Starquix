import { describe, it, expect } from 'vitest';
import { httpUrl, urlList, fontSources, stringList, captureOptions, widthList } from '../src/wp-import/validate.mjs';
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
    expect(captureOptions()).toEqual({ skip: [], still: true });
    expect(captureOptions({ skip: ['S'], still: false })).toEqual({ skip: ['S'], still: false });
    for (const bad of [null, 'x', { skip: 'S' }]) expect(() => captureOptions(bad)).toThrow();
  });
});

describe('captureRanges', () => {
  it('samples once at each editor breakpoint', () => {
    expect(captureRanges()).toEqual([{ bp: 'base', width: 375 }, { bp: 'sm', width: 640 }, { bp: 'md', width: 768 },
      { bp: 'lg', width: 1024 }, { bp: 'xl', width: 1280 }, { bp: '2xl', width: 1536 }]);
  });
  it('an Elementor site: md and lg start where its tablet and desktop layouts do', () => {
    expect(captureRanges({ mobileMax: 767, tabletMax: 1024 }).map(r => r.width)).toEqual([375, 640, 768, 1025, 1280, 1536]);
    expect(captureRanges({ mobileMax: 880, tabletMax: 1200 }).map(r => r.width)).toEqual([375, 640, 881, 1201, 1280, 1536]);
  });
  it('ignores nonsense breakpoints', () => {
    expect(captureRanges({ mobileMax: 5000, tabletMax: 10 })).toEqual(captureRanges());
  });
});
