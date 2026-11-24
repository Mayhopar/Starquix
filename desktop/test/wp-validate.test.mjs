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
    expect(fontSources({ pageUrl: 'https://a.com/', sheets: ['https://a.com/s.css'], inlineCss: 1, families: ['A', 2] }))
      .toEqual({ pageUrl: 'https://a.com/', sheets: ['https://a.com/s.css'], inlineCss: '', families: ['A'] });
  });
});

describe('captureRanges', () => {
  it('samples each WordPress range twice and names its editor breakpoint', () => {
    expect(captureRanges()).toEqual([
      { bp: 'base', samples: [375, 767] }, { bp: 'md', samples: [768, 1024] }, { bp: 'lg', samples: [1280, 1440] },
    ]);
    expect(captureRanges({ mobileMax: 880, tabletMax: 1200 })).toEqual([
      { bp: 'base', samples: [375, 880] }, { bp: 'md', samples: [881, 1200] }, { bp: 'lg', samples: [1280, 1440] },
    ]);
  });
  it('ignores nonsense breakpoints', () => {
    expect(captureRanges({ mobileMax: 5000, tabletMax: 10 })).toEqual(captureRanges());
  });
});
