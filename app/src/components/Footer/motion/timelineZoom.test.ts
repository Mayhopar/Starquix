import { describe, expect, it } from 'vitest';
import { TIMELINE_ZOOMS, scrollToKeep, stepZoom, tickSpacing, timeTicks, wheelZoom } from './timelineZoom';

describe('timeline zoom', () => {
  it('uses the canvas levels from 1 up', () => expect(TIMELINE_ZOOMS).toEqual([1, 1.25, 1.5, 2, 3, 4, 5, 6, 8, 10]));
  it('stepZoom stays within 1 and 10', () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1.25, -1)).toBe(1);
    expect(stepZoom(1, -1)).toBe(1);
    expect(stepZoom(10, 1)).toBe(10);
    expect(stepZoom(2.5, 1)).toBe(3); // between levels: the next one up
    expect(stepZoom(2.5, -1)).toBe(2);
  });
  it('wheelZoom: continuous, clamped to 1–10', () => {
    expect(wheelZoom(1, -100)).toBeCloseTo(Math.exp(0.5));
    expect(wheelZoom(2, 100)).toBeCloseTo(2 * Math.exp(-0.5));
    expect(wheelZoom(1, 100)).toBe(1);
    expect(wheelZoom(9, -100)).toBe(10);
    expect(wheelZoom(1, -4)).toBeCloseTo(Math.exp(0.04));
  });
  it("tickSpacing at Fit for a 3 s timeline on today's 528px track is today's 100/500 ms", () =>
    expect(tickSpacing(3000, 528)).toEqual({ minor: 100, major: 500 }));
  it('tickSpacing gets finer when zoomed in', () => expect(tickSpacing(3000, 528 * 4)).toEqual({ minor: 50, major: 250 }));
  it('tickSpacing thins ticks for a long timeline', () => expect(tickSpacing(10000, 528)).toEqual({ minor: 250, major: 1000 }));
  it('tickSpacing: an unmeasured track uses 100/500, nothing fitting uses 1000/5000', () => {
    expect(tickSpacing(3000, 0)).toEqual({ minor: 100, major: 500 });
    expect(tickSpacing(600000, 300)).toEqual({ minor: 1000, major: 5000 });
  });
  it("tickSpacing on Scroll: today's 5/25 % at Fit, 1/5 % zoomed in, never finer", () => {
    expect(tickSpacing(100, 520, 'scroll')).toEqual({ minor: 5, major: 25 });
    expect(tickSpacing(100, 1040, 'scroll')).toEqual({ minor: 1, major: 5 });
    expect(tickSpacing(100, 5200, 'scroll')).toEqual({ minor: 1, major: 5 });
    expect(tickSpacing(100, 0, 'scroll')).toEqual({ minor: 5, major: 25 });
  });
  it('timeTicks: a total that is not a major tick ends as a minor tick, no end label', () => {
    const ticks = timeTicks(10500, 250, 1000);
    expect(ticks).toHaveLength(43);
    expect(ticks).toContainEqual({ v: 10000, major: true });
    expect(ticks.at(-1)).toEqual({ v: 10500, major: false });
  });
  it('timeTicks: a total on a major tick ends as a major tick', () => {
    const ticks = timeTicks(3000, 100, 500);
    expect(ticks).toHaveLength(31);
    expect(ticks.at(-1)).toEqual({ v: 3000, major: true });
  });
  it('scrollToKeep puts a time at a spot in the viewport, clamped to the track', () => {
    expect(scrollToKeep(1500, 3000, 2000, 250, 500)).toBe(750); // 1500 ms is at 1000px; 1000 - 250
    expect(scrollToKeep(0, 3000, 2000, 250, 500)).toBe(0); // never before the start
    expect(scrollToKeep(3000, 3000, 2000, 0, 500)).toBe(1500); // never past the end (2000 - 500)
    expect(scrollToKeep(1500, 3000, 400, 100, 500)).toBe(0); // a track narrower than the viewport does not scroll
  });
});
