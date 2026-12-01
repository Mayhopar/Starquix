// Live vs copy, pixel by pixel (docs/plans/2026-11-25-wordpress-import-needs-ai-ledger.md, cases 27–29): how much of
// the page differs, and the areas that differ most. Bitmaps are BGRA rows (Electron's NativeImage.toBitmap()).

const CELL = 16;          // px: areas are found on a grid of cells
const HOT = 0.25;         // a cell differs when a quarter of its pixels do
const TOLERANCE = 30;     // summed RGB distance under which two pixels are the same (antialiasing, gradients)
const MAX_AREAS = 5;

/** a, b: { width, height, data }. Rows (or columns) one image lacks count as different. */
export function diffBitmaps(a, b) {
  const width = Math.max(a.width, b.width), height = Math.max(a.height, b.height);
  const cols = Math.ceil(width / CELL), rows = Math.ceil(height / CELL);
  const cells = new Uint32Array(cols * rows);
  let differ = 0;
  const both = Math.min(a.width, b.width);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / CELL) * cols;
    const shared = y < a.height && y < b.height ? both : 0; // past either image's end, every pixel differs
    for (let x = 0, i = y * a.width * 4, j = y * b.width * 4; x < shared; x++, i += 4, j += 4) {
      if (Math.abs(a.data[i] - b.data[j]) + Math.abs(a.data[i + 1] - b.data[j + 1]) + Math.abs(a.data[i + 2] - b.data[j + 2]) > TOLERANCE) {
        differ++;
        cells[row + Math.floor(x / CELL)]++;
      }
    }
    for (let x = shared; x < width; x++) { differ++; cells[row + Math.floor(x / CELL)]++; }
  }
  return { width, height, mismatch: width * height ? differ / (width * height) : 0, areas: areasOf(cells, cols, rows, width, height) };
}

/** Hot cells → connected areas (4-neighbours) → the largest few that matter: ≥ 1 % of the page or 64×64 px. */
function areasOf(cells, cols, rows, width, height) {
  const cellArea = (c, r) => Math.min(CELL, width - c * CELL) * Math.min(CELL, height - r * CELL);
  const hot = i => cells[i] >= HOT * cellArea(i % cols, Math.floor(i / cols));
  const seen = new Uint8Array(cols * rows);
  const areas = [];
  for (let start = 0; start < cells.length; start++) {
    if (seen[start] || !hot(start)) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, pixels = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop(), c = i % cols, r = Math.floor(i / cols);
      x0 = Math.min(x0, c); y0 = Math.min(y0, r); x1 = Math.max(x1, c); y1 = Math.max(y1, r);
      pixels += cells[i];
      for (const [nc, nr] of [[c - 1, r], [c + 1, r], [c, r - 1], [c, r + 1]]) {
        const j = nr * cols + nc;
        if (nc >= 0 && nc < cols && nr >= 0 && nr < rows && !seen[j] && hot(j)) { seen[j] = 1; stack.push(j); }
      }
    }
    const box = { x: x0 * CELL, y: y0 * CELL, w: Math.min((x1 + 1) * CELL, width) - x0 * CELL, h: Math.min((y1 + 1) * CELL, height) - y0 * CELL };
    if (box.w * box.h >= 0.01 * width * height || (box.w >= 64 && box.h >= 64)) areas.push({ ...box, pixels });
  }
  return areas.sort((p, q) => q.pixels - p.pixels).slice(0, MAX_AREAS).map(({ pixels, ...box }) => box);
}
