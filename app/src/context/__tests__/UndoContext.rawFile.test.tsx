/**
 * Undo for whole-file writes outside src/ (Tailwind keyframes): the step
 * carries the before/after bytes and replays through the raw route, never the
 * durable journal. A file that changed since is not written; the step is removed.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import React from 'react';
import * as Y from 'yjs';

vi.mock('react-hot-toast', () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() });
  return { default: toast };
});

const h = vi.hoisted(() => ({ doc: null as unknown as import('yjs').Doc }));
vi.mock('@/store/EditorContext', () => ({ useEditorDoc: () => h.doc }));

import { rewriteLocalFile } from '@/utils/localElementSource';
import { setLocalTransport } from '@/utils/sqLocalBase';
import toast from 'react-hot-toast';
import { UndoProvider, useUndoContext } from '../UndoContext';

const disk = new Map<string, string>();
let save: (file: string, content: string) => Promise<Response>;
const F = 'tailwind.config.mjs';

const mount = () => renderHook(() => useUndoContext(), {
  wrapper: ({ children }: { children: React.ReactNode }) => <UndoProvider>{children}</UndoProvider>,
});

function pushRaw(result: { current: ReturnType<typeof useUndoContext> }, before: string | null, after: string) {
  act(() => result.current.takeSnapshot());
  act(() => result.current.claimSnapshot()!.rawFile!({ file: F, before, after }));
}

describe('UndoContext raw-file entries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    disk.clear();
    h.doc = new Y.Doc();
    save = async (file, content) => {
      disk.set(file, content);
      return new Response();
    };
    setLocalTransport({ fetch: async (path, init) => {
      if (path === '/__sq/local/write-file') {
        const { file, content } = JSON.parse(String(init?.body));
        return save(file, content);
      }
      const file = new URL(path, 'http://local').searchParams.get('file')!;
      return disk.has(file) ? new Response(disk.get(file)) : new Response(null, { status: 404 });
    } });
  });
  afterEach(() => {
    cleanup();
    setLocalTransport(null);
    h.doc?.destroy();
  });

  it('⌘Z puts the file back and ⇧⌘Z writes it again', async () => {
    disk.set(F, 'B');
    const { result } = mount();
    pushRaw(result, 'A', 'B');
    expect(result.current.canUndo).toBe(true);
    await act(async () => { await result.current.undo(); });
    expect(disk.get(F)).toBe('A');
    await act(async () => { await result.current.redo(); });
    expect(disk.get(F)).toBe('B');
  });

  it.each([true, false])('⌘Z during a Tailwind save leaves the earlier edit alone (save succeeds: %s)', async (ok) => {
    disk.set(F, 'B');
    const { result } = mount();
    pushRaw(result, 'A', 'B');
    const write = save;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    save = async (file, content) => {
      if (content === 'C') {
        await held;
        if (!ok) return new Response(null, { status: 500 });
      }
      return write(file, content);
    };

    act(() => result.current.takeSnapshot());
    const edit = rewriteLocalFile(F, () => 'C', result.current.claimSnapshot());
    let undo!: void | Promise<void>;
    await act(async () => { undo = result.current.undo(); });
    const during = disk.get(F);
    await act(async () => {
      release();
      if (ok) await edit;
      else await expect(edit).rejects.toThrow('Could not write');
    });
    await undo;
    expect(during).toBe('B');
    expect(disk.get(F)).toBe('B');
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(ok);
    if (ok) {
      await act(async () => { await result.current.redo(); });
      expect(disk.get(F)).toBe('C');
    }
  });

  it('two quick edits to one Tailwind file each undo to the preceding position', async () => {
    disk.set(F, 'A');
    const { result } = mount();
    const move = (position: string) => {
      result.current.takeSnapshot();
      return rewriteLocalFile(F, () => position, result.current.claimSnapshot());
    };
    await act(async () => { await Promise.all([move('B'), move('C')]); });
    expect(disk.get(F)).toBe('C');
    await act(async () => { await result.current.undo(); });
    expect(disk.get(F)).toBe('B');
    await act(async () => { await result.current.undo(); });
    expect(disk.get(F)).toBe('A');
  });

  it('an undo after the save resolves but before React renders still targets the new step', async () => {
    disk.set(F, 'B');
    const { result } = mount();
    pushRaw(result, 'A', 'B');
    let undo!: void | Promise<void>;
    await act(async () => {
      result.current.takeSnapshot();
      await rewriteLocalFile(F, () => 'C', result.current.claimSnapshot());
      undo = result.current.undo();
    });
    await undo;
    expect(disk.get(F)).toBe('B');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('a move made during undo starts from the restored position', async () => {
    disk.set(F, 'B');
    const { result } = mount();
    pushRaw(result, 'A', 'B');
    await act(async () => {
      const undo = result.current.undo();
      result.current.takeSnapshot();
      await rewriteLocalFile(F, () => 'C', result.current.claimSnapshot());
      await undo;
    });
    expect(disk.get(F)).toBe('C');
    await act(async () => { await result.current.undo(); });
    expect(disk.get(F)).toBe('A');
  });

  it('a new move cannot overtake an undo waiting for a save', async () => {
    disk.set(F, 'A');
    const { result } = mount();
    let undo!: void | Promise<void>;
    let next!: Promise<unknown>;
    await act(async () => {
      result.current.takeSnapshot();
      const first = rewriteLocalFile(F, () => 'B', result.current.claimSnapshot());
      undo = result.current.undo();
      result.current.takeSnapshot();
      next = rewriteLocalFile(F, () => 'C', result.current.claimSnapshot());
      await first;
    });
    await act(async () => { await Promise.all([undo, next]); });
    expect(disk.get(F)).toBe('C');
    await act(async () => { await result.current.undo(); });
    expect(disk.get(F)).toBe('A');
  });

  it('a file that changed since: nothing is written and the step is removed', async () => {
    disk.set(F, 'B');
    const { result } = mount();
    pushRaw(result, 'A', 'B');
    disk.set(F, 'C');
    await act(async () => { await result.current.undo(); });
    expect(disk.get(F)).toBe('C');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('the step was removed'));
    expect(result.current.canUndo).toBe(false);
  });

  it('a file that did not exist gets no undo step', async () => {
    const { result } = mount();
    pushRaw(result, null, 'B');
    expect(result.current.canUndo).toBe(false);
  });

  it('the Motion timeline hears about a replay', async () => {
    disk.set(F, 'B');
    const { result } = mount();
    const heard: string[][] = [];
    const listener = (e: Event) => heard.push((e as CustomEvent<{ files: string[] }>).detail.files);
    window.addEventListener('sq:raw-file-changed', listener);
    pushRaw(result, 'A', 'B');
    await act(async () => { await result.current.undo(); });
    window.removeEventListener('sq:raw-file-changed', listener);
    expect(heard).toEqual([[F]]);
  });
});
