// @vitest-environment node
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import config from '../../vite.config';

// Regression: a worktree with app/node_modules symlinked to the main checkout's
// re-optimized deps into the shared node_modules/.vite/deps under the running
// :3000 server → 504 Outdated Optimize Dep → "Starquix needs to recover" (2026-09-23).
describe('vite cacheDir', () => {
  it('keeps the dep cache inside the checkout and outside shared node_modules', () => {
    const cfg = (config as (env: { mode: string; command: 'serve' }) => { cacheDir?: string })({ mode: 'test', command: 'serve' });
    const appDir = resolve(__dirname, '../..');
    expect(cfg.cacheDir).toBe(resolve(appDir, '.vite'));
  });
});
