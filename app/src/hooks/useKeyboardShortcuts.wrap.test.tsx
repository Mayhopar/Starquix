import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import * as Y from 'yjs';
import type { ReactNode } from 'react';
import { SelectionProvider } from '@/context/SelectionContext';
import { getGrid, _resetGridCacheForTests } from '@/components/Canvas/gridPreferences';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';
import { useComponentsModal } from './useComponentsModal';
import { clearLocalPendingSelection, setLocalPendingSelection } from '@/utils/localPendingSelection';
import { createLocalComponent } from '@/components/Editor/localStructuralOps';

// "Create container" (issue #5): ⌘G on a Mac, Ctrl+Alt+G on Windows / Linux (Ctrl+G is the grid).
// "Remove container": ⇧⌘G on a Mac, Ctrl+Shift+G on Windows / Linux.

const mockDoc = new Y.Doc();
const { tool, wrap, unwrap, create } = vi.hoisted(() => ({ tool: { isPreview: false }, wrap: vi.fn(), unwrap: vi.fn(), create: vi.fn() }));

vi.mock('@/hooks/useWrapSelection', () => ({ useWrapSelection: (run?: unknown) => (run === createLocalComponent ? create : run ? unwrap : wrap) }));
vi.mock('@/store/hooks', () => ({
  useDispatch: () => vi.fn(() => true),
  useYjsValue: () => null,
  useEditorDoc: () => mockDoc,
}));
vi.mock('@/context/UndoContext', () => ({
  useUndoContext: () => ({ undo: vi.fn(), redo: vi.fn(), takeSnapshot: vi.fn() }),
}));
vi.mock('@/context', () => ({
  useClassStore: () => ({ saveAll: vi.fn(), hasUnsavedChanges: false }),
  useTool: () => ({ activeTool: 'select', setActiveTool: vi.fn(), isPreview: tool.isPreview, setPreview: vi.fn() }),
}));

const Wrapper = ({ children }: { children: ReactNode }) => <SelectionProvider>{children}</SelectionProvider>;

function press(init: KeyboardEventInit, target: EventTarget = document): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(e); });
  return e;
}

function setPlatform(value: string) {
  Object.defineProperty(navigator, 'platform', { value, configurable: true });
}

const PROJECT = 'browser_wrap_shortcut';

describe.each([
  ['macOS', 'MacIntel', { key: 'g', code: 'KeyG', metaKey: true }, { key: 'G', code: 'KeyG', metaKey: true, shiftKey: true }, [
    ['Ctrl+Shift+G', { key: 'G', code: 'KeyG', ctrlKey: true, shiftKey: true }],
    ['⌘⌥⇧G', { key: 'G', code: 'KeyG', metaKey: true, altKey: true, shiftKey: true }],
    ['Ctrl+Alt+G', { key: '©', code: 'KeyG', ctrlKey: true, altKey: true }],
    ['⌘⌥G', { key: '©', code: 'KeyG', metaKey: true, altKey: true }],
    ['Ctrl+G (grid)', { key: 'g', code: 'KeyG', ctrlKey: true }],
  ]],
  ['Windows', 'Win32', { key: 'g', code: 'KeyG', ctrlKey: true, altKey: true }, { key: 'G', code: 'KeyG', ctrlKey: true, shiftKey: true }, [
    ['Win+Shift+G', { key: 'G', code: 'KeyG', metaKey: true, shiftKey: true }],
    ['Ctrl+G (grid)', { key: 'g', code: 'KeyG', ctrlKey: true }],
    ['Ctrl+Alt+Shift+G', { key: 'G', code: 'KeyG', ctrlKey: true, altKey: true, shiftKey: true }],
    ['Win+G', { key: 'g', code: 'KeyG', metaKey: true }],
    ['Alt+G', { key: 'g', code: 'KeyG', altKey: true }],
  ]],
] as const)('Create / Remove container shortcuts on %s', (_, platform, combo, unwrapCombo, others) => {
  let hook: ReturnType<typeof renderHook>;
  beforeEach(() => {
    setPlatform(platform);
    wrap.mockClear();
    unwrap.mockClear();
    localStorage.removeItem('sq:grid');
    _resetGridCacheForTests();
    tool.isPreview = false;
    mockDoc.getMap('meta').set('projectId', PROJECT);
    hook = renderHook(() => useKeyboardShortcuts(), { wrapper: Wrapper });
  });
  afterEach(() => {
    mockDoc.getMap('meta').set('projectId', '');
    document.body.innerHTML = '';
  });

  it('wraps the selection and keeps the browser from acting on the key', () => {
    const e = press(combo);
    expect(wrap).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
    expect(getGrid(PROJECT).on).toBe(false);
  });

  it('removes the container on the shifted combo, once while the key is held', () => {
    const e = press(unwrapCombo);
    const held = press({ ...unwrapCombo, key: 'П', repeat: true });
    expect(unwrap).toHaveBeenCalledTimes(1);
    expect(wrap).not.toHaveBeenCalled();
    expect([e.defaultPrevented, held.defaultPrevented]).toEqual([true, true]);
    expect(getGrid(PROJECT).on).toBe(false);
  });

  it('matches the physical key, whatever letter the layout gives', () => {
    press({ ...combo, key: 'п' });
    expect(wrap).toHaveBeenCalledTimes(1);
  });

  it('does not repeat while the key is held', () => {
    const e = press({ ...combo, repeat: true });
    expect(wrap).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(true);
  });

  it.each(others)('does nothing on %s', (_name, init) => {
    press(init);
    expect(wrap).not.toHaveBeenCalled();
    expect(unwrap).not.toHaveBeenCalled();
  });

  it('is ignored while a field has focus', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    press(combo, input);
    press(unwrapCombo, input);
    expect(wrap).not.toHaveBeenCalled();
    expect(unwrap).not.toHaveBeenCalled();
  });

  it('is ignored in preview', () => {
    tool.isPreview = true;
    hook.rerender();
    press(combo);
    press(unwrapCombo);
    expect(wrap).not.toHaveBeenCalled();
    expect(unwrap).not.toHaveBeenCalled();
  });
});

// Create component: ⌥⌘K on a Mac, Ctrl+Alt+K elsewhere. ⌥ changes the letter typed, so the key's place counts.
describe.each([
  ['macOS', 'MacIntel', { key: '˚', code: 'KeyK', metaKey: true, altKey: true }, [
    ['⌘K (component picker)', { key: 'k', code: 'KeyK', metaKey: true }],
    ['Ctrl+Alt+K', { key: '˚', code: 'KeyK', ctrlKey: true, altKey: true }],
    ['⌥⇧⌘K', { key: 'K', code: 'KeyK', metaKey: true, altKey: true, shiftKey: true }],
  ]],
  ['Windows', 'Win32', { key: 'k', code: 'KeyK', ctrlKey: true, altKey: true }, [
    ['Ctrl+K (component picker)', { key: 'k', code: 'KeyK', ctrlKey: true }],
    ['Win+Alt+K', { key: 'k', code: 'KeyK', metaKey: true, altKey: true }],
  ]],
] as const)('Create component shortcut on %s', (_, platform, combo, others) => {
  let hook: ReturnType<typeof renderHook>;
  beforeEach(() => {
    setPlatform(platform);
    create.mockClear();
    tool.isPreview = false;
    hook = renderHook(() => { useKeyboardShortcuts(); return useComponentsModal(); }, { wrapper: Wrapper });
  });
  afterEach(() => { hook.unmount(); document.body.innerHTML = ''; });

  it('creates once, also while the key is held, and leaves the component picker closed', () => {
    const e = press(combo);
    press({ ...combo, repeat: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
    expect((hook.result.current as ReturnType<typeof useComponentsModal>).isModalOpen).toBe(false);
  });

  it.each(others)('%s does not', (_name, init) => {
    press(init);
    expect(create).not.toHaveBeenCalled();
  });

  it('waits for the layer the last gesture made to be selected, then acts on it once', async () => {
    setLocalPendingSelection('src/pages/index.astro', 4); // Create container just landed: the canvas has not shown it yet
    press(combo);
    expect(create).not.toHaveBeenCalled();
    clearLocalPendingSelection(); // the scan selected it
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  });

  it('typing in a field keeps its keys', () => {
    const input = document.body.appendChild(document.createElement('input'));
    press(combo, input);
    expect(create).not.toHaveBeenCalled();
  });
});
