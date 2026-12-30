/** Reset text, style and image in the Design panel's menus (2026-12-26 design, part 3). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

const INDEX = 'src/pages/index.astro', LAB = 'src/component-pages/Lab.astro';
const FILE = 'src/components/Header.astro', P = '~p5e23e503da89f633';

const h = vi.hoisted(() => ({
  doc: null as unknown as Y.Doc,
  key: '',
  scan: new Map<string, unknown>(),
  files: {} as Record<string, string>,
  claim: { stage: () => {}, commit: () => {} },
  takeSnapshot: vi.fn(), resetLayers: vi.fn(),
}));

vi.mock('@/store/hooks', () => ({
  useEditorDoc: () => h.doc, useYjsValue: (sel: (doc: unknown) => unknown) => sel(h.doc), useDispatch: () => vi.fn(),
}));
vi.mock('@/hooks/useLocalProjectPath', () => ({ useLocalProjectPath: () => '/site' }));
vi.mock('@/context/SelectionContext', () => ({
  useSelectedElement: () => ({ key: h.key, sourceLocation: null, tagName: 'div', classes: '', computedStyles: null, parentDisplay: null,
    linkHref: null, linkTarget: null, linkAriaLabel: null, imageSrc: null, imageAlt: null, imagePreviewDataUrl: null, postSlug: null,
    hasSelection: true, isEditingText: false }),
  useSelectionContext: () => ({ additionalSelections: [], selectedSourceLocation: null }),
  useTextSelection: () => ({ hasTextSelection: false, isInsideLink: false, isLinkInteracting: false, setLinkInteracting: vi.fn() }),
  useScannedElements: () => ({ scannedByKey: h.scan }),
  useScannedElementsRef: () => ({ scannedByKeyRef: { current: h.scan } }),
}));
vi.mock('@/context/ClassStoreContext', () => ({
  useClassStore: () => ({ setClasses: vi.fn(), getClassesFromYjs: () => '' }), useElementClasses: () => '',
}));
vi.mock('@/context/StateContext', () => ({ useActiveState: () => ({ activeState: 'default', isEditingState: false }) }));
vi.mock('@/context/BreakpointContext', () => ({
  useActiveBreakpoint: () => ({ activeBreakpoint: 'xs', isEditingBreakpoint: false }), PRIMARY_BREAKPOINT: 'xs',
}));
vi.mock('@/context/ThemeContext', () => ({ useActiveTheme: () => ({ activeTheme: 'light', isEditingDark: false }) }));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: h.takeSnapshot, claimSnapshot: () => h.claim }) }));
vi.mock('@/context/PostEditorContext', () => ({ usePostEditor: () => ({ openPost: vi.fn(), previewPost: vi.fn() }) }));
vi.mock('@/hooks/useSourceHtml', () => ({ useSourceHtml: () => ({ sourceHtml: '', refetchSourceHtml: vi.fn(), setSourceHtml: vi.fn() }) }));
vi.mock('@/hooks/useComponentLibrary', () => ({ useComponentLibrary: () => ({ builtIn: [], userProject: [], refresh: vi.fn() }) }));
vi.mock('@/hooks/useBlogSlotContext', () => ({ useBlogSlotContext: () => ({ isInsideBlogSlot: false, blogSlotKey: null }) }));
vi.mock('@/hooks/useLayoutLibrary', () => ({ useLayoutLibrary: () => ({ layouts: [], isLoading: false, error: null, refresh: () => {} }) }));
vi.mock('@/hooks/useBlogBinding', () => ({ useBlogBinding: () => null }));
vi.mock('@/utils/localElementSource', async (orig) => ({ ...await orig<object>(), readLocalFile: async (f: string) => h.files[f] }));
vi.mock('@/utils/acceptedSource', () => ({ currentSourceLocation: async (l: unknown) => l, settleAcceptedWrites: async () => {} }));
vi.mock('@/services/durableEdits/projectedSource', async (orig) => ({ ...await orig<object>(), readProjectedSourceState: async (_: string, f: string) => h.files[f] ?? null }));
vi.mock('@/store/localMasterOverrides', async (orig) => ({ ...await orig<object>(), resetLocalOverrides: h.resetLayers }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../blocks/BlogBindingBlock', () => ({ BlogBindingBlock: () => null }));
vi.mock('../blocks/CardFieldsBlock', () => ({ CardFieldsBlock: () => null }));
vi.mock('../ElementDesignPanel', () => ({ default: () => null }));

import { DesignBar } from '../DesignBar';
import { applyCommand } from '@/store/commands';
import { PREVIEW_RELOAD_EVENT } from '@/components/Canvas/reloadPreview';
import { setLocalComponentViewFile } from '@/services/localComponentView';
import { _resetStructuralWriteInFlightForTests } from '@/store/structuralWriteGuard';
import { setLocalPageFile } from '@/utils/localPageSync';

const ROOT = (file: string) => `${file}:2:1${P}`, INNER = (file: string) => `${file}:3:3${P}`;
const show = async (key: string, { page = INDEX, file = FILE } = {}) => {
  setLocalPageFile(page); setLocalComponentViewFile(page === INDEX ? null : page);
  h.key = key;
  const layer = (k: string, parentKey: string | null) => [k, { key: k, classes: '', parentKey, tagName: 'div', rect: { left: 0, top: 0, width: 1, height: 1 },
    sourceLocation: { file, line: Number(k.split(':')[1]), column: Number(k.split(':')[2][0]) }, usageLocation: { file: page, line: 4, column: 1 } }] as const;
  h.scan = new Map([layer(ROOT(file), null), layer(INNER(file), ROOT(file))]);
  h.files = { [page]: '---\n\n---\n<Header />\n', [file]: '\n<div>\n  <p>Hi</p>\n</div>\n' };
  render(<DesignBar />);
  await act(async () => { await new Promise(r => setTimeout(r, 20)); });
};
const text = (key: string) => applyCommand(h.doc, { type: 'UPDATE_SOURCE_TEXT', sourceKey: key, textContent: 'x', originalText: 'y' });
const style = (key: string, file = FILE) => {
  applyCommand(h.doc, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: key, classes: 'a', sourceLocation: { file, line: 3, column: 3 } });
  applyCommand(h.doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: key, classes: 'a b' });
};
const items = (title: string) => {
  fireEvent.click(screen.getByTitle(title));
  return screen.getAllByRole('menuitem').map(item => item.textContent!.replace(/(⌥|Ctrl).*/, ''));
};
const reloads = vi.fn();

beforeEach(() => {
  vi.clearAllMocks(); _resetStructuralWriteInFlightForTests();
  h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', 'p1');
  h.resetLayers.mockResolvedValue(undefined);
  window.addEventListener(PREVIEW_RELOAD_EVENT, reloads);
});
afterEach(() => { window.removeEventListener(PREVIEW_RELOAD_EVENT, reloads); setLocalPageFile(null); setLocalComponentViewFile(null); });

describe('the resets of one layer in the Design panel', () => {
  it('T15b.1 a changed layer inside an instance has a menu with exactly its resets', async () => {
    text(INNER(FILE)); style(INNER(FILE));
    await show(INNER(FILE));
    expect(screen.queryByTitle('Component options')).toBeNull();
    expect(screen.queryByTitle('Go to main component')).toBeNull();
    expect(items('Layer options')).toEqual(['Reset text', 'Reset style']);
    fireEvent.click(screen.getByText('Reset style'));
    await waitFor(() => expect(reloads).toHaveBeenCalledTimes(1));
    expect(h.takeSnapshot).toHaveBeenCalledTimes(1);
    expect(h.resetLayers.mock.calls).toEqual([[h.doc, [expect.objectContaining({ kind: 'classes', key: INNER(FILE) })], h.claim]]);
  });

  it('T15b.1 an unchanged one has none, also beside a changed one', async () => {
    text(ROOT(FILE));
    await show(INNER(FILE));
    expect(screen.queryByTitle('Layer options')).toBeNull();
    expect(screen.queryByTitle('Component options')).toBeNull();
  });

  it('T15b.2 the outermost layer has them in the instance menu', async () => {
    text(ROOT(FILE));
    await show(ROOT(FILE));
    expect(screen.queryByTitle('Layer options')).toBeNull();
    expect(items('Component options')).toEqual(['Go to main component', 'Push changes to main component', 'Reset text', 'Reset all changes', 'Detach instance']);
  });

  it('T15b.2 a layout keeps its words', async () => {
    const file = 'src/layouts/Base.astro';
    text(ROOT(file));
    await show(ROOT(file), { file });
    expect(items('Component options')).toEqual(['Push changes to source', 'Reset text', 'Reset to master', 'Go to source']);
  });

  it('none on a component page', async () => {
    text(INNER(FILE));
    await show(INNER(FILE), { page: LAB });
    expect(screen.queryByTitle('Layer options')).toBeNull();
  });
});
