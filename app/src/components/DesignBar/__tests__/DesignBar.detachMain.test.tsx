/** The main's Detach component button and ⌥⌘B: one gesture, on real files (2026-12-26 design, part 2). */
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';
import toast from 'react-hot-toast';

const LAB = 'src/component-pages/Lab.astro', FILE = 'src/components/Button.astro';
const h = vi.hoisted(() => ({ doc: null as unknown as Y.Doc, key: '', scan: new Map<string, unknown>() }));

vi.mock('@/store/EditorContext', async (orig) => ({ ...await orig<object>(), useEditorDoc: () => h.doc }));
vi.mock('@/store/hooks', () => ({
  useEditorDoc: () => h.doc,
  useYjsValue: (sel: (doc: unknown) => unknown) => sel(h.doc),
  useDispatch: () => vi.fn(),
}));
vi.mock('@/context', () => ({
  useTool: () => ({ activeTool: 'select', setActiveTool: vi.fn(), isPreview: false, setPreview: vi.fn(), toggleSidebars: vi.fn() }),
}));
vi.mock('@/context/SelectionContext', () => ({
  useSelectedElement: () => ({
    key: h.key, sourceLocation: { file: FILE, line: 4, column: 1 }, tagName: 'button', classes: 'p-2', computedStyles: null, parentDisplay: null,
    linkHref: null, linkTarget: null, linkAriaLabel: null, imageSrc: null, imageAlt: null, imagePreviewDataUrl: null,
    postSlug: null, hasSelection: true, isEditingText: false,
  }),
  useSelectionContext: () => ({ selectedKey: h.key, additionalSelections: [], selectedSourceLocation: { file: FILE, line: 4, column: 1 }, select: vi.fn(), clearSelection: vi.fn() }),
  useTextSelection: () => ({ hasTextSelection: false, isInsideLink: false, isLinkInteracting: false, setLinkInteracting: vi.fn() }),
  useScannedElements: () => ({ scannedByKey: h.scan }),
  useScannedElementsRef: () => ({ scannedByKeyRef: { current: h.scan }, scannedElementsRef: { current: [...h.scan.values()] }, treeNodesRef: { current: [] } }),
}));
vi.mock('@/hooks/useComponentLibrary', () => ({
  useComponentLibrary: () => ({ builtIn: [], userProject: [], deleted: [], refresh: vi.fn() }),
  projectComponentNames: () => ['Button'],
}));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
vi.mock('@/hooks/useLocalProjectPath', () => ({
  useLocalProjectPath: () => '/tmp/site',
}));

vi.mock('@/context/ClassStoreContext', () => ({
  useClassStore: () => ({ setClasses: vi.fn(), getClassesFromYjs: () => 'p-2' }),
  useElementClasses: () => 'p-2',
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
vi.mock('@/context/PostEditorContext', () => ({
  usePostEditor: () => ({ openPost: vi.fn(), previewPost: vi.fn() }),
}));
vi.mock('@/hooks/useSourceHtml', () => ({
  useSourceHtml: () => ({ sourceHtml: '', refetchSourceHtml: vi.fn(), setSourceHtml: vi.fn() }),
}));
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
import { UndoProvider, useUndoContext } from '@/context/UndoContext';
import { flushAccepted, freshLocalProjectId, startLocalDeleteRuntime, stopLocalDeleteRuntime } from '@/hooks/__tests__/localDeleteRuntime';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { setLocalComponentViewFile } from '@/services/localComponentView';
import { clearLocalPendingSelection } from '@/utils/localPendingSelection';
import { setLocalPageFile } from '@/utils/localPageSync';
import { db } from '@/db';

const BUTTON = '---\nconst { label = \'Buy\', class: className } = Astro.props;\n---\n<button class:list={["p-2", className]}>{label}</button>\n';
const PAGE = "---\nimport Button from '../components/Button.astro';\n// @sq-page-name Lab\n// @sq-main Button\n---\n<div class=\"relative\">\n  <Button class=\"absolute left-[8px] top-[8px]\" />\n</div>\n";

let undo: ReturnType<typeof useUndoContext>;
let runtime: Awaited<ReturnType<typeof startLocalDeleteRuntime>>, projectId: string;
function Shortcuts() { useKeyboardShortcuts(); undo = useUndoContext(); return null; }
const button = () => screen.queryByTitle('Detach component');
const missing = (file: string) => expect(() => runtime.read(file)).toThrow('ENOENT');

async function open(component = BUTTON, page = PAGE, line = 7) {
  projectId = freshLocalProjectId('detach-main');
  h.doc = new Y.Doc();
  h.doc.getMap('meta').set('projectId', projectId);
  runtime = await startLocalDeleteRuntime(projectId, { [LAB]: page, [FILE]: component });
  h.key = `${FILE}:4:1~p1111111111111111`;
  const rect = { left: 0, top: 0, width: 1, height: 1 }, frame = `${LAB}:6:1`;
  h.scan = new Map<string, unknown>([
    [frame, { key: frame, parentKey: null, tagName: 'div', classes: '', rect, sourceLocation: { file: LAB, line: 6, column: 1 }, ...(page.includes('data-sq-set') && { setName: 'Button' }) }],
    [h.key, { key: h.key, parentKey: frame, tagName: 'button', classes: 'p-2', rect, sourceLocation: { file: FILE, line: 4, column: 1 }, usageLocation: { file: LAB, line, column: 3 } }],
  ]);
  setLocalPageFile(LAB); setLocalComponentViewFile(LAB);
  render(<UndoProvider><DesignBar /><Shortcuts /></UndoProvider>);
}

describe('T11b.3 the main', () => {
  beforeEach(() => { vi.clearAllMocks(); clearLocalPendingSelection(); Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true }); });
  afterEach(async () => { cleanup(); await stopLocalDeleteRuntime(runtime, projectId); setLocalPageFile(null); setLocalComponentViewFile(null); clearLocalPendingSelection(); });

  it.each([
    ['its button', () => fireEvent.click(button()!)],
    ['⌥⌘B', () => fireEvent.keyDown(document.body, { key: '∫', code: 'KeyB', metaKey: true, altKey: true })],
  ])('%s makes it plain: the same files, one undo step, one toast', async (_, trigger) => {
    await open();
    await waitFor(() => expect(button()).toBeTruthy());
    act(() => { trigger(); });
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await flushAccepted(projectId);
    expect(vi.mocked(toast.success).mock.calls).toEqual([['Component detached']]);
    expect(runtime.read(LAB)).toBe('---\n// @sq-page-name Lab\n---\n<div class="relative">\n  <button class="p-2 absolute left-[8px] top-[8px]">Buy</button>\n</div>\n');
    missing(FILE);
    expect(await db.durableEdits.count()).toBe(1);
    await act(async () => { await undo.undo(); });
    await flushAccepted(projectId);
    expect([runtime.read(LAB), runtime.read(FILE)]).toEqual([PAGE, BUTTON]);
    expect(undo.canUndo).toBe(false);
  });

  const SET = "---\ninterface Props {\n  size?: 'S' | 'L';\n}\nconst { size = 'S', class: className } = Astro.props;\n---\n{size === 'S' && <p class={className}>s</p>}\n{size === 'L' && <p class={className}>l</p>}\n";
  it.each([
    ['one with its own code', '---\nconst items = [1];\n---\n<ul>{items.map(i => <li>{i}</li>)}</ul>\n', PAGE],
    ['a set', SET, PAGE.replace('// @sq-main Button\n', '// a note\n').replace('class="relative"', 'data-sq-set="Button"')],
  ])('%s has no button, and ⌥⌘B changes nothing', async (_, component, page) => {
    await open(component, page);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(button()).toBeNull();
    fireEvent.keyDown(document.body, { key: '∫', code: 'KeyB', metaKey: true, altKey: true });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    expect([runtime.read(LAB), runtime.read(FILE)]).toEqual([page, component]);
    expect(await db.durableEdits.count()).toBe(0);
    for (const said of [toast.success, toast.error]) expect(said).not.toHaveBeenCalled();
  });
});
