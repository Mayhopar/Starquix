import { expect, it, vi } from 'vitest';
import { loadScanParser } from '../../../../../preview-template/src/plugins/sq-editable-scan.js';

// The browser build of @astrojs/compiler must be initialized before parse; the
// shared analyzer probes, initializes with the WASM URL, and must surface the
// real failure (never a swallowed setup error) so a caller can retry.
it('initializes a browser compiler when parse reports it is uninitialized', async () => {
  let inited = false;
  const parse = vi.fn(async () => { if (!inited) throw new Error('You need to call "initialize" before calling this'); return { ast: { children: [] }, diagnostics: [] }; });
  const initialize = vi.fn(async ({ wasmURL }: { wasmURL: string }) => { expect(wasmURL).toBe('/compiler.wasm'); inited = true; });
  const loaded = await loadScanParser(async () => ({ parse, initialize }), async () => ({ default: '/compiler.wasm' }));
  expect(loaded).toBe(parse);
  expect(initialize).toHaveBeenCalledTimes(1);
  expect(parse).toHaveBeenCalled();
});

it('reuses an already-initialized browser compiler without re-initializing', async () => {
  const parse = vi.fn(async () => ({ ast: { children: [] }, diagnostics: [] }));
  const initialize = vi.fn();
  const loaded = await loadScanParser(async () => ({ parse, initialize }), async () => { throw new Error('wasm URL must not be loaded'); });
  expect(loaded).toBe(parse);
  expect(initialize).not.toHaveBeenCalled();
});

it('surfaces a concrete initialization failure instead of swallowing it', async () => {
  const parse = vi.fn(async () => { throw new Error('You need to call "initialize" before calling this'); });
  const initialize = vi.fn(async () => { throw new Error('WASM network unavailable'); });
  await expect(loadScanParser(async () => ({ parse, initialize }), async () => ({ default: '/compiler.wasm' }))).rejects.toThrow('WASM network unavailable');
  expect(initialize).toHaveBeenCalledTimes(1);
});

it('propagates a non-initialization parse failure unchanged', async () => {
  const parse = vi.fn(async () => { throw new Error('parse exploded'); });
  await expect(loadScanParser(async () => ({ parse }), async () => { throw new Error('must not load'); })).rejects.toThrow('parse exploded');
});
