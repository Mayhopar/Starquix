import { it, expect } from 'vitest';
import { keptSlides, atRest } from '../src/wp-import/tracks.mjs';

// A loop slider as Swiper leaves it: three copies, the four slides, three copies — resting on the fourth child.
const loop = { row: 1, slides: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], front: 3, period: 4, fit: 3 };

it('copies made for an endless loop go: of each content the slide that is in the page at the most widths stays', () => {
  const seen = n => (n >= 5 && n <= 8 ? 6 : 0); // the script made its copies anew at every width: only the slides themselves were always there
  expect(keptSlides(loop, seen)).toEqual([5, 6, 7, 8]);
});

it('copies that are always there: the slides from the one at the window’s left edge on are the ones kept', () => {
  expect(keptSlides(loop, () => 6)).toEqual([5, 6, 7, 8]);
  // …caught turned (autoplay) near the end of the row: still one of each, in the order they follow each other.
  expect(keptSlides({ ...loop, front: 8 }, () => 6)).toEqual([4, 5, 10, 11]);
});

it('nothing goes from a row that rests on its first child, has no period, or whose slides wouldn’t fill the window', () => {
  expect(keptSlides({ ...loop, front: 0 }, () => 6)).toEqual(loop.slides);                       // the same logo twice is two slides
  expect(keptSlides({ ...loop, period: 10 }, () => 6)).toEqual(loop.slides);                     // no content repeats
  expect(keptSlides({ ...loop, period: 2 }, () => 6)).toEqual(loop.slides);                      // two alike slides, three show: not copies
});

it('at rest: the copies are gone at every sample, and the row is without the offset its script gave it — whatever it was there', () => {
  const PROPS = ['display', 'transform', 'left'];
  const sample = tx => Array.from({ length: 12 }, (_, n) => (n >= 5 && n <= 8 || n < 2 ? { s: n === 1 ? { 1: `matrix(1, 0, 0, 1, ${tx}, 0)`, 2: '5px' } : {}, w: 10, h: 10 } : undefined));
  const perWidth = [sample(-1160), sample(-355)];
  expect(atRest([loop], perWidth, PROPS)).toEqual([[1, { loop: true }, [5, 6, 7, 8]]]);                // …and which slides the copy holds, in its order
  for (const s of perWidth) {
    expect(s[1].s).toEqual({ 2: '5px' });                                                         // only what the script moved it with
    expect([2, 3, 4, 9, 10, 11].map(n => s[n])).toEqual(Array(6).fill({ s: { 0: 'none' }, w: 0, h: 0 }));
    expect(s[5]).toEqual({ s: {}, w: 10, h: 10 });
  }
  // A row that ends, caught turned at one width (it turns by itself): it rests on its first slide there too.
  const ends = [sample(0), sample(-386)];
  expect(atRest([{ ...loop, front: 0, period: 10 }], ends, PROPS)).toEqual([[1, { loop: false }, loop.slides]]);
  expect(ends.map(s => s[1].s)).toEqual([{ 2: '5px' }, { 2: '5px' }]);
});
