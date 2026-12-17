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

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('@/utils/localElementSource', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/localElementSource')>();
  return {
    ...actual,
    readLocalFileOrNull: vi.fn(async (file: string) => disk.get(file) ?? null),
    readLocalFile: vi.fn(async (file: string) => {
      const content = disk.get(file);
      if (content === undefined) throw new Error(`Could not read ${file}`);
      return content;
    }),
    writeLocalFile: vi.fn(async (file: string, content: string) => { disk.set(file, content); }),
  };
});

import toast from 'react-hot-toast';
import { UndoProvider, useUndoContext } from '../UndoContext';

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
  });
  afterEach(() => {
    cleanup();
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
