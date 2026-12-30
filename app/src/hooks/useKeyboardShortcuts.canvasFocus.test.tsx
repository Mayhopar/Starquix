/**
 * Canvas keys act on the canvas only while the keyboard is on it (findings #4, #19, #12).
 *
 * Delete, Enter, Tab, Escape, digits, tool letters and the element clipboard act only while focus is on the canvas —
 * nothing focused, the canvas or its iframe, or the Layers tree — on the Design view, with no window open. A focused
 * control keeps its own keys, an open window owns the keyboard, and the pen owns its keys while a path is in progress.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, render, act, fireEvent } from '@testing-library/react';
import * as Y from 'yjs';
import type { ReactNode } from 'react';
import { SelectionProvider, type ScannedElement } from '@/context/SelectionContext';
import { useSelection } from '@/test/mergedSelectionHook';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';
import { Modal } from '@/components/ui/Modal';
import { PenOverlay } from '@/components/Canvas/PenOverlay';
import { Menu, MenuItem } from '@/components/ui/Menu';
import { Popover } from '@/components/ui/Popover';
import { createLocalComponent } from '@/components/Editor/localStructuralOps';
import { clearLocalPendingSelection, setLocalPendingSelection } from '@/utils/localPendingSelection';
import { setLocalPageFile } from '@/utils/localPageSync';

const mockDoc = new Y.Doc();
const m = vi.hoisted(() => {
  const tool = { current: 'select' };
  const setActiveTool = vi.fn();
  return {
    tool, setActiveTool, dispatch: vi.fn(() => true), undo: vi.fn(), takeSnapshot: vi.fn(),
    useTool: () => ({ activeTool: tool.current, setActiveTool, isPreview: false, setPreview: vi.fn() }),
  };
});
vi.mock('@/store/hooks', () => ({ useDispatch: () => m.dispatch, useYjsValue: () => null, useEditorDoc: () => mockDoc }));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ undo: m.undo, redo: vi.fn(), takeSnapshot: m.takeSnapshot }) }));
vi.mock('@/context', () => ({ useClassStore: () => ({}), useTool: m.useTool }));
vi.mock('@/context/ToolContext', () => ({ useTool: m.useTool }));
vi.mock('@/utils/smartInsertion', () => ({ findInsertionTarget: () => ({ parentKey: null, insertIndex: 0 }) }));
const shortcuts = vi.hoisted(() => ({
  detach: vi.fn(), create: vi.fn(), wrap: vi.fn(), unwrap: vi.fn(), duplicate: vi.fn(), copy: vi.fn(), cut: vi.fn(), paste: vi.fn(),
}));
vi.mock('@/hooks/useWrapSelection', () => ({ useWrapSelection: (run?: unknown) => (run === createLocalComponent ? shortcuts.create : run ? shortcuts.unwrap : shortcuts.wrap) }));
vi.mock('@/hooks/useDetachInstances', () => ({ useDetachInstances: () => shortcuts.detach }));
vi.mock('@/clipboard/clipboardActions', () => ({
  duplicateSelection: shortcuts.duplicate, copySelection: shortcuts.copy, cutSelection: shortcuts.cut, pasteClipboard: shortcuts.paste,
}));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

const el = (key: string): ScannedElement => ({
  key, parentKey: null, tagName: 'div', classes: '', rect: { top: 0, left: 0, width: 100, height: 100 }, hasSourceTracking: true,
});
const Wrapper = ({ children }: { children: ReactNode }) => <SelectionProvider>{children}</SelectionProvider>;

/** The editor with element 'a' (of siblings a, b) selected. */
function mountEditor(designSurface?: boolean) {
  const hook = renderHook(() => { const selection = useSelection(); useKeyboardShortcuts(designSurface); return selection; }, { wrapper: Wrapper });
  act(() => hook.result.current.setScannedElements([el('a'), el('b')]));
  act(() => hook.result.current.select('a', { tagName: 'div' }));
  return { selected: () => hook.result.current.selectedKey };
}

/** A keydown the way the browser sends it: at the focused element (body when nothing is). */
function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = document.activeElement ?? document.body) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(event); });
  return event;
}

function focusNew<K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement = document.body): HTMLElementTagNameMap[K] {
  const node = parent.appendChild(document.createElement(tag));
  node.tabIndex = 0;
  node.focus();
  return node;
}

const breakpointSwitched = () => m.dispatch.mock.calls.some((c) => (c as unknown[])[0] && ((c as unknown[])[0] as { type: string }).type === 'SET_BREAKPOINT');

beforeEach(() => { document.body.innerHTML = ''; m.tool.current = 'select'; });
afterEach(() => vi.clearAllMocks());

describe('canvas keys need the keyboard on the canvas (#4, #19)', () => {
  it('#19 a focused toolbar button keeps Enter and Tab; Escape, letters and Delete leave the canvas alone', () => {
    const editor = mountEditor();
    focusNew('button');
    const onEdit = vi.fn();
    window.addEventListener('sq:request-edit-mode', onEdit);
    expect(press('Enter').defaultPrevented).toBe(false); // the button is clicked, not the canvas text
    window.removeEventListener('sq:request-edit-mode', onEdit);
    expect(onEdit).not.toHaveBeenCalled();
    expect(press('Tab').defaultPrevented).toBe(false); // focus moves on
    press('Escape');
    press('t');
    press('Backspace');
    expect(editor.selected()).toBe('a');
    expect(m.setActiveTool).not.toHaveBeenCalled();
    expect(m.takeSnapshot).not.toHaveBeenCalled();
  });

  it('#19 a focused dropdown keeps digits and letters for its type-ahead; the breakpoint and tool stay', () => {
    mountEditor();
    focusNew('select');
    press('3');
    press('b');
    expect(breakpointSwitched()).toBe(false);
    expect(m.setActiveTool).not.toHaveBeenCalled();
  });

  it('#4 an open window owns the keyboard: digits, letters and Backspace never reach the canvas behind it', () => {
    const editor = mountEditor();
    const { getByText } = render(<Modal isOpen onClose={vi.fn()} aria-label="Publish"><button>Cancel</button></Modal>);
    const cancel = getByText('Cancel');
    cancel.focus();
    press('2');
    press('p');
    expect(press('Backspace').defaultPrevented).toBe(false);
    // The focused control went away (a button disabled while publishing): still the window's keyboard.
    cancel.blur();
    press('Backspace');
    expect(editor.selected()).toBe('a');
    expect(m.takeSnapshot).not.toHaveBeenCalled();
    expect(breakpointSwitched()).toBe(false);
    expect(m.setActiveTool).not.toHaveBeenCalled();
  });

  it('#4 Escape closes the window and leaves the canvas selection alone', () => {
    const editor = mountEditor();
    const onClose = vi.fn();
    const { getByText } = render(<Modal isOpen onClose={onClose} aria-label="Publish"><button>Cancel</button></Modal>);
    getByText('Cancel').focus();
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(editor.selected()).toBe('a');
  });

  it('#4 with the Content/Assets view showing, Backspace and digits leave the hidden canvas alone', () => {
    const editor = mountEditor(false);
    press('Backspace');
    press('2');
    expect(editor.selected()).toBe('a');
    expect(m.takeSnapshot).not.toHaveBeenCalled();
    expect(breakpointSwitched()).toBe(false);
  });

  it('the canvas keeps its keys: nothing focused, the Layers tree, the canvas iframe (keys relayed by the bridge)', () => {
    const editor = mountEditor();
    expect(press('Tab').defaultPrevented).toBe(true); // nothing focused
    expect(editor.selected()).toBe('b');
    const layers = document.body.appendChild(Object.assign(document.createElement('div'), { tabIndex: 0 }));
    layers.setAttribute('data-canvas-keys', '');
    focusNew('div', layers); // a layer row
    press('2');
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'SET_BREAKPOINT', breakpoint: 'sm' });
    const canvas = document.body.appendChild(document.createElement('div'));
    canvas.setAttribute('data-canvas-keys', '');
    canvas.appendChild(document.createElement('iframe')).focus();
    press('Backspace', {}, document); // the parent re-dispatches the iframe's key on its document
    expect(m.takeSnapshot).toHaveBeenCalled();
  });

  it('a control that is disabled by its own click has no keys to keep: the next key acts on the canvas', () => {
    mountEditor();
    const apply = focusNew('button');
    apply.disabled = true;
    expect(document.activeElement).toBe(apply); // the browser moves the focus only with its next frame
    press('2');
    expect(m.dispatch).toHaveBeenCalledWith({ type: 'SET_BREAKPOINT', breakpoint: 'sm' });
    press('Backspace');
    expect(m.takeSnapshot).toHaveBeenCalledTimes(1);
  });

  it('a disabled control in an open window still leaves the keyboard to the window', () => {
    const editor = mountEditor();
    const { getByText } = render(<Modal isOpen onClose={vi.fn()} aria-label="Publish"><button>Publish</button></Modal>);
    const publish = getByText('Publish') as HTMLButtonElement;
    publish.focus();
    publish.disabled = true;
    press('Backspace');
    expect(editor.selected()).toBe('a');
    expect(m.takeSnapshot).not.toHaveBeenCalled();
  });

  it('app commands stay global: ⌘Z still undoes while a toolbar button has focus', () => {
    mountEditor();
    focusNew('button');
    press('z', { metaKey: true, ctrlKey: true });
    expect(m.undo).toHaveBeenCalledTimes(1);
  });
});

describe('#12 the pen owns its keys while a path is in progress', () => {
  it('Backspace removes the last anchor only — the element selected before P stays', () => {
    m.tool.current = 'pen';
    const onCommit = vi.fn();
    let selection!: ReturnType<typeof useSelection>;
    function Host() {
      selection = useSelection();
      useKeyboardShortcuts();
      return <PenOverlay scale={1} position={{ x: 0, y: 0 }} canvasWidth={375} viewportWidth={375} onPathCommitted={onCommit} />;
    }
    const { container } = render(<Host />, { wrapper: Wrapper });
    act(() => selection.setScannedElements([el('heading')]));
    act(() => selection.select('heading', { tagName: 'h1' }));
    const overlay = container.querySelector('[data-testid="pen-overlay"]') as HTMLElement;
    for (const [x, y] of [[10, 10], [60, 10], [60, 60]]) {
      fireEvent.mouseDown(overlay, { clientX: x, clientY: y });
      fireEvent.mouseUp(overlay, { clientX: x, clientY: y });
    }
    press('Backspace');
    expect(m.takeSnapshot).not.toHaveBeenCalled(); // the element delete never ran
    expect(selection.selectedKey).toBe('heading');
    press('Enter');
    expect(JSON.parse(onCommit.mock.calls[0][0].penPath).anchors).toHaveLength(2);
  });
});

// A click on a panel button or tab leaves the focus there. The ⌘ shortcuts on the selected layer act all the same.
describe.each([['macOS', 'MacIntel'], ['Windows', 'Win32']])('the ⌘ shortcuts on the selection with focus on a control, %s', (_, platform) => {
  const mac = platform === 'MacIntel';
  const mod = mac ? { metaKey: true } : { ctrlKey: true };
  const COMBOS = {
    detach: { key: mac ? '∫' : 'b', code: 'KeyB', ...mod, altKey: true },
    create: { key: mac ? '˚' : 'k', code: 'KeyK', ...mod, altKey: true },
    wrap: { key: 'g', code: 'KeyG', ...mod, altKey: !mac },
    unwrap: { key: 'G', code: 'KeyG', ...mod, shiftKey: true },
    duplicate: { key: 'd', code: 'KeyD', ...mod },
    copy: { key: 'c', code: 'KeyC', ...mod },
    cut: { key: 'x', code: 'KeyX', ...mod },
    paste: { key: 'v', code: 'KeyV', ...mod },
  };
  type Name = keyof typeof COMBOS;
  const NAMES = Object.keys(COMBOS) as Name[];
  const INDEX = 'src/pages/index.astro', CARD = 'src/components/Card.astro:2:1~p1111111111111111';
  const pressCombo = (name: Name, init: KeyboardEventInit = {}) => press(COMBOS[name].key, { ...COMBOS[name], ...init });
  /** Presses every shortcut once; which of them acted, and which were kept from the browser. */
  const pressAll = () => {
    NAMES.forEach(name => shortcuts[name].mockClear());
    const taken = NAMES.filter(name => pressCombo(name).defaultPrevented);
    return { taken, calls: NAMES.flatMap(name => shortcuts[name].mock.calls.map(() => name)) };
  };
  const ALL = { taken: NAMES, calls: NAMES }, NONE = { taken: [], calls: [] };

  const was = navigator.platform;
  let editor: ReturnType<typeof renderHook<ReturnType<typeof useSelection>, unknown>>;
  const mount = (designSurface?: boolean) => {
    editor = renderHook(() => { const selection = useSelection(); useKeyboardShortcuts(designSurface); return selection; }, { wrapper: Wrapper });
    act(() => editor.result.current.setScannedElements([
      { ...el(CARD), sourceLocation: { file: 'src/components/Card.astro', line: 2, column: 1 }, usageLocation: { file: INDEX, line: 5, column: 1 } } as ScannedElement, el('b')]));
    act(() => editor.result.current.select(CARD, { tagName: 'div' }));
  };
  const focusTab = () => { const tab = focusNew('button'); tab.setAttribute('role', 'tab'); return tab; };
  beforeEach(() => {
    Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
    setLocalPageFile(INDEX);
  });
  afterEach(() => {
    clearLocalPendingSelection();
    setLocalPageFile(null);
    window.getSelection()?.removeAllRanges();
    Object.defineProperty(navigator, 'platform', { value: was, configurable: true });
  });

  it.each([['a button', () => focusNew('button')], ['a tab', focusTab]])('F1 on %s each acts once', (_name, focus) => {
    mount();
    focus();
    expect(pressAll()).toEqual(ALL);
    for (const name of ['detach', 'create', 'wrap', 'unwrap'] as const) {
      expect(pressCombo(name, { repeat: true }).defaultPrevented).toBe(true);
      expect(shortcuts[name], `${name}, key held`).toHaveBeenCalledTimes(1);
    }
  });

  it.each([['a button', () => focusNew('button')], ['a tab', focusTab]])('F2 on %s the bare keys, Delete and ⌘Backspace stay with it', (_name, focus) => {
    mount();
    focus();
    const keys: Array<[string, KeyboardEventInit?]> = [['Enter'], [' '], ['Tab'], ['Tab', { shiftKey: true }], ['ArrowUp'], ['ArrowDown'], ['ArrowLeft'], ['ArrowRight'],
      ['t'], ['b'], ['d'], ['2'], ['Escape'], ['Delete'], ['Backspace'], ['Delete', mod], ['Backspace', mod]];
    for (const [key, init] of keys) expect(press(key, init).defaultPrevented, key).toBe(false);
    expect(editor.result.current.selectedKey).toBe(CARD);
    expect(m.setActiveTool).not.toHaveBeenCalled();
    expect(m.dispatch).not.toHaveBeenCalled();
    expect(m.takeSnapshot).not.toHaveBeenCalled();
    for (const name of NAMES) expect(shortcuts[name]).not.toHaveBeenCalled();
  });

  it('F3 a text field, a dropdown and editable text keep them all', () => {
    mount();
    for (const tag of ['input', 'textarea', 'select'] as const) { focusNew(tag); expect(pressAll(), tag).toEqual(NONE); }
    for (const value of ['true', '', 'plaintext-only']) {
      const text = focusNew('div');
      text.setAttribute('contenteditable', value);
      expect(pressAll(), `contenteditable="${value}"`).toEqual(NONE);
      focusNew('span', text);
      expect(pressAll(), 'inside editable text').toEqual(NONE);
    }
  });

  it.each([
    ['Menu', <Menu key="m" trigger={<button>open</button>}><MenuItem label="Rename" /></Menu>],
    ['Popover', <Popover key="p" trigger={<button>open</button>}><span>Colour</span></Popover>],
  ])('F4 an open %s keeps them all while the focus is on its button; closed, they act', (_name, ui) => {
    mount();
    const trigger = render(ui).getByText('open');
    trigger.focus();
    fireEvent.click(trigger);
    expect(trigger).toHaveFocus();
    expect(pressAll()).toEqual(NONE);
    fireEvent.click(trigger);
    expect(pressAll()).toEqual(ALL);
  });

  it('F4 an open window keeps them all, also from the button behind it; closed, they act', () => {
    mount();
    const opener = focusNew('button');
    const ui = (open: boolean) => <Modal isOpen={open} onClose={vi.fn()} aria-label="Publish"><button>Cancel</button></Modal>;
    const view = render(ui(true));
    expect(pressAll()).toEqual(NONE);
    opener.focus();
    expect(pressAll()).toEqual(NONE);
    view.rerender(ui(false));
    opener.focus();
    expect(pressAll()).toEqual(ALL);
  });

  it('an open menu changes nothing while the keyboard is on the canvas', () => {
    mount();
    fireEvent.click(render(<Menu trigger={<button>open</button>}><MenuItem label="Rename" /></Menu>).getByText('open'));
    expect(document.activeElement).toBe(document.body);
    expect(pressAll()).toEqual(ALL);
  });

  it('F5 text selected in the panel: copy, cut and paste are the browser\'s, the others act', () => {
    mount();
    const text = document.body.appendChild(document.createElement('p'));
    text.textContent = 'An error to copy';
    focusNew('button');
    window.getSelection()!.selectAllChildren(text);
    const others = NAMES.filter(name => !['copy', 'cut', 'paste'].includes(name));
    expect(pressAll()).toEqual({ taken: others, calls: others });
    setLocalPendingSelection(INDEX, 9); // also while a selection is on its way
    act(() => editor.result.current.select(null));
    for (const name of ['copy', 'cut', 'paste'] as const) expect(pressCombo(name).defaultPrevented, name).toBe(false);
  });

  it('F6 outside the Design view none acts', () => {
    mount(false);
    focusNew('button');
    expect(pressAll()).toEqual(NONE);
  });

  it('waits for a selection on its way, then acts once; Backspace does not wait and stays with the button', async () => {
    mount();
    act(() => editor.result.current.select(null));
    focusNew('button');
    setLocalPendingSelection(INDEX, 5);
    expect(press('Backspace').defaultPrevented).toBe(false);
    expect(pressCombo('duplicate').defaultPrevented).toBe(true);
    expect(shortcuts.duplicate).not.toHaveBeenCalled();
    act(() => editor.result.current.select(CARD, { tagName: 'div' })); // the scan selected it
    clearLocalPendingSelection();
    await vi.waitFor(() => expect(shortcuts.duplicate).toHaveBeenCalledTimes(1));
    expect(editor.result.current.selectedKey).toBe(CARD);
    expect(m.takeSnapshot).not.toHaveBeenCalled();
  });
});
