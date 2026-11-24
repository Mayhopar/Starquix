import { describe, it, expect } from 'vitest';
import { httpUrl, urlList, fontSources } from '../src/wp-import/validate.mjs';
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
