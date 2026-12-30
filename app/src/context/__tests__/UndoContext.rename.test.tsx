import 'fake-indexeddb/auto';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import toast from 'react-hot-toast';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { useComponentFileOps } from '@/hooks/useComponentFileOps';
import { getLocalTransport } from '@/utils/sqLocalBase';
import { UndoProvider, useUndoContext } from '../UndoContext';

const h = vi.hoisted(() => ({ doc: null as unknown as import('yjs').Doc }));
vi.mock('@/store/EditorContext', () => ({ useEditorDoc: () => h.doc }));
vi.mock('@/hooks/useLocalProjectPath', () => ({ useLocalProjectPath: () => 'wc://browser_rename' }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn() } }));

const hero = 'src/components/Hero.astro';
const banner = 'src/components/Banner.astro';
const page = 'src/pages/index.astro';
const original = "---\nimport Hero from '../components/Hero.astro';\n// @sq-main Hero\n---\n<main><Hero /></main>\n";
const renamed = original.replace(/Hero/g, 'Banner');
const component = '<p>Welcome</p>\r\n';
let runtime: ReturnType<typeof projectFsRuntime>;
beforeEach(() => {
  h.doc = new Y.Doc();
  h.doc.getMap('meta').set('projectId', 'browser_rename');
  runtime = projectFsRuntime('browser_rename', { [hero]: component, [page]: original });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  runtime.close();
  h.doc.destroy();
});

async function rename() {
  const { result } = renderHook(() => ({ ...useUndoContext(), ...useComponentFileOps() }), { wrapper: UndoProvider });
  const refresh = vi.fn();
  await act(async () => {
    const replay = await result.current.renameWithHistory(hero, 'Banner');
    expect(replay).toBeTruthy();
    result.current.pushFileReplay({ ...replay!, onSuccess: refresh });
  });
  expect(runtime.read(page)).toBe(renamed);
  expect(runtime.read(banner)).toBe(component);
  return { result, refresh };
}

it('keeps refused undo and redo for retry, waits for the file operation and never restores unrelated document state', async () => {
  const { result, refresh } = await rename();
  h.doc.getArray('rootPages').push(['new-page']);
  const transport = getLocalTransport()!;
  const send = transport.fetch;
  let refuse = true;
  vi.spyOn(transport, 'fetch').mockImplementation(async (url, init) => {
    if (refuse && url.endsWith('/component-rename')) return new Response('unavailable', { status: 503 });
    return send(url, init);
  });
  for (const dir of ['undo', 'redo'] as const) {
    const undo = dir === 'undo';
    refuse = true;
    await act(async () => { await result.current[dir](); });
    expect(toast.error).toHaveBeenLastCalledWith(expect.stringMatching(new RegExp(dir, 'i')));
    expect(refresh).toHaveBeenCalledTimes(undo ? 0 : 1);
    expect(result.current).toMatchObject({ canUndo: undo, canRedo: !undo });
    expect(runtime.read(page)).toBe(undo ? renamed : original);
    refuse = false;
    await act(async () => { await result.current[dir](); });
    expect(refresh).toHaveBeenCalledTimes(undo ? 1 : 2);
    expect(result.current).toMatchObject({ canUndo: !undo, canRedo: undo });
    expect(runtime.read(page)).toBe(undo ? original : renamed);
    expect(runtime.read(undo ? hero : banner)).toBe(component);
    expect(h.doc.getArray('rootPages').toArray()).toEqual(['new-page']);
  }
});

it('retains the guarded rename for retry when another file takes the original name', async () => {
  const { result, refresh } = await rename();
  writeFileSync(join(runtime.root, hero), 'external', { flag: 'wx' });
  await act(async () => { await result.current.undo(); });
  expect(result.current).toMatchObject({ canUndo: true, canRedo: false });
  expect(refresh).not.toHaveBeenCalled();
  expect(runtime.read(hero)).toBe('external');
  expect(runtime.read(banner)).toBe(component);
  expect(runtime.read(page)).toBe(renamed);

  unlinkSync(join(runtime.root, hero));
  await act(async () => { await result.current.undo(); });
  expect(result.current).toMatchObject({ canUndo: false, canRedo: true });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(runtime.read(hero)).toBe(component);
  expect(existsSync(join(runtime.root, banner))).toBe(false);
  expect(runtime.read(page)).toBe(original);
});

it.each([page, banner, 'src/pages/more.astro'])('refuses to rename through a later edit to %s', async file => {
  const { result, refresh } = await rename();
  const changed = (file === banner ? component : renamed) + '<p>Later</p>';
  writeFileSync(join(runtime.root, file), changed);
  await act(async () => { await result.current.undo(); });
  expect(runtime.read(file)).toBe(changed);
  expect(runtime.read(banner)).toBe(file === banner ? changed : component);
  expect(refresh).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/changed/i));
  expect(result.current).toMatchObject({ canUndo: true, canRedo: false });
});

it('keeps redo on a changed importer and retries with the original forward bytes', async () => {
  const { result } = await rename();
  await act(async () => { await result.current.undo(); });
  const changed = original + '<p>External edit</p>';
  writeFileSync(join(runtime.root, page), changed);
  await act(async () => { await result.current.redo(); });
  expect(result.current).toMatchObject({ canUndo: false, canRedo: true });
  expect(runtime.read(page)).toBe(changed);
  expect(runtime.read(hero)).toBe(component);
  expect(toast.error).toHaveBeenCalledTimes(1);
  writeFileSync(join(runtime.root, page), original);
  await act(async () => { await result.current.redo(); });
  expect(runtime.read(page)).toBe(renamed);
  expect(result.current).toMatchObject({ canUndo: true, canRedo: false });
});

it.each([false, true])('a refused replay only lets a new press undo the newer edit (new press: %s)', async newPress => {
  const { result } = renderHook(useUndoContext, { wrapper: UndoProvider });
  let fail!: (error: Error) => void;
  const pending = new Promise<void>((_, reject) => { fail = reject; });
  const later = vi.fn(async () => {});
  const reverse = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
  act(() => result.current.pushFileReplay({ reverse, forward: later }));
  let queued!: void | Promise<void>;
  await act(async () => {
    void result.current.undo();
    queued = result.current.undo();
  });
  act(() => result.current.pushFileReplay({ reverse: later, forward: later }));
  if (newPress) act(() => { void result.current.undo(); });
  await act(async () => { fail(new Error('Source changed before acceptance')); });
  await queued;
  expect(later).toHaveBeenCalledTimes(newPress ? 1 : 0);
  expect(reverse).toHaveBeenCalledTimes(1);
  if (!newPress) await act(async () => { await result.current.undo(); });
  expect(later).toHaveBeenCalledTimes(1);
  await act(async () => { await result.current.undo(); });
  expect(reverse).toHaveBeenCalledTimes(2);
});

it('does not publish an in-flight inverse or resurrect redo over a newer edit', async () => {
  const { result } = renderHook(useUndoContext, { wrapper: UndoProvider });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const later = vi.fn(async () => {});
  act(() => result.current.pushFileReplay({ reverse: () => pending, forward: later }));
  let press!: void | Promise<void>;
  await act(async () => { press = result.current.undo(); });
  expect(result.current).toMatchObject({ canUndo: true, canRedo: false });
  act(() => result.current.pushFileReplay({ reverse: later, forward: later }));
  await act(async () => { release(); await press; });
  expect(result.current).toMatchObject({ canUndo: true, canRedo: false });
  await act(async () => { await result.current.undo(); });
  expect(later).toHaveBeenCalledTimes(1);
  expect(result.current.canUndo).toBe(false);
});

it('⌘Z pressed while the rename is still being saved takes back the rename', async () => {
  const { result } = renderHook(() => ({ ...useUndoContext(), ...useComponentFileOps() }), { wrapper: UndoProvider });
  await act(async () => {
    const saving = result.current.renameWithHistory(hero, 'Banner', replay => result.current.pushFileReplay(replay));
    const press = result.current.undo();
    expect(await saving).toBeTruthy();
    await press;
  });
  expect(runtime.read(page)).toBe(original);
  expect(runtime.read(hero)).toBe(component);
  expect(result.current).toMatchObject({ canUndo: false, canRedo: true });
});
