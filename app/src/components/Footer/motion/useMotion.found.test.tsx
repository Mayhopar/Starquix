/**
 * Motion v3: elements whose keyframes the page runs from a Tailwind part (the landing's tailwind/*.mjs, copied in
 * __fixtures__/landing) read as found motions, and an edit rewrites only the part file. Shared playback reads the
 * original Astro source, saves one guarded class batch and refreshes frame timing without rewriting Tailwind files.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { splitRows } from './__fixtures__/split';

interface Ask { query: unknown; breakpoint: string; resolve: (value: unknown) => void; reject: (reason: unknown) => void }
const h = vi.hoisted(() => ({
  selected: null as string | null,
  breakpoint: 'xs',
  scanned: [
    { key: 'k1', tagName: 'SPAN', classes: 'animate-edm-c1-spin1' },
    { key: 'k2', tagName: 'SPAN', classes: 'animate-edm-c1-spin1' },
  ] as Array<Record<string, unknown>>,
  answer: null as null | ((v: unknown) => void),
  asks: [] as Ask[],
  autoAnswer: null as null | ((ask: Ask) => unknown),
  sourceFiles: {} as Record<string, string>,
  localFiles: {} as Record<string, string | null>,
  store: {} as Record<string, string>,
  setClasses: vi.fn(),
  setClassesMany: vi.fn(),
  takeSnapshot: vi.fn(),
  rewrite: vi.fn(),
}));

vi.mock('@/context/SelectionContext', () => ({
  useSelectedElement: () => ({ key: h.selected }),
  useScannedElements: () => ({ scannedElements: h.scanned }),
}));
vi.mock('@/context/ClassStoreContext', () => ({
  useClassStore: () => ({
    state: h.store, setClasses: h.setClasses, setClassesMany: h.setClassesMany,
    getStoredClasses: (k: string) => h.store[k] ?? null,
  }),
}));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: h.takeSnapshot, claimSnapshot: () => undefined }) }));
vi.mock('@/components/Footer/motion/motionQuery', () => ({
  askFrames: (query: unknown, breakpoint: string) => new Promise((resolve, reject) => {
    const ask: Ask = { query, breakpoint, resolve, reject };
    h.asks.push(ask);
    h.answer = resolve;
    if (h.autoAnswer) resolve(h.autoAnswer(ask));
  }),
}));
vi.mock('@/services/durableEdits/projectedSource', () => ({
  readProjectedSourceState: async (_projectId: string, file: string) => h.sourceFiles[file] ?? null,
}));
vi.mock('@/services/pendingProjectMutations', () => ({
  getActiveSaveProjectId: () => 'test-project',
  getActiveSaveProjectGeneration: () => 0,
}));
vi.mock('@/context/BreakpointContext', async () => {
  const React = await import('react');
  return { default: React.createContext({ get viewportBreakpoint() { return h.breakpoint; } }) };
});
vi.mock('@/utils/localElementSource', () => ({
  // A file the fixtures do not have (snippets-a.mjs) rejects, like a 404.
  readLocalFile: async (f: string) => {
    if (Object.prototype.hasOwnProperty.call(h.localFiles, f)) {
      const value = h.localFiles[f];
      if (value === null) throw new Error(`Could not read ${f} (404)`);
      return value!;
    }
    const [{ readFileSync }, { join }] = await Promise.all([import('node:fs'), import('node:path')]);
    return readFileSync(join(__dirname, '__fixtures__/landing', f), 'utf8');
  },
  rewriteLocalFile: h.rewrite,
}));

import { useMotionItems, useMotionWriter, useSelectedMotion, setMotionUi, useMotionUi } from './useMotion';
import { setCss } from './motionKeyframes';

const SPIN = { name: 'edm-c1-spin1', pseudo: null, axis: 'time', start: 0, end: 10000, loop: true };
const FILE = 'src/pages/index.astro';

function splitHarness() {
  const rows = splitRows();
  const lines = ['---', '---'];
  const scanned = rows.map((row) => {
    const line = lines.length + 1;
    lines.push(`<div class="${row.classes}"></div>`);
    return {
      key: row.key, parentKey: row.parentKey, tagName: 'DIV', classes: row.classes,
      sourceLocation: { file: FILE, line, column: 1 },
      rect: { top: 0, left: 0, width: 0, height: 0 }, hasSourceTracking: true,
    };
  });
  return { source: `${lines.join('\n')}\n`, scanned, boxKey: 'box' };
}

const scrollBox = (key: string) => ({ key, name: 'split-box', pseudo: null, axis: 'scroll', start: 0, end: 100, loop: false, approx: true });
const onceBox = (key: string) => ({ key, name: 'split-box', pseudo: null, axis: 'time', start: 0, end: 1000, loop: false });

beforeEach(() => {
  vi.clearAllMocks();
  h.selected = null;
  h.breakpoint = 'xs';
  h.scanned = [
    { key: 'k1', tagName: 'SPAN', classes: 'animate-edm-c1-spin1' },
    { key: 'k2', tagName: 'SPAN', classes: 'animate-edm-c1-spin1' },
  ];
  h.answer = null;
  h.asks = [];
  h.autoAnswer = null;
  h.sourceFiles = {};
  h.localFiles = {};
  h.store = {};
  h.setClassesMany.mockImplementation(async (_edits: unknown, check?: () => Promise<void>) => {
    try { await check?.(); return true } catch { return false }
  });
  setMotionUi({ axis: 'time', at: 0, open: false, recording: false });
});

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
    await waitFor(() => expect(h.answer).not.toBeNull());
    act(() => h.answer!([{ key: 'k1', ...SPIN }, { key: 'k2', ...SPIN }]));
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

  it('hands the whole group to one guarded class batch and refreshes without touching Tailwind', async () => {
    const { source, scanned } = splitHarness();
    h.selected = 'box';
    h.scanned = scanned;
    h.sourceFiles = { [FILE]: source };
    const { result } = renderHook(() => useSelectedMotion());
    await waitFor(() => expect(h.answer).not.toBeNull());
    act(() => h.answer!([scrollBox('box')]));
    await waitFor(() => expect(result.current.playback).not.toBeNull());
    expect(result.current.playback!.reason).toBeNull();
    expect(result.current.playback!.labels).toHaveLength(6);
    expect(result.current.playback!.labels).toEqual(expect.arrayContaining(['split-box', 'sqm-fx-scene-early']));

    let edits: Array<{ key: string; classes: string }> = [];
    h.autoAnswer = () => [onceBox('box')];
    h.setClassesMany.mockImplementationOnce(async (next: Array<{ key: string; classes: string }>, check?: () => Promise<void>) => {
      edits = next;
      await check!();
      return true;
    });
    const asksBefore = h.asks.length;
    await act(async () => { await result.current.playback!.change('once', 'group'); });

    expect(edits).toHaveLength(5);
    expect(h.setClassesMany).toHaveBeenCalledTimes(1);
    expect(h.rewrite).not.toHaveBeenCalled();
    expect(h.takeSnapshot).not.toHaveBeenCalled();
    expect(h.asks.length).toBeGreaterThan(asksBefore);
    expect(result.current.problem).toBeNull();
    expect(result.current.playback!.busy).toBe(false);
  });

  it('rejects a stale source in the guard, keeps the playhead and reports the captured message', async () => {
    const { source, scanned } = splitHarness();
    h.selected = 'box';
    h.scanned = scanned;
    h.sourceFiles = { [FILE]: source };
    const { result } = renderHook(() => useSelectedMotion());
    await waitFor(() => expect(h.answer).not.toBeNull());
    act(() => h.answer!([scrollBox('box')]));
    await waitFor(() => expect(result.current.playback).not.toBeNull());
    act(() => setMotionUi({ at: 40 }));

    // The file changes after the chooser captured its snapshot: the serialized guard must refuse the group.
    const stale = source.replace(`<div class="${splitRows()[1].classes}">`, `<div class="${splitRows()[1].classes} stale-token">`);
    expect(stale).not.toBe(source);
    h.sourceFiles = { [FILE]: stale };
    h.autoAnswer = () => [scrollBox('box')];
    const asksBefore = h.asks.length;
    await act(async () => { await result.current.playback!.change('once', 'group'); });

    expect(result.current.problem).toMatch(/changed/i);
    expect(result.current.ui.at).toBe(40);
    expect(h.rewrite).not.toHaveBeenCalled();
    expect(h.takeSnapshot).not.toHaveBeenCalled();
    expect(h.asks.length).toBeGreaterThan(asksBefore);
    expect(result.current.playback!.busy).toBe(false);
  });


  it('remaps the playhead on the matching post-save report', async () => {
    const { source, scanned } = splitHarness();
    h.selected = 'box';
    h.scanned = scanned;
    h.sourceFiles = { [FILE]: source };
    const { result } = renderHook(() => useSelectedMotion());
    await waitFor(() => expect(h.answer).not.toBeNull());
    act(() => h.answer!([scrollBox('box')]));
    await waitFor(() => expect(result.current.playback).not.toBeNull());
    act(() => setMotionUi({ at: 25 }));
    h.autoAnswer = () => [onceBox('box')];
    await act(async () => { await result.current.playback!.change('once', 'group'); });
    expect(result.current.ui.axis).toBe('time');
    expect(result.current.ui.at).toBe(250);
  });

  it('keeps a newer report pending after a mismatched reply and does not poll', async () => {
    const { source, scanned } = splitHarness();
    h.selected = 'box';
    h.scanned = scanned;
    h.sourceFiles = { [FILE]: source };
    const { result } = renderHook(() => useSelectedMotion());
    await waitFor(() => expect(h.answer).not.toBeNull());
    act(() => h.answer!([scrollBox('box')]));
    await waitFor(() => expect(result.current.playback).not.toBeNull());
    act(() => setMotionUi({ at: 25 }));
    h.autoAnswer = () => [scrollBox('box')]; // delayed reload still reports the old mode
    await act(async () => { await result.current.playback!.change('once', 'group'); });
    const asksAfterSave = h.asks.length;
    expect(result.current.ui.at).toBe(25);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(h.asks).toHaveLength(asksAfterSave);

    h.autoAnswer = () => [onceBox('box')];
    act(() => { window.dispatchEvent(new CustomEvent('sq:files-changed', { detail: { projectId: 'test-project', files: [FILE], gone: [] } })); });
    await waitFor(() => expect(result.current.ui.at).toBe(250));
    expect(result.current.ui.axis).toBe('time');
    expect(h.asks.length).toBeGreaterThan(asksAfterSave);
  });

  it('preserves a scrub during the async save when remapping', async () => {
    const { source, scanned } = splitHarness();
    h.selected = 'box';
    h.scanned = scanned;
    h.sourceFiles = { [FILE]: source };
    const { result } = renderHook(() => useSelectedMotion());
    await waitFor(() => expect(h.answer).not.toBeNull());
    act(() => h.answer!([scrollBox('box')]));
    await waitFor(() => expect(result.current.playback).not.toBeNull());
    act(() => setMotionUi({ at: 25 }));
    let release!: (ok: boolean) => void;
    h.setClassesMany.mockImplementationOnce((_edits: unknown, check?: () => Promise<void>) => new Promise<boolean>((resolve) => {
      void check!().then(() => { release = resolve; });
    }));
    h.autoAnswer = () => [onceBox('box')];
    const pending = result.current.playback!.change('once', 'group');
    await waitFor(() => expect(release).toBeDefined());
    act(() => setMotionUi({ at: 60 }));
    act(() => release(true));
    await act(async () => { await pending; });
    expect(result.current.ui.at).toBe(600);
  });

  it('ignores double submits and keeps a failed problem off a newly selected element', async () => {
    const { source, scanned } = splitHarness();
    h.selected = 'box';
    h.scanned = scanned;
    h.sourceFiles = { [FILE]: source };
    const { result, rerender } = renderHook(() => useSelectedMotion());
    await waitFor(() => expect(h.answer).not.toBeNull());
    act(() => h.answer!([scrollBox('box')]));
    await waitFor(() => expect(result.current.playback).not.toBeNull());
    act(() => setMotionUi({ at: 25 }));
    let release!: () => void;
    h.setClassesMany.mockImplementationOnce(async (_edits: unknown, check?: () => Promise<void>) => {
      await new Promise<void>((resolve) => { release = resolve; });
      try { await check!(); return true } catch { return false }
    });
    h.autoAnswer = () => [scrollBox('box')];
    const first = result.current.playback!.change('once', 'group');
    const second = result.current.playback!.change('loop', 'group');
    await waitFor(() => expect(release).toBeDefined());
    expect(h.setClassesMany).toHaveBeenCalledTimes(1);
    expect(await second).toBeUndefined();

    // Change the source and select another element while the first save waits.
    h.sourceFiles = { [FILE]: source.replace(`<div class="${splitRows()[3].classes}">`, `<div class="${splitRows()[3].classes} stale-token">`) };
    h.selected = 'split-t1';
    rerender();
    act(() => release());
    await act(async () => { await first; });
    expect(result.current.problem).toBeNull();
    expect(result.current.ui.at).toBe(25);
  });

  it('submits the displayed snapshot even after a refresh', async () => {
    const { source, scanned } = splitHarness();
    h.selected = 'box';
    h.scanned = scanned;
    h.sourceFiles = { [FILE]: source };
    const { result } = renderHook(() => useSelectedMotion());
    await waitFor(() => expect(h.answer).not.toBeNull());
    act(() => h.answer!([scrollBox('box')]));
    await waitFor(() => expect(result.current.playback).not.toBeNull());
    const displayed = result.current.playback!;
    const updated = source.replace(`<div class="${splitRows()[3].classes}">`, `<div class="${splitRows()[3].classes} external-token">`);
    h.sourceFiles = { [FILE]: updated };
    h.autoAnswer = () => [scrollBox('box')];
    act(() => { window.dispatchEvent(new CustomEvent('sq:files-changed', { detail: { projectId: 'test-project', files: [FILE], gone: [] } })); });
    await waitFor(() => expect(result.current.playback!.revision).not.toBe(displayed.revision));
    let refused = false;
    h.setClassesMany.mockImplementationOnce(async (_edits: unknown, check?: () => Promise<void>) => {
      try { await check!(); return true } catch { refused = true; return false }
    });
    await act(async () => { await displayed.change('once', 'group'); });
    expect(refused).toBe(true);
    expect(result.current.problem).toMatch(/changed/i);
  });

  it('leaves animations in place when a frame read rejects', async () => {
    const { result, rerender } = renderHook(() => useMotionItems());
    await waitFor(() => expect(h.asks).toHaveLength(1));
    act(() => h.asks[0].resolve([{ key: 'k1', ...SPIN }]));
    await waitFor(() => expect(result.current[0].read.motion?.found).toBeDefined());
    h.store = { k1: 'animate-edm-c1-spin1' };
    rerender();
    await waitFor(() => expect(h.asks).toHaveLength(2));
    act(() => h.asks[1].reject(new Error('frame gone')));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(result.current[0].read.motion?.found?.source.name).toBe('edm-c1-spin1');
  });

  it('shows a visible refusal for finite repeated playback and unknown clocks', async () => {
    const site = 'src/pages/blink.astro';
    const source = '---\n---\n<div class="animate-blink"></div>\n';
    h.selected = 'b';
    h.scanned = [{
      key: 'b', parentKey: null, tagName: 'DIV', classes: 'animate-blink',
      sourceLocation: { file: site, line: 3, column: 1 },
      rect: { top: 0, left: 0, width: 0, height: 0 }, hasSourceTracking: true,
    }];
    h.sourceFiles = { [site]: source };
    h.localFiles = {
      'tailwind.config.mjs': `export default { theme: { extend: { animation: {
        blink: 'blink 400ms 3 linear both',
        pulse: 'pulse linear infinite',
      }, keyframes: {
        blink: { from: { opacity: '0' }, to: { opacity: '1' } },
        pulse: { '50%': { opacity: '0.5' } },
      } } } }\n`,
      'tailwind.config.js': null, 'tailwind.config.cjs': null, 'tailwind.config.ts': null,
    };
    const { result, rerender } = renderHook(() => useSelectedMotion());
    await waitFor(() => expect(h.answer).not.toBeNull());
    act(() => h.answer!([{ key: 'b', name: 'blink', pseudo: null, axis: 'time', start: 0, end: 1200, loop: false }]));
    await waitFor(() => expect(result.current.playback).not.toBeNull());
    expect(result.current.playback!.reason).toMatch(/repeats 3 times/i);

    h.scanned = [{ ...h.scanned[0], classes: 'animate-pulse' }];
    h.sourceFiles = { [site]: '---\n---\n<div class="animate-pulse"></div>\n' };
    rerender();
    await waitFor(() => expect(h.answer).not.toBeNull());
    act(() => h.answer!([{ key: 'b', name: 'pulse', pseudo: null, axis: 'time', start: 0, end: 1000, loop: true }]));
    await waitFor(() => expect(result.current.playback?.reason).toMatch(/unknown clock/i));
  });

  it('discards a delayed frame answer from the previous breakpoint', async () => {
    h.breakpoint = 'lg';
    const { result, rerender } = renderHook(() => useMotionItems());
    await waitFor(() => expect(h.asks).toHaveLength(1));
    expect(h.asks[0].breakpoint).toBe('lg');
    const oldAsk = h.asks[0];

    h.breakpoint = 'xs';
    rerender();
    await waitFor(() => expect(h.asks).toHaveLength(2));
    const newAsk = h.asks[1];
    expect(newAsk.breakpoint).toBe('xs');

    act(() => newAsk.resolve([{ key: 'k1', ...SPIN, start: 0, end: 5000 }]));
    await waitFor(() => expect(result.current[0].read.motion?.points.at(-1)?.at).toBe(5000));

    // The old breakpoint's delayed answer must not replace the current report.
    act(() => oldAsk.resolve([{ key: 'k1', ...SPIN, start: 0, end: 9000 }]));
    await act(async () => { await Promise.resolve(); });
    expect(result.current[0].read.motion?.points.at(-1)?.at).toBe(5000);
  });
});
