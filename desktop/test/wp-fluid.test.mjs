import { describe, it, expect } from 'vitest';
import { fitLengths, rewrite } from '../src/wp-import/fluid.mjs';

// A look: what moved since the sample, as key → { v: px now, v0: px in the sample }. A length that follows `fn(width)`:
const look = (fn, width, at, key = 'k') => (fn(at) === fn(width) ? new Map() : new Map([[key, { v: fn(at), v0: fn(width) }]]));
/** The five looks capture.mjs takes around a sample at `width` whose layout ends at `end`, for a length that is fn(w). */
const looks = (fn, width, end) => ({ width, end, wider: look(fn, width, width + 8), widest: look(fn, width, width + 16), shorter: new Map(),
  far: look(fn, width, end), near: look(fn, width, end - 8) });
const fit = (fn, width, end) => fitLengths(looks(fn, width, end)).get('k');

describe('fitLengths: a px length that follows the window, written as what it follows', () => {
  it('one line: vw, or a calc of px and vw', () => {
    expect(fit(w => 0.05 * w, 375, 767)).toBe('5vw');
    expect(fit(w => 10 + 0.02 * w, 768, 1300)).toBe('calc(10px + 2vw)');
    expect(fit(w => 0.5 * w - 650.5, 1301, 1919)).toBe('calc(-650.5px + 50vw)');
  });
  it('the line is taken over the whole stretch, not the first 8 px: a browser reports px to four decimals, and a type scale off by a hair moves every line of a page', () => {
    const reported = w => Math.round((10.5 + 0.0123457 * w) * 1e4) / 1e4;
    expect(fit(reported, 768, 1300)).toBe('calc(10.5px + 1.235vw)');
  });
  it('a length that stays put is left alone; a step (a media query inside the stretch) is no slope', () => {
    expect(fit(() => 24, 375, 767)).toBeUndefined();
    expect(fit(w => (w >= 380 ? 30 : 20), 375, 767)).toBeUndefined();
    expect(fit(w => (w >= 900 ? 30 : 20), 375, 1199)).toBeUndefined(); // two flat levels: a rule the samples don't cover, not two lines
  });
  it('it bends on the way — a clamp reaching its limit, a max() leaving its floor: the two lines it runs along', () => {
    expect(fit(w => Math.min(0.05 * w, 40), 768, 1300)).toBe('min(5vw, 40px)');                     // grows, then stops
    expect(fit(w => Math.max(0, 0.5 * w - 500), 992, 1199)).toBe('max(0px, calc(-500px + 50vw))');  // 0 until the container meets the window
    expect(fit(w => Math.max(16, 0.02 * w), 375, 1199)).toBe('max(16px, 2vw)');
  });
  it('it bends within its first px (a heading a hair from its clamp’s limit — wordpress.org’s h2 was 49.8 px in the copy, 50 live): the line it ends on, when that is the sample to within a px', () => {
    expect(fit(w => Math.min(0.0389 * w, 50), 1281, 1527)).toBe('50px');
    expect(fit(w => Math.max(0.01 * w, 3.8), 375, 767)).toBe('max(3.8px, 1vw)'); // leaves its floor 5 px in: flat until then
  });
  it('it bends within its first 16 px, further than a px from the sample (wpbakery.com: a row its script stretches to the window sits at 0 until the container meets it, 7 px in): flat, or the line through the first look, then the line it ends on — when that passes through both first looks', () => {
    expect(fit(w => Math.min(0, 500 - 0.5 * w), 993, 1191)).toBe('min(0px, calc(500px + -50vw))');   // bends before the first look
    expect(fit(w => Math.max(0, 0.5 * w - 500), 993, 1191)).toBe('max(0px, calc(-500px + 50vw))');
    expect(fit(w => Math.max(0.1 * w, 0.5 * w - 400), 990, 1191)).toBe('max(10vw, calc(-400px + 50vw))'); // bends between the two first looks
    expect(fit(w => (w >= 1000 ? 30 : 20), 993, 1191)).toBeUndefined();                              // a step is still no line
  });
  it('a stretch with no end look (too short to bend in): the line at its start', () => {
    const l = looks(w => 0.05 * w, 768, 780);
    expect(fitLengths({ ...l, end: undefined, far: new Map(), near: new Map() }).get('k')).toBe('5vw');
  });
  it('a length that follows the height is vh; one that follows both is left alone', () => {
    const tall = { width: 375, end: 767, wider: new Map(), widest: new Map(), far: new Map(), near: new Map(), shorter: new Map([['k', { v: 400, v0: 450 }]]) };
    expect(fitLengths(tall).get('k')).toBe('50vh');
    const both = looks(w => 0.05 * w, 375, 767);
    expect(fitLengths({ ...both, shorter: new Map([['k', { v: 10, v0: 18.75 }]]) }).get('k')).toBeUndefined();
  });
});

describe('rewrite: the px parts of a value that follow the window, in place', () => {
  it('a plain length is the expression itself; inside a calc, or one of several, only that part changes', () => {
    expect(rewrite('585px', new Map([[0, '50vw']]))).toBe('50vw');
    expect(rewrite('calc(50% - 600px)', new Map([[0, '50vw']]))).toBe('calc(50% - 50vw)');   // a full-bleed block's margin: calc(50% - 50vw)
    expect(rewrite('10px 600px', new Map([[1, 'calc(12px + 50vw)']]))).toBe('10px calc(12px + 50vw)');
    expect(rewrite('24px', new Map())).toBe('24px');
  });
});
