import { describe, it, expect } from 'vitest';
import { diffBitmaps } from '../src/wp-import/diff.mjs';

const img = (width, height, paint = () => [255, 255, 255]) => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b] = paint(x, y), i = (y * width + x) * 4;
    data[i] = b; data[i + 1] = g; data[i + 2] = r; data[i + 3] = 255; // BGRA
  }
  return { width, height, data };
};
const block = (x0, y0, w, h, c) => (x, y) => (x >= x0 && x < x0 + w && y >= y0 && y < y0 + h ? c : [255, 255, 255]);

describe('diffBitmaps', () => {
  it('the same page: nothing differs', () => {
    expect(diffBitmaps(img(200, 300), img(200, 300))).toEqual({ width: 200, height: 300, mismatch: 0, areas: [] });
  });
  it('a block that differs is one area, on the cell grid', () => {
    const r = diffBitmaps(img(400, 400), img(400, 400, block(96, 160, 100, 100, [255, 0, 0])));
    expect(r.mismatch).toBeCloseTo(10000 / 160000);
    expect(r.areas).toHaveLength(1);
    expect(r.areas[0]).toMatchObject({ x: 96, y: 160, w: 112, h: 112 });
  });
  it('antialiasing-sized colour shifts are the same pixel', () => {
    expect(diffBitmaps(img(100, 100), img(100, 100, () => [245, 245, 250])).mismatch).toBe(0);
  });
  it('rows only one page has count as different (the copy is taller)', () => {
    const r = diffBitmaps(img(320, 200), img(320, 300));
    expect(r.height).toBe(300);
    expect(r.mismatch).toBeCloseTo(100 / 300);
    expect(r.areas[0]).toMatchObject({ x: 0, y: 192, w: 320 });
  });
  it('columns only one page has count as different too (a wider copy)', () => {
    const r = diffBitmaps(img(300, 100), img(320, 100));
    expect(r.width).toBe(320);
    expect(r.mismatch).toBeCloseTo(20 / 320);
  });
  it('scattered specks are no area; at most the 5 largest areas, largest first', () => {
    expect(diffBitmaps(img(400, 400), img(400, 400, (x, y) => (x % 50 === 0 && y % 50 === 0 ? [0, 0, 0] : [255, 255, 255]))).areas).toEqual([]);
    const many = (x, y) => (y % 80 < 64 && x < 64 + 10 * Math.floor(y / 80) ? [0, 0, 0] : [255, 255, 255]);
    const r = diffBitmaps(img(200, 560), img(200, 560, many));
    expect(r.areas).toHaveLength(5);
    expect(r.areas.map(a => a.y)).toEqual([480, 400, 320, 240, 160]);
  });
});
