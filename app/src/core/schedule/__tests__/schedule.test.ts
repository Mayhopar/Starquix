import { describe, expect, it } from 'vitest';
import { dateString, isScheduled, spreadDates } from '../schedule';

describe('spreadDates', () => {
  it('Mon+Thu, 2 a day, from a Monday (2026-12-14)', () => {
    expect(spreadDates('2026-12-14', [1, 4], 2, 5)).toEqual(['2026-12-14', '2026-12-14', '2026-12-17', '2026-12-17', '2026-12-21']);
  });
  it('a start day that is not picked moves to the next picked day', () => {
    expect(spreadDates('2026-12-15', [1], 1, 2)).toEqual(['2026-12-21', '2026-12-28']);
  });
  it('200 posts at Mon+Thu, 2 a day, end on 2027-11-25', () => {
    const d = spreadDates('2026-12-14', [1, 4], 2, 200);
    expect(d).toHaveLength(200);
    expect(d[199]).toBe('2027-11-25');
  });
  it('refuses no weekdays, zero per day, and a bad start', () => {
    expect(() => spreadDates('2026-12-14', [], 1, 3)).toThrow();
    expect(() => spreadDates('2026-12-14', [1], 0, 3)).toThrow();
    expect(() => spreadDates('soon', [1], 1, 3)).toThrow();
  });
});

describe('isScheduled / dateString', () => {
  it('only a readable date after today is scheduled', () => {
    expect(isScheduled('2026-12-14', '2026-12-13')).toBe(true);
    expect(isScheduled('2026-12-13', '2026-12-13')).toBe(false);
    expect(isScheduled(new Date('2026-12-20T00:00:00Z'), '2026-12-13')).toBe(true);
    expect(isScheduled(undefined, '2026-12-13')).toBe(false);
    expect(isScheduled('soon', '2026-12-13')).toBe(false);
  });
  it('dateString reads strings and YAML dates', () => {
    expect(dateString('2026-12-14')).toBe('2026-12-14');
    expect(dateString(new Date('2026-12-14T00:00:00Z'))).toBe('2026-12-14');
    expect(dateString(42)).toBe('');
  });
});
