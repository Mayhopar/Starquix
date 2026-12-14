/**
 * Motion v3: elements whose keyframes the page runs from a Tailwind part (the landing's tailwind/*.mjs, copied in
 * __fixtures__/landing) read as found motions, and an edit rewrites only the part file.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  scanned: [
    { key: 'k1', tagName: 'SPAN', classes: 'animate-edm-c1-spin1' },
    { key: 'k2', tagName: 'SPAN', classes: 'animate-edm-c1-spin1' },
  ],
  answer: null as null | ((v: unknown) => void),
  rewrite: vi.fn(),
}));

vi.mock('@/context/SelectionContext', () => ({
  useSelectedElement: () => ({ key: null }),
  useScannedElements: () => ({ scannedElements: h.scanned }),
}));
vi.mock('@/context/ClassStoreContext', () => ({ useClassStore: () => ({ state: {}, setClasses: vi.fn(), getStoredClasses: () => null }) }));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: vi.fn(), claimSnapshot: () => undefined }) }));
vi.mock('@/utils/localElementSource', () => ({
  // A file the fixtures do not have (snippets-a.mjs) rejects, like a 404.
  readLocalFile: async (f: string) => {
    const [{ readFileSync }, { join }] = await Promise.all([import('node:fs'), import('node:path')]);
    return readFileSync(join(__dirname, '__fixtures__/landing', f), 'utf8');
  },
  rewriteLocalFile: h.rewrite,
}));
vi.mock('@/components/Footer/motion/motionQuery', () => ({ askFrames: () => new Promise((r) => { h.answer = r; }) }));

import { useMotionItems, useMotionWriter } from './useMotion';
import { setCss } from './motionKeyframes';

const SPIN = { name: 'edm-c1-spin1', pseudo: null, axis: 'time', start: 0, end: 10000, loop: true, timeline: 'auto' };

describe('found motions', () => {
  it('reads loading until the page reports, then the part keyframes with their users', async () => {
    const { result } = renderHook(() => useMotionItems());
    expect(result.current[0].read).toMatchObject({ motion: null, loading: true });
    await waitFor(() => expect(h.answer).not.toBeNull());
    act(() => h.answer!([{ key: 'k1', ...SPIN }, { key: 'k2', ...SPIN }]));
    await waitFor(() => expect(result.current[0].read.motion?.points).toHaveLength(4));
    expect(result.current[0].read.motion!.found!.source.file).toBe('tailwind/mocks.mjs');
    expect(result.current[0].read.users).toBe(2);
  });

  it('an edit rewrites one line of the part file and no class', async () => {
    const { result } = renderHook(() => ({ items: useMotionItems(), write: useMotionWriter() }));
    await waitFor(() => expect(result.current.items[0].read.motion?.found).toBeDefined());
    const item = result.current.items[0];
    const m = item.read.motion!;
    expect(await result.current.write(item, setCss(m, m.points[2].at, { opacity: '0.5' }))).toBeNull();
    const [file, compute] = h.rewrite.mock.calls[0] as [string, (before: string) => string];
    expect(file).toBe('tailwind/mocks.mjs');
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const before = readFileSync(join(__dirname, '__fixtures__/landing/tailwind/mocks.mjs'), 'utf8');
    const after = compute(before).split('\n');
    expect(after.filter((l, i) => l !== before.split('\n')[i])).toEqual(['    "30.583%": { "opacity": "0.5", "visibility": "hidden", "max-height": "0" },']);
    expect(await result.current.write(item, null)).toMatch(/cannot be removed here/);
  });
});
