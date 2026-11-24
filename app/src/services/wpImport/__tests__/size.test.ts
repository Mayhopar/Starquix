import { describe, it, expect } from 'vitest';
import { widthClass, heightClass } from '../size';
import { makeIr, six } from './fixtures';

const boxes = (w: number[], h = 50) => w.map((x) => [x, h] as [number, number]);

describe('widthClass', () => {
  const row = (box: Array<[number, number]>, pcw: number[], style = {}) =>
    makeIr([{ tag: 'body', children: [1] }, { tag: 'div', style: { display: six('flex') }, children: [2] },
      { tag: 'div', parent: 1, box, pcw, style, children: ['x'] }]);

  it('a column that fills on mobile and is 40% from tablet up', () => {
    const ir = row(boxes([375, 767, 307.2, 409.6, 456, 456]), [375, 767, 768, 1024, 1140, 1140]);
    expect([0, 1, 2].map((r) => widthClass(ir, 2, r))).toEqual(['w-full', 'w-[40%]', 'w-[40%]']);
  });
  it('a fixed-width box in a fluid parent', () => {
    const ir = row(boxes([300, 300, 300, 300, 300, 300]), [375, 767, 768, 1024, 1140, 1140]);
    expect(widthClass(ir, 2, 1)).toBe('w-[300px]');
  });
  it('absolute: the widest sample', () => {
    const ir = row(boxes([50, 52, 54, 55, 56, 57]), Array(6).fill(1000), { position: six('absolute') });
    expect(widthClass(ir, 2, 2)).toBe('w-[57px]');
  });
  it('a block that fills its block parent, and an inline element, need none', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2] }, { tag: 'p', children: ['x'] }, { tag: 'a', children: ['y'], box: boxes(Array(6).fill(40)) }]);
    expect(widthClass(ir, 1, 0)).toBeNull();
    expect(widthClass(ir, 2, 0)).toBeNull();
  });
});

describe('heightClass', () => {
  it('a fluid image keeps its aspect; a covered one keeps its height', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2] }, { tag: 'img' },
      { tag: 'img', style: { 'object-fit': six('cover') }, box: boxes(Array(6).fill(1000), 320) }]);
    expect(heightClass(ir, 1, 0)).toBe('h-auto');
    expect(heightClass(ir, 2, 0)).toBe('h-[320px]');
  });
  it('an empty box keeps its height; content decides otherwise', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2] }, { tag: 'div' }, { tag: 'div', children: ['x'] }]);
    expect(heightClass(ir, 1, 0)).toBe('h-[100px]');
    expect(heightClass(ir, 2, 0)).toBeNull();
  });
});
