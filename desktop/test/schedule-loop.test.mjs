import { expect, it, vi } from 'vitest';
import { startCatchUp } from '../src/schedule-loop.mjs';

/** The loop with its timer and wake event held by the test: `tick()` and `wake()` fire them. */
function loop(run, list = async () => ['a', 'b']) {
  let tick; let wake;
  const done = startCatchUp({ list, run, every: cb => { tick = cb; }, onResume: cb => { wake = cb; } });
  return { done, tick: () => tick(), wake: () => wake() };
}

it('runs every project on start, on each tick and after a wake', async () => {
  const ran = [];
  const l = loop(async dir => { ran.push(dir); });
  await l.done;
  await l.tick();
  await l.wake();
  expect(ran).toEqual(['a', 'b', 'a', 'b', 'a', 'b']);
});

it('a project that throws is logged; the others still run', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const ran = [];
  const l = loop(async dir => { if (dir === 'a') throw new Error('Connect Cloudflare'); ran.push(dir); });
  await l.done;
  expect(ran).toEqual(['b']);
  expect(error).toHaveBeenCalledWith('[schedule]', 'a', 'Connect Cloudflare');
  error.mockRestore();
});

it('a tick while a pass still runs is skipped', async () => {
  let release; const ran = [];
  const l = loop(async dir => { ran.push(dir); if (ran.length === 1) await new Promise(r => { release = r; }); }, async () => ['a']);
  await vi.waitFor(() => expect(release).toBeTypeOf('function')); // the start pass now waits inside run('a')
  const second = l.tick();
  release();
  await Promise.all([l.done, second]);
  expect(ran).toEqual(['a']);
});

it('a failed project list is logged and the next tick tries again', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  let calls = 0; const ran = [];
  const l = loop(async dir => { ran.push(dir); }, async () => { if (++calls === 1) throw new Error('EACCES'); return ['a']; });
  await l.done;
  await l.tick();
  expect(ran).toEqual(['a']);
  expect(error).toHaveBeenCalledWith('[schedule]', 'projects', 'EACCES');
  error.mockRestore();
});
