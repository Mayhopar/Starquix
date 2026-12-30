/** When the Design panel offers Reset all changes, and what it and ↻ take back (2026-12-26 design, part 3). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

const INDEX = 'src/pages/index.astro', LAB = 'src/component-pages/Lab.astro';
const FILE = 'src/components/Header.astro', P = '~p5e23e503da89f633';
const USAGE = { file: INDEX, line: 4, column: 1 };

const h = vi.hoisted(() => ({
  doc: null as unknown as Y.Doc,
  key: '',
  scan: new Map<string, unknown>(),
  files: {} as Record<string, string>,
  claim: { stage: () => {}, commit: () => {} },
  takeSnapshot: vi.fn(), resetAll: vi.fn(), resetLayers: vi.fn(), outdated: false, error: vi.fn(),
  cards: [] as string[],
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
vi.mock('@/utils/cardTitleLock', async (orig) => ({ ...await orig<object>(),
  cardAssignmentOf: (file: string) => h.cards.includes(file) ? { card: true, collections: [], conflict: [] } : null }));
vi.mock('@/utils/localElementSource', async (orig) => ({ ...await orig<object>(), readLocalFile: async (f: string) => h.files[f] }));
vi.mock('@/utils/acceptedSource', () => ({ currentSourceLocation: async (l: unknown) => l, settleAcceptedWrites: async () => {} }));
vi.mock('@/services/durableEdits/propOverrideCommands', async (orig) => ({ ...await orig<object>(), resetAllChanges: h.resetAll }));
vi.mock('@/store/localMasterOverrides', async (orig) => ({ ...await orig<object>(), resetLocalOverrides: h.resetLayers, localMasterOutdated: () => h.outdated }));
vi.mock('react-hot-toast', () => ({ default: { error: h.error, success: vi.fn() } }));
vi.mock('../blocks/BlogBindingBlock', () => ({ BlogBindingBlock: () => null }));
vi.mock('../blocks/CardFieldsBlock', () => ({ CardFieldsBlock: () => null }));
vi.mock('../ElementDesignPanel', () => ({ default: () => null }));

import { DesignBar } from '../DesignBar';
import { applyCommand } from '@/store/commands';
import { PREVIEW_RELOAD_EVENT } from '@/components/Canvas/reloadPreview';
import { setLocalComponentViewFile } from '@/services/localComponentView';
import { _resetStructuralWriteInFlightForTests } from '@/store/structuralWriteGuard';
import { setLocalExpectedRoute, setLocalPageFile } from '@/utils/localPageSync';
import { noteScan } from '@/utils/propOverrides';

const COMPONENT = `---\ninterface Props {\n  label?: string;\n  size?: 'S' | 'L';\n  title?: string;\n}\nconst { label = 'Buy', size = 'S', title } = Astro.props;\n---\n<div>{label}</div>\n`;
/** One instance of `file` on the page, its tag as given. */
const place = (tag: string, { file = FILE, usage = USAGE, copies = 1 } = {}) => {
  h.files = { [INDEX]: `---\nimport Header from 'x';\n---\n${tag}\n`, [file]: COMPONENT };
  h.key = `${file}:9:1${P}`;
  h.scan = new Map(Array.from({ length: copies }, (_, copy) => {
    const key = `${h.key}${copy ? `#${copy}` : ''}`;
    return [key, { key, classes: '', parentKey: null, tagName: 'div', rect: { left: 0, top: 0, width: 1, height: 1 },
      sourceLocation: { file, line: 9, column: 1 }, usageLocation: usage }];
  }));
};
const changeLayer = () => applyCommand(h.doc, { type: 'UPDATE_SOURCE_TEXT', sourceKey: h.key, textContent: 'x', originalText: 'y' });
const show = async () => { const view = render(<DesignBar />); await act(async () => { await new Promise(r => setTimeout(r, 0)); }); return view; };
const item = (name = 'Reset all changes') => {
  if (!screen.queryAllByRole('menuitem').length) fireEvent.click(screen.getByTitle('Component options'));
  return screen.getByRole('menuitem', { name });
};
const isOn = (name?: string) => item(name).getAttribute('aria-disabled') !== 'true';
const reloads = vi.fn();

beforeEach(() => {
  vi.clearAllMocks(); _resetStructuralWriteInFlightForTests();
  h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', 'p1');
  h.outdated = false; h.cards = [];
  h.resetAll.mockResolvedValue(undefined); h.resetLayers.mockResolvedValue(undefined);
  setLocalPageFile(INDEX); setLocalComponentViewFile(null);
  window.addEventListener(PREVIEW_RELOAD_EVENT, reloads);
});
afterEach(() => { window.removeEventListener(PREVIEW_RELOAD_EVENT, reloads); setLocalPageFile(null); setLocalComponentViewFile(null); vi.restoreAllMocks(); });

describe('Reset all changes in the Design panel', () => {
  it('T15a.4 only an option changed: on, and it resets this instance with its tag, in one undo step', async () => {
    place('<Header label="Pay" />');
    await show();
    expect(isOn()).toBe(true);
    fireEvent.click(item());
    await waitFor(() => expect(reloads).toHaveBeenCalledTimes(1));
    expect(h.takeSnapshot).toHaveBeenCalledTimes(1);
    expect(h.resetAll.mock.calls).toEqual([[{ doc: h.doc, componentPath: FILE, placement: P.slice(1), usage: USAGE, snapshot: h.claim }]]);
  });

  it.each([
    ['only a choice list changed', '<Header size="L" />'],
    ['an option without a default', '<Header title="Hello" />'],
    ['an option set in code', '<Header label={name} />'],
    ['nothing changed', '<Header />'],
  ])('T15a.4, T15a.5 off with %s', async (_, tag) => {
    place(tag);
    await show();
    expect(isOn()).toBe(false);
  });

  it('in a list its one tag is reset', async () => {
    place('<Header label="Pay" />', { copies: 3 });
    await show();
    fireEvent.click(item());
    await waitFor(() => expect(h.resetAll).toHaveBeenCalledTimes(1));
    expect(h.resetAll.mock.calls[0][0].usage).toEqual(USAGE);
  });

  it.each([
    ['a blog list', { file: 'src/components/BlogSlot.astro' }, 'Reset all changes'],
    ['a post card', { file: 'src/components/PostCard.astro' }, 'Reset all changes'],
    ['a layout', { file: 'src/layouts/Base.astro' }, 'Reset to master'],
    ['a tag in another file', { usage: { file: 'src/layouts/Base.astro', line: 4, column: 1 } }, 'Reset all changes'],
  ])('T15a.5 the options of %s are left alone', async (_, where, label) => {
    h.cards = ['src/components/PostCard.astro'];
    place('<Header label="Pay" />', where);
    const view = await show();
    expect(isOn(label)).toBe(false);
    view.unmount();
    changeLayer();
    await show();
    fireEvent.click(item(label));
    await waitFor(() => expect(h.resetAll).toHaveBeenCalledTimes(1));
    expect(h.resetAll.mock.calls[0][0].usage).toBeNull();
  });

  it('T15a.6 ↻ takes back the layer changes only', async () => {
    place('<Header label="Pay" />'); changeLayer(); h.outdated = true;
    await show();
    fireEvent.click(screen.getByTitle('Updates available in the main component'));
    await waitFor(() => expect(h.resetLayers).toHaveBeenCalledTimes(1));
    expect(h.resetLayers.mock.calls[0][1]).toMatchObject([{ kind: 'text', key: h.key }]);
    expect(h.resetAll).not.toHaveBeenCalled();
  });

  it('T15a.8 a failure says so, keeps its cause for the log, and lets the next change through', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.resetAll.mockRejectedValueOnce(new Error('Component tag is gone'));
    place('<Header label="Pay" />');
    await show();
    fireEvent.click(item());
    await waitFor(() => expect(h.error).toHaveBeenCalledWith("Couldn't reset the changes"));
    expect(log).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ message: 'Component tag is gone' }));
    expect(reloads).not.toHaveBeenCalled();
    fireEvent.click(item());
    await waitFor(() => expect(h.resetAll).toHaveBeenCalledTimes(2));
  });

  it('a canvas that shows old bytes is reloaded, without a message', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.resetAll.mockRejectedValueOnce(new Error('Source changed before acceptance: x'));
    place('<Header label="Pay" />');
    await show();
    fireEvent.click(item());
    await waitFor(() => expect(reloads).toHaveBeenCalledTimes(1));
    expect(h.error).not.toHaveBeenCalled();
  });

  it('a component page has no such item', async () => {
    place('<Header label="Pay" />', { usage: { file: LAB, line: 4, column: 1 } });
    setLocalPageFile(LAB); setLocalComponentViewFile(LAB);
    await show();
    expect(screen.queryByText('Reset all changes')).toBeNull();
  });
});

describe('a layer change that only shows a kept option', () => {
  const layer = (body: string, typed = "size?: 'S' | 'L';") => `---\ninterface Props {\n  ${typed}\n}\n\n\n\n---\n${body}\n`;
  const draw = async (tag: string, component: string, where: Parameters<typeof place>[1] = {}) => {
    place(tag, where);
    h.files[where.file ?? FILE] = component;
    setLocalExpectedRoute('/');
    noteScan([...h.scan.values()] as Parameters<typeof noteScan>[0]);
    changeLayer(); // what the scan stores for a layer that shows a value of the tag
    await show();
  };
  afterEach(() => { noteScan([]); setLocalExpectedRoute(null); });

  it.each([
    ['a choice list', '<Header size="L" />', layer('<div>{Astro.props.size ?? "S"}</div>')],
    ['an option without a default', '<Header title="Hello" />', layer('<div>{Astro.props.title}</div>', 'title?: string;')],
    ['a value set in code', '<Header divText={name} />', layer('<div>{Astro.props.divText ?? "S"}</div>')],
  ])('T15a.4 off with only %s, shown by a layer', async (_, tag, component) => {
    await draw(tag, component);
    await waitFor(() => expect(isOn()).toBe(false));
  });

  it('T15a.4 off for a post card with only a choice list too', async () => {
    h.cards = ['src/components/PostCard.astro'];
    await draw('<Header size="L" />', layer('<div>{Astro.props.size ?? "S"}</div>'), { file: 'src/components/PostCard.astro' });
    await waitFor(() => expect(isOn()).toBe(false));
  });

  it.each([
    ['a changed text beside it', '<Header size="L" divText="x" />', layer('<div>{Astro.props.divText ?? "S"}</div>')],
    ['a changed text that no file carries', '<Header size="L" />', layer('<div>Plain</div>')],
    ['a component that cannot be read', '<Header size="L" />', '<!-- moved -->'],
  ])('on with %s', async (_, tag, component) => {
    await draw(tag, component);
    expect(isOn()).toBe(true);
  });

  it('on as soon as another part of a picture is changed beside a description that stays', async () => {
    place('<Header title="Hello" />');
    h.files[FILE] = layer('<img src="/a.jpg" alt={Astro.props.title ?? "S"} />\n<h3>{Astro.props.title}</h3>');
    setLocalExpectedRoute('/');
    noteScan([...h.scan.values()].map(e => ({ ...e as object, tagName: 'img' })) as Parameters<typeof noteScan>[0]);
    const change = (attribute: 'alt' | 'loading', value: string) => applyCommand(h.doc, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: h.key, attribute, value });
    change('alt', 'Hello');
    const view = await show();
    await waitFor(() => expect(isOn()).toBe(false));
    change('loading', 'eager');
    view.rerender(<DesignBar />);
    await waitFor(() => expect(isOn()).toBe(true));
  });
});
