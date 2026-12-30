/** Several layers on a component page: Delete deletes the components whose mains go, Cut never does (2026-12-26 design, part 1). */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import * as Y from 'yjs';
import toast from 'react-hot-toast';
import { db } from '@/db';
import { withDeletedMark } from '@/services/durableEdits/deletedMark';
import { acceptStructuralReplay } from '@/services/durableEdits/structuralReplayAcceptance';
import type { StructuralUndoRecord } from '@/store/structuralUndo';
import { setLocalExpectedRoute, setLocalPageFile, setLocalScannedRoute } from '@/utils/localPageSync';
import { getLocalTransport, setLocalTransport } from '@/utils/sqLocalBase';
import type { ScannedElement } from '@/context/SelectionContext';
import { deleteLocalElementGroup, useKeyboardShortcuts } from '../useKeyboardShortcuts';
import { flushAccepted, freshLocalProjectId, startLocalDeleteRuntime, stopLocalDeleteRuntime } from './localDeleteRuntime';

const h = vi.hoisted(() => ({ doc: null as unknown as Y.Doc, pushUndo: vi.fn(), clearSelection: vi.fn(), selected: [] as string[], scan: new Map<string, unknown>() }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
vi.mock('@/context', () => ({
  useClassStore: () => ({ saveAll: vi.fn(), hasUnsavedChanges: false }),
  useTool: () => ({ activeTool: 'select', setActiveTool: vi.fn(), isPreview: false, setPreview: vi.fn() }),
}));
vi.mock('@/store/hooks', () => ({ useDispatch: () => vi.fn(), useYjsValue: () => null, useEditorDoc: () => h.doc }));
vi.mock('@/context/UndoContext', () => ({
  useUndoContext: () => ({ undo: vi.fn(), redo: vi.fn(), takeSnapshot: vi.fn(), pushStructuralUndo: h.pushUndo }),
}));
vi.mock('@/context/SelectionContext', () => ({
  useSelectionContext: () => ({
    selectedKey: h.selected[0] ?? null, selectedElementId: null, selectedSourceLocation: null, clearSelection: h.clearSelection,
    contextKey: null, enterContext: vi.fn(), exitContext: vi.fn(), select: vi.fn(),
    additionalSelections: h.selected.slice(1).map(key => ({ key, elementId: null })), clearAdditionalSelections: vi.fn(),
  }),
  useScannedElementsRef: () => ({
    scannedElementsRef: { current: [...h.scan.values()] }, scannedByKeyRef: { current: h.scan }, treeNodesRef: { current: [] },
  }),
}));
// What ⌘X puts on the clipboard is not the question here.
vi.mock('@/clipboard/capture', () => ({ captureSelection: async () => ({ roots: [{ label: 'Layer' }] }) }));
vi.mock('@/clipboard/systemClipboard', () => ({ writeClipboardHtml: async () => true, readClipboardHtml: async () => null }));

const LAB = 'src/component-pages/Lab.astro', INDEX = 'src/pages/index.astro';
const CARD = 'src/components/Card.astro', TAG = 'src/components/Tag.astro';
const FM = "---\nimport Card from '../components/Card.astro';\nimport Tag from '../components/Tag.astro';\n// @sq-main Card\n// @sq-main Tag\n---\n";
const COPY = '<Card class="copy" />', MAIN = '<Card class="absolute" />', FRAME = '<div class="absolute">\n    <Tag />\n  </div>';
const board = (fm: string, ...layers: string[]) => `${fm}<div class="relative">\n${layers.map(l => `  ${l}\n`).join('')}</div>\n`;
const files: Record<string, string> = {
  [CARD]: '---\nconst { a } = Astro.props;\n---\n<p>{a}</p>\n',
  [TAG]: '<i>Tag</i>\n',
  [INDEX]: "---\nimport Card from '../components/Card.astro';\n---\n<Card />\n",
  [LAB]: board(FM, MAIN, FRAME, '<p>Text</p>'),
};
const marked = (markup: string) => withDeletedMark(files[CARD], { page: LAB, markup });

let projectId: string, current: Record<string, string>;
let runtime: Awaited<ReturnType<typeof startLocalDeleteRuntime>>;
async function start(given = files) {
  current = given;
  projectId = freshLocalProjectId('group_mains');
  runtime = await startLocalDeleteRuntime(projectId, given);
  setLocalPageFile(LAB); setLocalExpectedRoute('/lab'); setLocalScannedRoute('/lab');
  h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', projectId);
}
const keyOf = (text: string) => {
  const before = current[LAB].split(text)[0].split('\n');
  return `${LAB}:${before.length}:${before.at(-1)!.length + 1}`;
};
const remove = (layers: string[], opts: { keepComponents?: boolean } = {}) =>
  deleteLocalElementGroup(layers.map(text => ({ key: keyOf(text), elementId: null })), {
    clearSelection: h.clearSelection, pushUndo: h.pushUndo, scannedByKey: new Map(), takeSnapshot: vi.fn(),
    docDeps: { doc: h.doc, dispatch: vi.fn(), scannedElements: [] }, ...opts,
  });
const disk = async () => {
  await flushAccepted(projectId);
  return Object.fromEntries(Object.keys(current).map(file => { try { return [file, runtime.read(file)]; } catch { return [file, null]; } }));
};
async function expectOneStep(changes: Record<string, string | null>) {
  const after = { ...current, ...changes };
  expect(await disk()).toEqual(after);
  expect(await db.durableEdits.count()).toBe(1);
  expect(h.pushUndo).toHaveBeenCalledTimes(1);
  const { origin, structuralOp } = h.pushUndo.mock.calls[0][0] as StructuralUndoRecord;
  await acceptStructuralReplay(h.doc, [], structuralOp.sourceFiles, 'before', undefined, false, origin);
  expect(await disk()).toEqual(current);
  await acceptStructuralReplay(h.doc, [], structuralOp.sourceFiles, 'after', undefined, false, origin);
  expect(await disk()).toEqual(after);
}

beforeEach(() => { vi.clearAllMocks(); h.selected = []; h.scan = new Map(); });
afterEach(async () => { await stopLocalDeleteRuntime(runtime, projectId); });

describe('deleteLocalElementGroup on a component page', () => {
  it('T4.7 two layers, each with a main: one batch and one record', async () => {
    await start();
    await remove([MAIN, FRAME]);
    await expectOneStep({ [CARD]: marked(MAIN), [TAG]: null, [LAB]: board('---\n---\n', '<p>Text</p>') });
    expect(h.clearSelection).toHaveBeenCalledTimes(1);
  });

  it('a main and an image without a closing slash', async () => {
    const image = '<img src="/a.png" class="absolute">';
    await start({ ...files, [LAB]: board(FM, MAIN, image, '<Tag />') });
    await remove([MAIN, image]);
    await expectOneStep({ [CARD]: marked(MAIN), [LAB]: board(FM.replace(/.*Card.*\n/g, ''), '<Tag />') });
  });

  it('a main and its copy: the main is the one stored', async () => {
    await start({ ...files, [LAB]: board(FM, MAIN, COPY, '<Tag />') });
    await remove([COPY, MAIN]);
    await expectOneStep({ [CARD]: marked(MAIN), [LAB]: board(FM.replace(/.*Card.*\n/g, ''), '<Tag />') });
  });

  it('a set and the copy above it: the frame is stored, whatever goes first', async () => {
    const set = '<div data-sq-set="Card">\n    <Card v="1" />\n    <Card v="2" />\n  </div>';
    await start({ ...files, [LAB]: board(FM, COPY, set, '<Tag />') });
    await remove([COPY, set]);
    await expectOneStep({ [CARD]: marked(set), [LAB]: board(FM.replace(/.*Card.*\n/g, ''), '<Tag />') });
  });

  it('every variant of a set but not its frame: no component changes', async () => {
    const [one, two] = ['<Card v="1" />', '<Card v="2" />'];
    await start({ ...files, [LAB]: board(FM, COPY, `<div data-sq-set="Card">\n    ${one}\n    ${two}\n  </div>`, '<Tag />') });
    await remove([COPY, one, two]);
    await expectOneStep({ [LAB]: board(FM, '<div data-sq-set="Card">\n  </div>', '<Tag />') });
  });

  it('T4.5 keepComponents changes only the page', async () => {
    await start();
    await remove([MAIN, FRAME], { keepComponents: true });
    await expectOneStep({ [LAB]: board(FM, '<p>Text</p>') });
  });
});

describe('the keys', () => {
  const press = (key: string, init: KeyboardEventInit = {}) => {
    renderHook(() => useKeyboardShortcuts());
    document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  };
  const select = (...layers: string[]) => {
    h.selected = layers.map(keyOf);
    h.scan = new Map(h.selected.map(key => [key, { key, parentKey: null, tagName: 'div', classes: '', rect: { top: 0, left: 0, width: 1, height: 1 }, hasSourceTracking: true } as unknown as ScannedElement]));
  };
  const cut = { ctrlKey: true, metaKey: true };

  it.each([[[MAIN, FRAME], ['<p>Text</p>']], [[FRAME], [MAIN, '<p>Text</p>']]])('T4.5 ⌘X on %j deletes no component', async (layers, left) => {
    await start(); select(...layers);
    press('x', cut);
    await vi.waitFor(() => expect(h.pushUndo).toHaveBeenCalledTimes(1));
    await expectOneStep({ [LAB]: board(FM, ...left) });
  });

  it('T4.7 Backspace on both deletes both components', async () => {
    await start(); select(MAIN, FRAME);
    press('Backspace');
    await vi.waitFor(() => expect(h.pushUndo).toHaveBeenCalledTimes(1));
    await expectOneStep({ [CARD]: marked(MAIN), [TAG]: null, [LAB]: board('---\n---\n', '<p>Text</p>') });
  });

  it('T4.2 Delete on one frame deletes the component whose main it holds', async () => {
    await start(); select(FRAME);
    press('Delete');
    await vi.waitFor(() => expect(h.pushUndo).toHaveBeenCalledTimes(1));
    await expectOneStep({ [TAG]: null, [LAB]: board(FM.replace(/.*Tag.*\n/g, ''), MAIN, '<p>Text</p>') });
  });

  const SHARED = '<b>One</b>', failImports = () => {
    const transport = getLocalTransport()!;
    setLocalTransport({ ...transport, fetch: async (url, init) => url.startsWith('/__sq/local/component-usages')
      ? new Response('{}', { status: 500 }) : transport.fetch(url, init) });
  };
  it.each([['Backspace', {}, FRAME, failImports], ['Backspace', {}, SHARED, () => {}], ['x', cut, SHARED, () => {}]] as const)(
    '%s %j on a main and %s fails: one plain message, nothing changed', async (key, init, other, breaks) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      // One branch of a choice cannot be taken out alone.
      await start({ ...files, [LAB]: board(FM, MAIN, FRAME, `{on ? ${SHARED} : <i>Two</i>}`) });
      select(MAIN, other);
      breaks();
      press(key, init);
      await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
      expect(toast.error).toHaveBeenCalledWith("Not saved. Couldn't delete the element");
      expect(log).toHaveBeenCalled();
      expect(await disk()).toEqual(current);
      expect(h.pushUndo).not.toHaveBeenCalled();
      expect(h.clearSelection).not.toHaveBeenCalled();
      log.mockRestore();
    });
});
