/** Deleting components on real files: one accepted batch, one ⌘Z (2026-12-26 design, part 1). */
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { createElement, type ReactNode } from 'react';
import * as Y from 'yjs';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
import { db } from '@/db';
import { deleteCards } from '@/components/Editor/localCardMove';
import { DeletedComponentsCleanup } from '@/components/Editor/DeletedComponentsCleanup';
import { _resetCardTitleLocksForTests, allCardAssignments, setProjectSources } from '@/utils/cardTitleLock';
import { TWO_SLOTS, WORK_CARD } from '@/utils/__tests__/fixtures/lists';
import { UndoProvider, useUndoContext } from '@/context/UndoContext';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { setActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { markFilesTruth } from '@/utils/localMode';
import { getLocalTransport, setLocalTransport } from '@/utils/sqLocalBase';
import type { MutationSnapshot } from '@/store/documentMutation';
import type { FolderManifest } from '@/store/folderManifest';
import { hasPendingUserAcceptance } from '../acceptance';
import { acceptFileChanges } from '../fileAcceptance';
import { cleanUpDeletedComponents, deleteComponents, restoreComponent } from '../deleteComponents';
import { withDeletedMark } from '../deletedMark';
import { flushDurableSourceWrites } from '../sourceMaterialization';

const h = vi.hoisted(() => ({ doc: null as unknown as Y.Doc, path: '', deleted: [] as Array<{ path: string }> }));
vi.mock('@/store/EditorContext', () => ({ useEditorDoc: () => h.doc }));
vi.mock('@/hooks/useLocalProjectPath', () => ({ useLocalProjectPath: () => h.path }));
vi.mock('@/hooks/useComponentLibrary', () => ({ useComponentLibrary: () => ({ projectState: { status: 'ready', data: [] }, deleted: h.deleted }) }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

const CARD = 'src/components/ui/Card.astro', LAB = 'src/component-pages/Lab.astro', INDEX = 'src/pages/index.astro', FOLDERS = '.starquix/folders.json';
const MAIN = '<Card class="absolute left-[80px] top-[60px]" />';
const files: Record<string, string> = {
  [CARD]: '---\nconst { class: className } = Astro.props;\n---\n<p class:list={["p-1", className]}>Card</p>\n',
  [LAB]: `---\nimport Card from '../components/ui/Card.astro';\n// @sq-page-name Lab\n// @sq-main Card\n---\n<div class="relative w-full min-h-screen">\n  ${MAIN}\n  <Card class="absolute left-[80px] top-[260px]" />\n</div>\n`,
  [INDEX]: "---\r\nimport Card from '../components/ui/Card.astro';\r\n---\r\n<main><Card /></main>\r\n",
  [FOLDERS]: '{"version":1,"roots":[],"folders":{}}\n',
};
const marked = (card = files[CARD]) => withDeletedMark(card, { page: LAB, markup: MAIN });

let projectId: string, projectPath: string;
let runtime: ReturnType<typeof projectFsRuntime>;
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto); await db.delete(); await db.open();
  projectId = `browser_delete_components_${crypto.randomUUID()}`; projectPath = `wc://${projectId}`; markFilesTruth(projectId);
  h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', projectId);
  setActiveSaveProjectId(projectId);
  runtime = projectFsRuntime(projectId, files);
});
afterEach(() => {
  cleanup(); runtime.close(); h.doc.destroy(); setActiveSaveProjectId(null); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const settle = () => flushDurableSourceWrites(projectId);
const gone = (file: string) => expect(() => runtime.read(file)).toThrow('ENOENT');
const expectOriginal = () => { for (const [file, source] of Object.entries(files)) expect(runtime.read(file), file).toBe(source); };

/** The gesture as Assets runs it: a claimed snapshot, then the files on disk. */
const gesture = (request: { components: string[]; pages?: string[]; folders?: FolderManifest }) =>
  run(snapshot => deleteComponents({ projectId, projectPath, ...request, snapshot }));
async function run(action: (snapshot: MutationSnapshot | undefined) => Promise<{ ok: boolean }>) {
  const { result } = renderHook(() => useUndoContext(), { wrapper: ({ children }: { children: ReactNode }) => createElement(UndoProvider, null, children) });
  await act(async () => {
    result.current.takeSnapshot();
    expect(await action(result.current.claimSnapshot())).toMatchObject({ ok: true });
  });
  await settle();
  const press = async (dir: 'undo' | 'redo') => { await act(async () => { await result.current[dir](); }); await settle(); };
  return { result, press };
}

it('T3.1 a used component is marked and its main leaves the board; ⌘Z restores every byte in its own folder', async () => {
  const { result, press } = await gesture({ components: [CARD] });
  expect(runtime.read(INDEX)).toBe(files[INDEX]);
  expect(runtime.read(CARD)).toBe(marked());
  const lab = files[LAB].replace(`  ${MAIN}\n`, '').replace('// @sq-main Card\n', '');
  expect(runtime.read(LAB)).toBe(lab);
  expect(await db.durableEdits.count()).toBe(1);

  await press('undo');
  expectOriginal();
  expect(result.current.canUndo).toBe(false);
  await press('redo');
  expect(runtime.read(CARD)).toBe(marked());
  expect(runtime.read(LAB)).toBe(lab);
});

it('T3.2 deleting a component page deletes the component whose main is on it; ⌘Z brings the page back', async () => {
  const { result, press } = await gesture({ components: [], pages: [LAB] });
  gone(LAB);
  expect(runtime.read(INDEX)).toBe(files[INDEX]);
  expect(runtime.read(CARD)).toBe(marked());
  await press('undo');
  expectOriginal();
  expect(result.current.canUndo).toBe(false);
});

it('T3.3 an accepted colour change that is not on disk yet is still in the marked file', async () => {
  const red = files[CARD].replace('p-1', 'p-1 text-red-500');
  await acceptFileChanges(projectPath, [{ file: CARD, beforeSource: files[CARD], afterSource: red }]);
  expect(runtime.read(CARD)).toBe(files[CARD]);
  expect(await deleteComponents({ projectId, projectPath, components: [CARD] })).toMatchObject({ ok: true });
  await settle();
  expect(runtime.read(CARD)).toBe(marked(red));
});

it('says what was really deleted: marked, removed, and the pages', async () => {
  const icon = 'src/components/Icon.astro', copy = 'src/components/Copy.astro';
  await acceptFileChanges(projectPath, [
    { file: icon, beforeSource: null, afterSource: '<i>Icon</i>\n' }, { file: copy, beforeSource: null, afterSource: '<b>Copy</b>\n' },
    { file: LAB, beforeSource: files[LAB], afterSource: files[LAB].replace('// @sq-page-name', "import Icon from '../components/Icon.astro';\nimport Copy from '../components/Copy.astro';\n// @sq-main Icon\n// @sq-page-name").replace('</div>', '  <Icon />\n  <Copy />\n</div>') }]);
  await settle();
  const result = await deleteComponents({ projectId, projectPath, components: [], pages: [LAB] });
  expect(result.ok && [...result.deleted].sort()).toEqual([LAB, icon, CARD].sort());
});

it('T3.4 a failing import check changes nothing', async () => {
  const transport = getLocalTransport()!;
  setLocalTransport({ ...transport, fetch: async (url, init) => url.startsWith('/__sq/local/component-usages')
    ? new Response('{}', { status: 500 }) : transport.fetch(url, init) });
  const result = await deleteComponents({ projectId, projectPath, components: [CARD], pages: [LAB] });
  expect(result).toEqual({ ok: false, reason: 'Could not read the project imports' });
  await settle();
  expectOriginal();
  expect(await db.durableEdits.count()).toBe(0);
});

it('T3.7 the folders go in the same batch and come back with the same ⌘Z', async () => {
  const folders: FolderManifest = { version: 1, roots: [`comp:${CARD}`], folders: {} };
  const { result, press } = await gesture({ components: [CARD], folders });
  expect(JSON.parse(runtime.read(FOLDERS))).toEqual(folders);
  expect(runtime.read(CARD)).toBe(marked());
  expect(await db.durableEdits.count()).toBe(1);
  await press('undo');
  expectOriginal();
  expect(result.current.canUndo).toBe(false);
});

it('deleting the same component again changes nothing more', async () => {
  const { result } = await gesture({ components: [CARD] });
  const after = runtime.read(LAB);
  const snapshot = { stage: vi.fn(), commit: vi.fn() };
  expect(await deleteComponents({ projectId, projectPath, components: [CARD], snapshot })).toEqual({ ok: true, deleted: [] });
  await settle();
  expect(runtime.read(CARD)).toBe(marked());
  expect(runtime.read(LAB)).toBe(after);
  expect(snapshot.commit).not.toHaveBeenCalled();
  expect(result.current.canUndo).toBe(true);
});

it('T5.8 restore gives the files back in one step, and ⌘Z the deleted state', async () => {
  expect(await deleteComponents({ projectId, projectPath, components: [CARD] })).toMatchObject({ ok: true });
  await settle();
  const deleted = Object.keys(files).map(file => [file, runtime.read(file)]);
  const { result, press } = await run(snapshot => restoreComponent({ projectId, component: CARD, snapshot }));
  expectOriginal();
  expect(await db.durableEdits.count()).toBe(2);
  await press('undo');
  expect(Object.keys(files).map(file => [file, runtime.read(file)])).toEqual(deleted);
  expect(result.current.canUndo).toBe(false);
  await press('redo');
  expectOriginal();
});

it('T5.8 restoring a component without a mark changes nothing; one without a file fails', async () => {
  const snapshot = { stage: vi.fn(), commit: vi.fn() };
  expect(await restoreComponent({ projectId, component: CARD, snapshot })).toEqual({ ok: true });
  expect(await restoreComponent({ projectId, component: 'src/components/Gone.astro', snapshot })).toMatchObject({ ok: false });
  await settle();
  expectOriginal();
  expect(snapshot.commit).not.toHaveBeenCalled();
});

const TAG = 'src/components/Tag.astro', tagSource = '<i>Tag</i>\n';
/** Card is marked and in use, Tag is marked and in no use. */
async function twoMarked() {
  await acceptFileChanges(projectPath, [{ file: CARD, beforeSource: files[CARD], afterSource: marked() }, { file: TAG, beforeSource: null, afterSource: withDeletedMark(tagSource, null) }]);
  await settle();
  return db.durableEdits.count();
}

it('T6.2 clean-up removes the marked file nothing uses, in the background, and leaves the used one', async () => {
  const before = await twoMarked();
  const done = cleanUpDeletedComponents({ projectId, projectPath, marked: [CARD, TAG] });
  expect(hasPendingUserAcceptance(projectId)).toBe(false);
  await done; await settle();
  gone(TAG);
  expect(runtime.read(CARD)).toBe(marked());
  expect(runtime.read(INDEX)).toBe(files[INDEX]);
  expect(await db.durableEdits.count()).toBe(before + 1);
});

it('T6.2 a component restored while the clean-up waited its turn is kept', async () => {
  await twoMarked();
  const restored = restoreComponent({ projectId, component: TAG });
  await cleanUpDeletedComponents({ projectId, projectPath, marked: [TAG] });
  expect(await restored).toEqual({ ok: true });
  await settle();
  expect(runtime.read(TAG)).toBe(tagSource);
});

it('T6.2 a failing import check removes nothing and logs', async () => {
  const before = await twoMarked();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const transport = getLocalTransport()!;
  setLocalTransport({ ...transport, fetch: async (url, init) => url.startsWith('/__sq/local/component-usages')
    ? new Response('{}', { status: 500 }) : transport.fetch(url, init) });
  await cleanUpDeletedComponents({ projectId, projectPath, marked: [CARD, TAG] });
  await settle();
  expect(runtime.read(TAG)).toBe(withDeletedMark(tagSource, null));
  expect(runtime.read(CARD)).toBe(marked());
  expect(await db.durableEdits.count()).toBe(before);
  expect(log).toHaveBeenCalledWith(expect.stringContaining('clean-up'), 'Could not read the project imports');
});

it('T6.3 the clean-up on opening leaves nothing to undo, before or after what the user did', async () => {
  await twoMarked();
  h.path = projectPath; h.deleted = [{ path: CARD }, { path: TAG }];
  const wrapper = ({ children }: { children: ReactNode }) => createElement(UndoProvider, null, createElement(DeletedComponentsCleanup), children);
  const { result } = renderHook(() => useUndoContext(), { wrapper });
  await vi.waitFor(async () => { await settle(); gone(TAG); });
  expect(result.current.canUndo).toBe(false);

  await act(async () => {
    result.current.takeSnapshot();
    expect(await restoreComponent({ projectId, component: CARD, snapshot: result.current.claimSnapshot() })).toEqual({ ok: true });
  });
  expect(result.current.canUndo).toBe(true);
  await act(async () => { await result.current.undo(); });
  await settle();
  expect(runtime.read(CARD)).toBe(marked());
  gone(TAG);
  expect(result.current.canUndo).toBe(false);
});

describe('deleting a blog card (deleteCards)', () => {
  const WORK = 'src/components/WorkCard.astro', PAGE = 'src/pages/index.astro', BOARD = 'src/component-pages/Cards.astro', ABOUT = 'src/pages/about.astro';
  const list = TWO_SLOTS, card = WORK_CARD;
  const board = (fm: string, ...layers: string[]) => `---\n${fm}---\n<div class="relative">\n${layers.map(l => `  ${l}\n`).join('')}</div>\n`;
  const own = "import WorkCard from '../components/WorkCard.astro';\n", main = '<WorkCard class="absolute" />', copy = '<WorkCard class="copy" />';
  afterEach(() => _resetCardTitleLocksForTests());

  async function remove(others: Record<string, string>) {
    const given = { [WORK]: card, [PAGE]: list, ...others };
    runtime.close(); runtime = projectFsRuntime(projectId, given);
    // The editor's snapshot holds the components and the site pages, never a component page.
    setProjectSources({ files: Object.fromEntries(Object.entries(given).filter(([f]) => f !== BOARD)), collections: ['works', 'blog'] });
    const { result } = renderHook(() => useUndoContext(), { wrapper: ({ children }: { children: ReactNode }) => createElement(UndoProvider, null, children) });
    let deleted: string[] = [];
    await act(async () => {
      deleted = await deleteCards({ projectId, projectPath, cardFiles: [WORK], assignments: allCardAssignments(), fieldsOf: () => [],
        takeSnapshot: result.current.takeSnapshot, claimSnapshot: result.current.claimSnapshot });
    });
    await settle();
    const undo = async () => {
      await act(async () => { await result.current.undo(); }); await settle();
      for (const [file, source] of Object.entries(given)) expect(runtime.read(file), file).toBe(source);
      expect(result.current.canUndo).toBe(false);
    };
    return { deleted, undo };
  }

  it('its lists change cards and the file goes, one undo step', async () => {
    const { deleted, undo } = await remove({});
    expect(deleted).toEqual([WORK]);
    gone(WORK);
    expect(runtime.read(PAGE)).not.toContain('WorkCard');
    expect(await db.durableEdits.count()).toBe(1);
    await undo();
  });

  it('a component page that shows a copy keeps the file, marked', async () => {
    const page = board(own, copy);
    const { deleted, undo } = await remove({ [BOARD]: page });
    expect(deleted).toEqual([WORK]);
    expect(runtime.read(BOARD)).toBe(page);
    expect(runtime.read(WORK)).toBe(withDeletedMark(card, null));
    expect(runtime.read(PAGE)).not.toContain('WorkCard');
    await undo();
  });

  it('its main leaves the component page; with nothing else using it the file goes', async () => {
    const { undo } = await remove({ [BOARD]: board(`${own}// @sq-main WorkCard\n`, main, '<p>Text</p>') });
    expect(runtime.read(BOARD)).toBe(board('', '<p>Text</p>'));
    gone(WORK);
    await undo();
  });

  it('a page that shows the card outside a list keeps it too', async () => {
    const page = `---\n${own}---\n<main><WorkCard /></main>\n`;
    const { undo } = await remove({ [ABOUT]: page });
    expect(runtime.read(ABOUT)).toBe(page);
    expect(runtime.read(WORK)).toBe(withDeletedMark(card, null));
    await undo();
  });

  it('a failing import check changes nothing and names no cause', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    runtime.close(); runtime = projectFsRuntime(projectId, { [WORK]: card, [PAGE]: list });
    setProjectSources({ files: { [WORK]: card, [PAGE]: list }, collections: ['works', 'blog'] });
    const transport = getLocalTransport()!;
    setLocalTransport({ ...transport, fetch: async (url, init) => url.startsWith('/__sq/local/component-usages')
      ? new Response('{}', { status: 500 }) : transport.fetch(url, init) });
    expect(await deleteCards({ projectId, projectPath, cardFiles: [WORK], assignments: allCardAssignments(), fieldsOf: () => [],
      takeSnapshot: () => {}, claimSnapshot: () => undefined })).toEqual([]);
    expect(toast.error).toHaveBeenCalledWith('Could not delete WorkCard — nothing was changed');
    expect(log).toHaveBeenCalled();
    expect([runtime.read(WORK), runtime.read(PAGE)]).toEqual([card, list]);
  });
});
