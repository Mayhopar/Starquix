/** Assets → Delete on the user's own components and component pages: one call, one ⌘Z (2026-12-26 design, part 1). */
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import * as Y from 'yjs';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
import { db } from '@/db';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { setActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { flushDurableSourceWrites } from '@/services/durableEdits/sourceMaterialization';
import { markFilesTruth } from '@/utils/localMode';

type Row = Record<string, unknown> & { path: string };
const h = vi.hoisted(() => ({
  path: '', doc: null as unknown as Y.Doc, empty: [] as never[], refresh() {},
  project: [] as unknown[], builtIn: [] as unknown[], assignments: new Map<string, unknown>(),
  remove: vi.fn(async (_path: string) => null as string | null), create: vi.fn(), clear: vi.fn(),
  hide: vi.fn(async (_paths: string[], _hidden: boolean) => {}), deleteComponents: vi.fn(), deleteCards: vi.fn(async (_args: unknown) => [] as string[]),
}));
vi.mock('@/hooks/useLocalProjectPath', () => ({ useLocalProjectPath: () => h.path }));
vi.mock('@/store/EditorContext', () => ({ useEditorDoc: () => h.doc }));
vi.mock('@/store/hooks', () => ({ useYjsValue: () => h.empty, useDispatch: () => () => {}, useEditorDoc: () => h.doc }));
vi.mock('@/hooks/useComponentLibrary', () => ({ useComponentLibrary: () => ({ builtIn: h.builtIn, userProject: h.project, isLoading: false, error: null, refresh: h.refresh }) }));
vi.mock('@/hooks/useLayoutLibrary', () => ({ useLayoutLibrary: () => ({ layouts: h.empty, isLoading: false, error: null, refresh: h.refresh }), layoutToScannedComponent: (value: unknown) => value }));
vi.mock('@/hooks/useComponentFileOps', () => ({ useComponentFileOps: () => ({ remove: h.remove, create: h.create }) }));
vi.mock('@/hooks/useContentCollections', () => ({ useContentCollections: () => ({ collections: h.empty }) }));
vi.mock('@/context/ThemesLibraryContext', async orig => ({ ...await orig<object>(), useSetBuiltInsHidden: () => h.hide }));
vi.mock('@/utils/cardTitleLock', async orig => ({ ...await orig<object>(), allCardAssignments: () => h.assignments }));
vi.mock('@/components/Editor/localCardMove', () => ({ deleteCards: h.deleteCards }));
vi.mock('@/services/durableEdits/deleteComponents', async orig => {
  const actual = await orig<typeof import('@/services/durableEdits/deleteComponents')>();
  h.deleteComponents.mockImplementation(actual.deleteComponents);
  return { ...actual, deleteComponents: h.deleteComponents };
});
vi.mock('@/context/VariablesContext', () => ({ useVariables: () => ({ activeCollectionId: null, setActiveCollectionId() {} }) }));
vi.mock('@/context/SelectionContext', () => ({
  useScannedElements: () => ({ scannedByKey: new Map() }),
  useSelectionContext: () => ({ selectedKey: null, select() {} }),
  useScannedElementsRef: () => ({ scannedElementsRef: { current: [] } }),
  useSelectedElement: () => ({}),
}));
vi.mock('@/components/LayersPanel/ElementsTree', () => ({ ElementsTree: () => null }));
vi.mock('@/components/ui/SortableTree', () => ({
  SortableTreeProvider: ({ children }: { children: React.ReactNode }) => children,
  useTreeNodeDnd: () => ({ setNodeRef() {}, attributes: {}, listeners: {}, isDragging: false, dropZone: null }),
  useTreePointerY: () => null, getDropZone: () => null, TreeDropIndicator: () => null, ROW_HEIGHT: 28,
}));
vi.mock('@/components/Editor/useLayersDrag', () => ({ useLayersDrag: () => ({ onDragStart() {}, onDragMove() {}, onDragEnd() {}, onDragCancel() {} }) }));
import { AssetsPanel } from '../AssetsPanel';
import { UndoProvider, useUndoContext } from '@/context/UndoContext';

const CARD = 'src/components/Card.astro', TAG = 'src/components/Tag.astro', LAB = 'src/component-pages/Lab.astro', INDEX = 'src/pages/index.astro';
const MEDIA = 'src/components/sq/Media.astro';
const FOLDERS = '.starquix/folders.json';
const row = (name: string, path: string, extra: Partial<Row> = {}): Row => ({
  name, path, source: 'user-project', html: '', category: 'Uncategorized', props: [], slots: [], dependencies: [], pageTemplate: null, ...extra,
});
const files: Record<string, string> = {
  [CARD]: '<p class="p-1">Card</p>\n',
  [TAG]: '<b>Tag</b>\n',
  [LAB]: "---\nimport Card from '../components/Card.astro';\n// @sq-page-name Lab\n// @sq-main Card\n---\n<div>\n  <Card />\n</div>\n",
  [INDEX]: "---\nimport Card from '../components/Card.astro';\n---\n<Card />\n",
  [FOLDERS]: `{"version":1,"roots":["f_1"],"folders":{"f_1":{"name":"Mine","children":["comp:${TAG}"]}}}\n`,
};
let projectId: string;
let runtime: ReturnType<typeof projectFsRuntime>;
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto); await db.delete(); await db.open();
  projectId = `browser_assets_delete_${crypto.randomUUID()}`; markFilesTruth(projectId); h.path = `wc://${projectId}`;
  setActiveSaveProjectId(projectId); h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', projectId);
  runtime = projectFsRuntime(projectId, files);
  h.project = [row('Card', CARD), row('Tag', TAG), row('Lab', LAB, { componentPage: true, components: [] })];
  h.builtIn = []; h.assignments = new Map();
  for (const mock of [h.remove, h.create, h.clear, h.hide, h.deleteComponents, h.deleteCards]) mock.mockClear();
  vi.spyOn(toast, 'error'); vi.spyOn(console, 'error').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(async () => {
  cleanup(); await flushDurableSourceWrites(projectId).catch(() => {});
  runtime.close(); h.doc.destroy(); setActiveSaveProjectId(null); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
function UndoButton() {
  const undo = useUndoContext();
  return <button disabled={!undo.canUndo} onClick={() => { void undo.undo(); }}>Undo</button>;
}
const undoButton = () => screen.getByRole('button', { name: 'Undo' });
const rowOf = (name: string) => screen.getByDisplayValue(name).closest('[class*="group/row"]')!;
async function mount(activeComponentPath: string | null = null) {
  render(<UndoProvider><UndoButton /><AssetsPanel activeComponentPath={activeComponentPath} onSelectComponent={() => {}} onClearComponent={h.clear} /></UndoProvider>);
  await waitFor(() => expect(screen.getByTitle('Add folder')).toBeEnabled());
}
/** Click the first row, ⌘-click the others, then Delete from the menu of the first one. */
async function deleteRows(...names: string[]) {
  names.forEach((name, i) => fireEvent.click(rowOf(name), { metaKey: i > 0 }));
  fireEvent.contextMenu(rowOf(names[0]));
  await act(async () => { fireEvent.click(screen.getByText(/^Delete/)); });
}
const request = () => h.deleteComponents.mock.calls[0][0] as { components: string[]; pages?: string[]; folders?: unknown; snapshot?: unknown };

it('T3.5 components and a component page go in one call, never through the file endpoint', async () => {
  h.project = [row('Card', CARD), row('Badge', 'src/components/Badge.astro'), row('Lab', LAB, { componentPage: true, components: [] })];
  await mount();
  await deleteRows('Card', 'Badge', 'Lab');
  await waitFor(() => expect(h.deleteComponents).toHaveBeenCalledTimes(1));
  expect(request()).toMatchObject({ projectId, projectPath: h.path, components: [CARD, 'src/components/Badge.astro'], pages: [LAB] });
  expect(request().snapshot).toBeDefined();
  expect(h.remove).not.toHaveBeenCalled();
  await waitFor(() => expect(undoButton()).toBeEnabled());
  expect(toast.error).not.toHaveBeenCalled();
});

it('T3.6 a component listed under its component page can be selected and deleted', async () => {
  h.project = [row('Card', CARD), row('Lab', LAB, { componentPage: true, components: [CARD] })];
  await mount();
  fireEvent.click(rowOf('Card'), { metaKey: true });
  expect(rowOf('Card')).toHaveClass('bg-bg-selected');
  await deleteRows('Card');
  await waitFor(() => expect(undoButton()).toBeEnabled());
  expect(request()).toMatchObject({ components: [CARD], pages: [] });
  await flushDurableSourceWrites(projectId);
  expect(runtime.read(CARD)).toContain('// @sq-deleted');
});

it('T3.7 a component, a folder and the hidden built-in behind a copy are one undo step', async () => {
  h.builtIn = [row('Hero', 'library/Hero.astro', { source: 'built-in', theme: 'starquix', section: 'Hero' })];
  h.project = [row('Card', CARD, { theme: 'starquix', section: 'Hero' }), row('Tag', TAG)];
  await mount();
  await deleteRows('Card', 'Mine');
  await waitFor(() => expect(undoButton()).toBeEnabled());
  await waitFor(() => expect(h.hide).toHaveBeenCalledWith(['library/Hero.astro'], true));
  await act(async () => { await flushDurableSourceWrites(projectId); });
  expect(await db.durableEdits.count()).toBe(1);
  expect(JSON.parse(runtime.read(FOLDERS)).folders).toEqual({});
  expect(runtime.read(CARD)).toContain('// @sq-deleted');

  await act(async () => { fireEvent.click(undoButton()); });
  await waitFor(() => expect(h.hide).toHaveBeenLastCalledWith(['library/Hero.astro'], false));
  await act(async () => { await flushDurableSourceWrites(projectId); });
  for (const [file, source] of Object.entries(files)) expect(runtime.read(file), file).toBe(source);
  expect(undoButton()).toBeDisabled();
});

it('T3.8 a page design, a built-in row and a card never reach deleteComponents', async () => {
  const design = 'src/pages/posts/[slug].astro', card = 'src/components/PostCard.astro';
  h.builtIn = [row('Hero', 'library/Hero.astro', { source: 'built-in', theme: 'starquix', section: 'Hero' })];
  h.project = [row('Post', design), row('PostCard', card)];
  h.assignments = new Map([[card, { card: true, collections: ['posts'] }]]);
  await mount();
  await deleteRows('Post', 'Hero', 'PostCard');
  await waitFor(() => expect(h.hide).toHaveBeenCalledWith(['library/Hero.astro'], true));
  expect(h.deleteCards).toHaveBeenCalledWith(expect.objectContaining({ cardFiles: [card] }));
  expect(h.deleteComponents).not.toHaveBeenCalled();
  expect(h.remove.mock.calls.map(([path]) => path)).toEqual([design, 'library/Hero.astro']);
});

it('T3.9 a failure shows the generic toast without the cause and leaves the rows selected', async () => {
  h.deleteComponents.mockResolvedValueOnce({ ok: false, reason: 'Could not read the project imports' });
  h.builtIn = [row('Hero', 'library/Hero.astro', { source: 'built-in', theme: 'starquix', section: 'Hero' })];
  await mount(CARD);
  fireEvent.click(rowOf('Mine')); // open the folder
  await deleteRows('Tag', 'Lab', 'Mine', 'Hero');
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
  expect(toast.error).toHaveBeenCalledWith("Not saved. Couldn't delete the element");
  expect(console.error).toHaveBeenCalledWith(expect.any(String), 'Could not read the project imports');
  for (const name of ['Tag', 'Lab', 'Mine', 'Hero']) expect(rowOf(name)).toHaveClass('bg-bg-selected');
  expect(undoButton()).toBeDisabled();
  expect(h.hide).not.toHaveBeenCalled();
  expect(h.remove).not.toHaveBeenCalled();
  expect(await db.durableEdits.count()).toBe(0);
});

it.each([
  ['the deleted page', LAB, ['Lab'], 1],
  ['a component that went with its page', TAG, ['Lab'], 1],
  ['a deleted component that stays in use', CARD, ['Card'], 1],
  ['another component', TAG, ['Card'], 0],
] as const)('open on the canvas: %s', async (_label, open, names, cleared) => {
  // Lab holds the only Tag, so Tag's file goes with the page.
  runtime.close();
  runtime = projectFsRuntime(projectId, { ...files,
    [LAB]: "---\nimport Tag from '../components/Tag.astro';\n// @sq-main Tag\n---\n<div>\n  <Tag />\n</div>\n" });
  h.project = [row('Card', CARD), row('Tag', TAG), row('Lab', LAB, { componentPage: true, components: [TAG] })];
  await mount(open);
  await deleteRows(...names);
  await waitFor(() => expect(undoButton()).toBeEnabled());
  await act(async () => { await flushDurableSourceWrites(projectId); });
  expect(h.clear).toHaveBeenCalledTimes(cleared);
});

// What was really deleted decides, not the rows listed under the page: those leave out what a site page uses.
it.each([
  ['a component a site page uses, its main on the page', CARD, [], '  <Card />', '// @sq-main Card\n', 1],
  ['a component that only has a copy on the page', TAG, [TAG], '  <Tag />', '', 0],
] as const)('open on the canvas while its component page goes: %s', async (_label, open, listed, layer, mark, cleared) => {
  runtime.close();
  const lab = `---\nimport Card from '../components/Card.astro';\nimport Tag from '../components/Tag.astro';\n${mark}---\n<div>\n${layer}\n</div>\n`;
  runtime = projectFsRuntime(projectId, { ...files, [LAB]: lab });
  h.project = [row('Card', CARD), row('Tag', TAG), row('Lab', LAB, { componentPage: true, components: [...listed] })];
  await mount(open);
  await deleteRows('Lab');
  await waitFor(() => expect(undoButton()).toBeEnabled());
  await act(async () => { await flushDurableSourceWrites(projectId); });
  expect(() => runtime.read(LAB)).toThrow('ENOENT');
  expect(h.clear).toHaveBeenCalledTimes(cleared);
});

it('a deleted card that is open on the canvas is left too', async () => {
  const card = 'src/components/PostCard.astro';
  h.project = [row('PostCard', card)];
  h.assignments = new Map([[card, { card: true, collections: ['posts'] }]]);
  h.deleteCards.mockResolvedValueOnce([card]);
  await mount(card);
  await deleteRows('PostCard');
  await waitFor(() => expect(h.clear).toHaveBeenCalledTimes(1));
  expect(h.deleteCards).toHaveBeenCalledWith(expect.objectContaining({ projectId, projectPath: h.path }));
});

it.each([[['Card', 'Media'], [CARD]], [['Lab', 'Media'], []]])('a system component selected with others stays: %j', async (names, components) => {
  runtime.close();
  runtime = projectFsRuntime(projectId, { ...files, [MEDIA]: '<img />\n' });
  h.project = [row('Card', CARD), row('Media', MEDIA), row('Lab', LAB, { componentPage: true, components: [] })];
  await mount(MEDIA);
  await deleteRows(...names);
  await waitFor(() => expect(undoButton()).toBeEnabled());
  await act(async () => { await flushDurableSourceWrites(projectId); });
  expect(request()).toMatchObject({ components });
  expect(runtime.read(MEDIA)).toBe('<img />\n');
  expect(h.remove).not.toHaveBeenCalled();
  expect(h.clear).not.toHaveBeenCalled();
});
