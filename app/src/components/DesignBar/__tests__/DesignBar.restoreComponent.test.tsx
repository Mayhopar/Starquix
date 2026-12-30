/** Which instance the Design panel offers Restore component for, and what it does (2026-12-26 design, part 1). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

const PAGE_ID = 'page-1';
const FILE = 'src/components/Header.astro', LAB = 'src/component-pages/Lab.astro';
const P = '~p5e23e503da89f633';
const PAGE_KEY = 'src/pages/index.astro:5:1';
const ROOT_KEY = `${FILE}:1:1${P}`;
const CHILD_KEY = `${FILE}:12:3${P}`;
const CARD = 'src/components/Card.astro', CARD_KEY = `${CARD}:4:1~p1111111111111111`;
const RICH = 'text-2xl font-bold text-stone-800';

const h = vi.hoisted(() => ({
  doc: null as unknown,
  localPath: '/Users/me/my-astro-site' as string | null,
  selectedKey: '' as string,
  deleted: [] as Array<{ name: string; path: string }>,
  snapshot: { stage: () => {}, commit: () => {} },
  takeSnapshot: vi.fn(),
  restore: vi.fn(),
  detach: vi.fn(),
  /** The file the instance's tag stands in: the scan carries it when set. */
  usageFile: null as string | null,
  page: null as string | null,
  component: '<h2>Hi</h2>\n',
  /** The instance stands in Card, and Card's tag on the component page. */
  nested: false,
  error: vi.fn(),
}));

vi.mock('@/store/hooks', () => ({
  useEditorDoc: () => h.doc,
  useYjsValue: (sel: (doc: unknown) => unknown) => sel(h.doc),
  useDispatch: () => vi.fn(),
}));

vi.mock('@/hooks/useLocalProjectPath', () => ({
  useLocalProjectPath: () => h.localPath,
}));

vi.mock('@/context/SelectionContext', () => {
  const scan = () => ({
    scannedByKey: new Map([
      [PAGE_KEY, { key: PAGE_KEY, classes: '', parentKey: null, rect: { left: 0, top: 0, width: 1, height: 1 } }],
      [ROOT_KEY, { key: ROOT_KEY, classes: RICH, parentKey: h.nested ? CARD_KEY : PAGE_KEY, ...(h.usageFile && { rect: { left: 0, top: 0, width: 1, height: 1 },
        sourceLocation: { file: FILE, line: 1, column: 1 }, usageLocation: { file: h.usageFile, line: 5, column: 1 } }) }],
      ...(h.nested ? [[CARD_KEY, { key: CARD_KEY, classes: '', parentKey: PAGE_KEY, rect: { left: 0, top: 0, width: 1, height: 1 },
        sourceLocation: { file: CARD, line: 4, column: 1 }, usageLocation: { file: LAB, line: 6, column: 1 } }] as const] : []),
      [CHILD_KEY, { key: CHILD_KEY, classes: RICH, parentKey: ROOT_KEY }],
    ]),
  });
  return ({
  useSelectedElement: () => ({
    key: h.selectedKey,
    sourceLocation: { file: FILE, line: 12, column: 3 },
    tagName: 'h2',
    classes: RICH,
    computedStyles: null,
    parentDisplay: null,
    linkHref: null, linkTarget: null, linkAriaLabel: null,
    imageSrc: null, imageAlt: null, imagePreviewDataUrl: null,
    postSlug: null,
    hasSelection: true,
    isEditingText: false,
  }),
  useSelectionContext: () => ({ additionalSelections: [], selectedSourceLocation: { file: FILE, line: 12, column: 3 } }),
  useTextSelection: () => ({
    hasTextSelection: false, isInsideLink: false,
    isLinkInteracting: false, setLinkInteracting: vi.fn(),
  }),
  useScannedElements: scan,
  useScannedElementsRef: () => ({ scannedByKeyRef: { current: scan().scannedByKey } }),
});
});

vi.mock('@/context/ClassStoreContext', () => ({
  useClassStore: () => ({ setClasses: vi.fn(), getClassesFromYjs: () => RICH }),
  useElementClasses: () => RICH,
}));
vi.mock('@/context/StateContext', () => ({
  useActiveState: () => ({ activeState: 'default', isEditingState: false }),
}));
vi.mock('@/context/BreakpointContext', () => ({
  useActiveBreakpoint: () => ({ activeBreakpoint: 'xs', isEditingBreakpoint: false }),
  PRIMARY_BREAKPOINT: 'xs',
}));
vi.mock('@/context/ThemeContext', () => ({
  useActiveTheme: () => ({ activeTheme: 'light', isEditingDark: false }),
}));
vi.mock('@/context/UndoContext', () => ({
  useUndoContext: () => ({ takeSnapshot: h.takeSnapshot, claimSnapshot: () => h.snapshot }),
}));
vi.mock('@/context/PostEditorContext', () => ({
  usePostEditor: () => ({ openPost: vi.fn(), previewPost: vi.fn() }),
}));
vi.mock('@/hooks/useSourceHtml', () => ({
  useSourceHtml: () => ({ sourceHtml: '', refetchSourceHtml: vi.fn(), setSourceHtml: vi.fn() }),
}));
vi.mock('@/hooks/useComponentLibrary', () => ({
  useComponentLibrary: () => ({ builtIn: [], userProject: [], deleted: h.deleted, refresh: vi.fn() }),
}));
vi.mock('@/services/durableEdits/deleteComponents', async (orig) => ({ ...await orig<object>(), restoreComponent: h.restore }));
vi.mock('@/hooks/useDetachInstances', () => ({ useDetachInstances: () => h.detach }));
vi.mock('@/services/durableEdits/projectedSource', async (orig) => ({ ...await orig<object>(), readProjectedSourceState: async (_: string, file: string) => file === FILE ? h.component : h.page }));
vi.mock('react-hot-toast', () => ({ default: { error: h.error, success: vi.fn() } }));
vi.mock('@/hooks/useBlogSlotContext', () => ({
  useBlogSlotContext: () => ({ isInsideBlogSlot: false, blogSlotKey: null }),
}));
vi.mock('@/hooks/useLayoutLibrary', () => ({
  useLayoutLibrary: () => ({ layouts: [], isLoading: false, error: null, refresh: () => {} }),
}));

vi.mock('@/assets/icons', async (orig) => {
  const actual = await orig<Record<string, unknown>>();
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(actual)) out[k] = () => null;
  return out;
});

vi.mock('../blocks/AnimationsBlock', () => ({ AnimationsSection: () => null }));
vi.mock('../blocks/TypographyBlock', () => ({ TypographyBlock: () => null }));
vi.mock('../blocks/PositionBlock', () => ({ PositionBlock: () => null }));
vi.mock('../blocks/AppearanceBlock', () => ({ AppearanceBlock: () => null }));
vi.mock('../blocks/LayoutAppearanceBlock', () => ({ LayoutAppearanceBlock: () => null }));
vi.mock('../blocks/SpacingBlock', () => ({ SpacingBlock: () => null }));
vi.mock('../blocks/ImageBlock', () => ({ ImageBlock: () => null }));
vi.mock('../blocks/FillBlock', () => ({ FillBlock: () => null }));
vi.mock('../blocks/StrokeBlock', () => ({ StrokeBlock: () => null }));
vi.mock('../blocks/EffectsBlock', () => ({ EffectsBlock: () => null }));
vi.mock('../blocks/LinkBlock', () => ({ LinkBlock: () => null }));
vi.mock('../blocks/SlotBlock', () => ({ SlotBlock: () => null }));
vi.mock('../blocks/SlotTargetBlock', () => ({ SlotTargetBlock: () => null }));
vi.mock('../inputs/ContentFieldPickerPair', () => ({ ContentFieldPickerPair: () => null }));
vi.mock('../tabs/index', () => ({ ClassesTab: () => null, SourceTab: () => null }));
vi.mock('../BlockOverridePills', async (orig) => {
  const actual = await orig<typeof import('../BlockOverridePills')>();
  return { ...actual, BlockOverridePills: () => null };
});

import { DesignBar } from '../DesignBar';
import { setLocalComponentViewFile } from '@/services/localComponentView';
import { setLocalPageFile } from '@/utils/localPageSync';

function buildDoc(): Y.Doc {
  const doc = new Y.Doc();
  doc.getMap('meta').set('currentPageId', PAGE_ID);
  doc.getMap('meta').set('projectId', 'p1');
  const yPage = new Y.Map();
  yPage.set('id', PAGE_ID);
  yPage.set('name', 'Home');
  yPage.set('rootElementIds', new Y.Array());
  yPage.set('children', new Y.Array());
  doc.getMap('pages').set(PAGE_ID, yPage);
  return doc;
}

describe('T5.10 Restore component in the Design panel', () => {
  const button = () => screen.queryByTitle('Restore component');
  beforeEach(() => {
    vi.clearAllMocks();
    h.doc = buildDoc();
    h.selectedKey = ROOT_KEY;
    h.deleted = [{ name: 'Header', path: FILE }];
    h.restore.mockResolvedValue({ ok: true });
    setLocalComponentViewFile(null);
  });
  afterEach(() => { setLocalComponentViewFile(null); vi.restoreAllMocks(); });

  it('an instance on a site page: button and menu item, no go-to', () => {
    render(<DesignBar />);
    expect(button()).toBeTruthy();
    expect(screen.queryByTitle('Go to main component')).toBeNull();
    fireEvent.click(screen.getByTitle('Component options'));
    expect(screen.getByText('Restore component')).toBeTruthy();
  });

  it('an instance on a component page: the button restores that file as one step', async () => {
    setLocalComponentViewFile(LAB);
    render(<DesignBar />);
    expect(screen.queryByTitle('Component options')).toBeNull();
    fireEvent.click(button()!);
    await waitFor(() => expect(h.restore).toHaveBeenCalledTimes(1));
    expect(h.takeSnapshot).toHaveBeenCalledTimes(1);
    expect(h.restore).toHaveBeenCalledWith({ projectId: 'p1', component: FILE, snapshot: h.snapshot });
    expect(h.error).not.toHaveBeenCalled();
  });

  it('a failure says so, and keeps its cause for the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.restore.mockResolvedValue({ ok: false, reason: 'Source changed before acceptance' });
    render(<DesignBar />);
    fireEvent.click(button()!);
    await waitFor(() => expect(h.error).toHaveBeenCalledWith('Could not restore the component'));
    expect(log).toHaveBeenCalledWith(expect.anything(), 'Source changed before acceptance');
  });

  it.each([
    ['the view of the component alone', () => setLocalComponentViewFile(FILE)],
    ['a layer inside the instance', () => { h.selectedKey = CHILD_KEY; }],
    ['a layer inside the instance on a component page', () => { h.selectedKey = CHILD_KEY; setLocalComponentViewFile(LAB); }],
    ['a component that is not deleted', () => { h.deleted = []; }],
    ['one that is not deleted on a component page', () => { h.deleted = []; setLocalComponentViewFile(LAB); }],
  ])('not for %s', (_, given) => {
    given();
    render(<DesignBar />);
    expect(button()).toBeNull();
  });
});

describe('T11a Detach instance in the Design panel', () => {
  const INDEX = 'src/pages/index.astro';
  const page = (marks: string, body: string) => `---\n${marks}import Btn from '../components/Header.astro';\n---\n${body}\n`;
  const open = (file: string) => { h.usageFile = file; setLocalPageFile(file); setLocalComponentViewFile(file === INDEX ? null : file); };
  const items = async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    fireEvent.click(screen.getByTitle('Component options'));
    return screen.getAllByRole('menuitem').map(item => item.textContent!.replace(/(⌥⌘|Ctrl\+Alt\+)B$/, ''));
  };
  beforeEach(() => {
    vi.clearAllMocks();
    h.doc = buildDoc(); h.selectedKey = ROOT_KEY; h.deleted = [];
    h.page = page('// a note\n', '<Btn />'); // its tag stands on line 5
    h.component = '<h2 class={Astro.props.class}>Hi</h2>\n';
  });
  afterEach(() => { h.component = '<h2>Hi</h2>\n'; h.usageFile = h.page = null; h.nested = false; setLocalPageFile(null); setLocalComponentViewFile(null); });

  it('T11a.1, T11a.3 on a site page it is the last item, and runs the one gesture', async () => {
    open(INDEX);
    render(<DesignBar />);
    expect(await items()).toEqual(['Go to main component', 'Push changes to main component', 'Reset all changes', 'Detach instance']);
    fireEvent.click(screen.getByText('Detach instance'));
    expect(h.detach).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menuitem')).toBeNull();
  });

  it('one with data of its own has no Detach', async () => {
    h.component = '---\nconst items = [1];\n---\n<ul>{items.map(i => <li>{i}</li>)}</ul>\n';
    open(INDEX);
    render(<DesignBar />);
    expect(await items()).toEqual(['Go to main component', 'Push changes to main component', 'Reset all changes']);
  });

  it('T11a.4 an instance another component places, and a layer inside one, have no Detach', async () => {
    open(INDEX); h.usageFile = 'src/components/Card.astro';
    const view = render(<DesignBar />);
    expect(await items()).toEqual(['Go to main component', 'Push changes to main component', 'Reset all changes']);
    view.unmount();
    h.usageFile = INDEX; h.selectedKey = CHILD_KEY;
    render(<DesignBar />);
    expect(screen.queryByTitle('Component options')).toBeNull();
  });

  it('T11a.2 on a component page an instance has the go-to item and Detach', async () => {
    open(LAB);
    render(<DesignBar />);
    await screen.findByTitle('Component options');
    expect(await items()).toEqual(['Go to main component', 'Detach instance']);
    expect(screen.queryByTitle('Detach component')).toBeNull();
  });

  it('T11a.2 of a deleted component: Restore, next to the button of part 1', async () => {
    h.deleted = [{ name: 'Header', path: FILE }];
    open(LAB);
    render(<DesignBar />);
    await screen.findByTitle('Component options');
    expect(screen.getByTitle('Restore component')).toBeTruthy();
    expect(await items()).toEqual(['Restore component', 'Detach instance']);
  });

  it.each([
    ['Go to main component', []],
    ['Restore component', [{ name: 'Header', path: FILE }]],
  ])('T11a.2, T11a.4 on a component page an instance another component places has only: %s', async (item, deleted) => {
    h.nested = true; h.deleted = deleted;
    h.page = "---\n// @sq-page-name Lab\n// @sq-main Card\nimport Card from '../components/Card.astro';\n---\n<Card />\n";
    open(LAB); h.usageFile = CARD;
    render(<DesignBar />);
    await screen.findByTitle('Component options');
    expect(await items()).toEqual([item]);
  });

  it('T11a.2 a deleted main has the button of part 1, no menu', async () => {
    h.deleted = [{ name: 'Header', path: FILE }];
    h.page = page('// @sq-main Btn\n', '<Btn />');
    open(LAB);
    render(<DesignBar />);
    await screen.findByTitle('Detach component');
    expect(screen.getByTitle('Restore component')).toBeTruthy();
    expect(screen.queryByTitle('Component options')).toBeNull();
  });

  it('T11a.6 a main imported under another name is a main: its own button, no menu', async () => {
    h.page = page('// @sq-main Btn\n', '<Btn />');
    open(LAB);
    render(<DesignBar />);
    expect(await screen.findByTitle('Detach component')).toBeTruthy();
    expect(screen.queryByTitle('Component options')).toBeNull();
  });
});
