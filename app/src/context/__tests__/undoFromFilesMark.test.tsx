/** M7: undo and redo carry the files mark together with the value it describes. */
import 'fake-indexeddb/auto';
import * as Y from 'yjs';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { UndoProvider, useUndoContext } from '../UndoContext';
import { applyCommand } from '@/store/commands';
import { acceptEditorCommands } from '@/store/commandGesture';
import { forgetImageFromFiles, isFromFiles, noteFromFiles } from '@/store/sourceOverrideEntries';
import type { EditorCommand } from '@/store/types';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { resetClassWriteBaselines } from '@/services/classWriteBaseline';
import { acceptComponentProp, migrateEditorOverrides } from '@/services/durableEdits/propOverrideCommands';
import { inspectAcceptedProject } from '@/services/durableEdits/acceptance';
import { readProjectedSourceState, withProjectedSource } from '@/services/durableEdits/projectedSource';
import { setActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { markFilesTruth } from '@/utils/localMode';
import { noteScan } from '@/utils/propOverrides';
import { sourceVersion } from '@/vite-plugin/source-transform-identity';
import { setLocalExpectedRoute, setLocalPageFile, _resetLocalPageSyncForTests } from '@/utils/localPageSync';

const h = vi.hoisted(() => ({ doc: null as unknown as Y.Doc }));
vi.mock('@/store/EditorContext', () => ({ useEditorDoc: () => h.doc }));

const FILE = 'src/components/Hero.astro', KEY = `${FILE}:1:1~s1`;
const sourceLocation = { file: FILE, line: 1, column: 1 };
const KINDS = [
  ['sourceText', 'textContent', undefined, 'from files', 'editor only',
    (textContent: string): EditorCommand => ({ type: 'UPDATE_SOURCE_TEXT', sourceKey: KEY, textContent, sourceLocation })],
  ['sourceClasses', 'classes', undefined, 'card px-8', 'card px-2',
    (classes: string): EditorCommand => ({ type: 'UPDATE_SOURCE_CLASSES', sourceKey: KEY, classes, originalClasses: 'card', sourceLocation })],
  ['sourceImageAttributes', 'src', 'src', '/files.jpg', '/editor.jpg',
    (value: string): EditorCommand => ({ type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: KEY, attribute: 'src', value })],
] as const;

let runtime: ReturnType<typeof projectFsRuntime>;
beforeEach(async () => {
  await db.delete(); await db.open();
  const projectId = `browser_${crypto.randomUUID()}`;
  h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', projectId);
  runtime = projectFsRuntime(projectId, { [FILE]: '<h1 class="card">Website</h1>\n', 'src/pages/index.astro': '<Hero />\n' });
  // On a page, with no scan yet: an instance edit stays in the editor.
  setLocalPageFile('src/pages/index.astro'); setLocalExpectedRoute('/');
});
afterEach(() => { cleanup(); runtime.close(); h.doc.destroy(); resetClassWriteBaselines(); _resetLocalPageSyncForTests(); noteScan([]); setActiveSaveProjectId(null); localStorage.clear(); });

const setup = () => renderHook(() => useUndoContext(), { wrapper: ({ children }) => <UndoProvider>{children}</UndoProvider> }).result;

it.each(KINDS)('%s: seeded → editor edit → undo → redo', async (map, field, attribute, files, editor, command) => {
  const result = setup();
  const state = () => [h.doc.getMap<Y.Map<unknown>>(map).get(KEY)?.get(field), isFromFiles(h.doc, map, KEY, attribute)];
  act(() => h.doc.transact(() => { applyCommand(h.doc, command(files)); noteFromFiles(h.doc, map, KEY, attribute); }, 'hydrate'));
  expect(state()).toEqual([files, true]);
  await act(async () => {
    result.current.takeSnapshot(undefined, command(files).type);
    await acceptEditorCommands(h.doc, [command(editor)], result.current.claimSnapshot());
  });
  expect(state()).toEqual([editor, false]);
  await act(async () => { await result.current.undo(); });
  expect(state()).toEqual([files, true]);
  await act(async () => { await result.current.redo(); });
  expect(state()).toEqual([editor, false]);
});

it('a step where only the mark differs restores it in place, keeping the anchors', async () => {
  const result = setup();
  act(() => h.doc.transact(() => {
    for (const [map, , , files, , command] of KINDS.slice(0, 2)) { applyCommand(h.doc, command(files)); noteFromFiles(h.doc, map, KEY); }
    h.doc.getMap<Y.Map<unknown>>('sourceText').get(KEY)!.set('baseText', 'Website');
    h.doc.getMap<Y.Map<unknown>>('sourceClasses').get(KEY)!.set('fileClasses', 'card');
  }, 'hydrate'));
  const marks = () => [isFromFiles(h.doc, 'sourceText', KEY), isFromFiles(h.doc, 'sourceClasses', KEY)];
  await act(async () => {
    result.current.takeSnapshot();
    await acceptEditorCommands(h.doc, KINDS.slice(0, 2).map(([, , , files, , command]) => command(files)), result.current.claimSnapshot());
  });
  expect(marks()).toEqual([false, false]);
  // The gesture also re-registers the text's location; drop it so only the mark differs.
  act(() => h.doc.transact(() => h.doc.getMap<Y.Map<unknown>>('sourceText').get(KEY)!.delete('sourceLocation'), 'sync'));
  await act(async () => { await result.current.undo(); });
  expect(marks()).toEqual([true, true]);
  expect(h.doc.getMap<Y.Map<unknown>>('sourceText').get(KEY)!.get('baseText')).toBe('Website');
  expect(h.doc.getMap<Y.Map<unknown>>('sourceClasses').get(KEY)!.get('fileClasses')).toBe('card');
  await act(async () => { await result.current.redo(); });
  expect(marks()).toEqual([false, false]);
});

/** An undo of another step must not take away a mark that a scan found after that step. */
const NOTE = 'src/components/Note.astro', HOME = 'src/pages/index.astro', ABOUT = 'src/pages/about.astro';
const at = (file: string, line: number) => ({ file, line, column: 1 });
const scanned = (file: string, line: number, tagName: string, page: string) => ({ key: `${file}:${line}:1~s1`, parentKey: null, tagName, sourceLocation: at(file, line), usageLocation: at(page, 1) });
const SITE = {
  [FILE]: '<h1 class={Astro.props.h1Class ?? "card"}>{Astro.props.h1Text ?? "Website"}</h1>\n<p>Other</p>\n<img src={Astro.props.imgSrc ?? "/m.jpg"} alt="x" />\n',
  [NOTE]: '<p class="n">Note</p>\n<img src="/n.jpg" alt="n" />\n',
  [ABOUT]: '<Note />\n',
  [HOME]: '<Hero h1Text="from files" h1Class="card px-8" imgSrc="/files.jpg" />\n',
};
const X = { sourceText: KEY, sourceClasses: KEY, sourceImageAttributes: `${FILE}:3:1~s1` };
const edit = (map: keyof typeof X, file: string, line: number, value: string): EditorCommand => {
  const key = `${file}:${line}:1~s1`, sourceLocation = at(file, line);
  return map === 'sourceText' ? { type: 'UPDATE_SOURCE_TEXT', sourceKey: key, textContent: value, sourceLocation }
    : map === 'sourceClasses' ? { type: 'UPDATE_SOURCE_CLASSES', sourceKey: key, classes: value, originalClasses: 'n', sourceLocation }
      : { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: key, attribute: 'src', value };
};
const open = (page: string, route: string) => {
  setLocalPageFile(page); setLocalExpectedRoute(route);
  noteScan(page === HOME ? [scanned(FILE, 1, 'h1', HOME), scanned(FILE, 3, 'img', HOME)] : [scanned(NOTE, 1, 'p', ABOUT), scanned(NOTE, 2, 'img', ABOUT)]);
};
const readProjected = (file: string) => {
  const projectId = h.doc.getMap('meta').get('projectId') as string;
  return inspectAcceptedProject(projectId, revision => withProjectedSource(projectId, revision, () => readProjectedSourceState(projectId, file)));
};
const check = (map: keyof typeof X) => act(async () => { await migrateEditorOverrides(h.doc, new Set([X[map]])); });
/** The site above, X restored unmarked, and one step on /about. */
const site = async (map: keyof typeof X, files: string) => {
  runtime.close();
  const projectId = `browser_${crypto.randomUUID()}`;
  markFilesTruth(projectId); setActiveSaveProjectId(projectId);
  h.doc.getMap('meta').set('projectId', projectId);
  runtime = projectFsRuntime(projectId, SITE);
  open(ABOUT, '/about');
  const line = map === 'sourceImageAttributes' ? 2 : 1;
  act(() => h.doc.transact(() => { applyCommand(h.doc, edit(map, FILE, line === 2 ? 3 : 1, files)); }, 'hydrate'));
  const result = setup();
  await step(result, edit(map, NOTE, line, map === 'sourceImageAttributes' ? '/other.jpg' : 'n other'));
  return result;
};
const step = (result: ReturnType<typeof setup>, command: EditorCommand) => act(async () => {
  result.current.takeSnapshot(undefined, command.type);
  await acceptEditorCommands(h.doc, [command], result.current.claimSnapshot());
});

it.each(KINDS)('%s: undo and redo of an edit elsewhere keep a mark found since', async (map, _field, attribute, files) => {
  const marked = () => isFromFiles(h.doc, map, X[map], attribute);
  const result = await site(map, files);
  expect(marked()).toBe(false);
  open(HOME, '/');
  const seen: boolean[] = [];
  await check(map); seen.push(marked());
  await act(async () => { await result.current.undo(); }); seen.push(marked());
  await check(map); seen.push(marked());
  await act(async () => { await result.current.redo(); }); seen.push(marked());
  expect(seen).toEqual([true, true, true, true]);
});

it.each(KINDS)('%s: undo of the step that put the value in the files drops the mark found since', async (map, _field, attribute, files) => {
  const marked = () => isFromFiles(h.doc, map, X[map], attribute);
  const result = await site(map, files);
  open(HOME, '/');
  const prop = { sourceText: 'h1Text', sourceClasses: 'h1Class', sourceImageAttributes: 'imgSrc' }[map];
  const pick = (value: string) => act(async () => {
    result.current.takeSnapshot();
    await acceptComponentProp(h.doc, { component: FILE, usage: at(HOME, 1), prop, value, overrides: [] }, result.current.claimSnapshot());
  });
  await pick('something else');
  await pick(files);
  expect(marked()).toBe(false);
  await check(map);
  expect(marked()).toBe(true);
  await act(async () => { await result.current.undo(); });
  expect(h.doc.getMap<Y.Map<unknown>>(map).has(X[map])).toBe(true);
  expect(marked()).toBe(false);
  await check(map);
  expect(marked()).toBe(false);
});

it.each(KINDS)('%s: after undo of another edit on the same page the next scan marks it again', async (map, _field, attribute, files) => {
  const marked = () => isFromFiles(h.doc, map, X[map], attribute);
  const result = await site(map, files);
  open(HOME, '/');
  await act(async () => {
    result.current.takeSnapshot();
    await acceptComponentProp(h.doc, { component: FILE, usage: at(HOME, 1), prop: 'tone', value: 'dark', overrides: [] }, result.current.claimSnapshot());
  });
  await check(map);
  expect(marked()).toBe(true);
  await act(async () => { await result.current.undo(); });
  await check(map);
  expect(marked()).toBe(true);
});

it('a mark a refused image write took away stays away after undo of an earlier edit elsewhere', async () => {
  const map = 'sourceImageAttributes', marked = () => isFromFiles(h.doc, map, X[map], 'src');
  const result = await site(map, '/files.jpg');
  open(HOME, '/');
  await check(map);
  open(ABOUT, '/about');
  await step(result, edit(map, NOTE, 2, '/third.jpg'));
  expect(marked()).toBe(true);
  act(() => forgetImageFromFiles(h.doc.getMap<Y.Map<unknown>>(map).get(X[map]), 'src'));
  await act(async () => { await result.current.undo(); });
  expect(marked()).toBe(false);
});

it('undo of an edit written into its own file keeps a mark found since', async () => {
  const map = 'sourceText', marked = () => isFromFiles(h.doc, map, KEY);
  const result = await site(map, 'from files');
  setLocalPageFile(NOTE); setLocalExpectedRoute('/__sq_component_view/Note');
  noteScan([]);
  const before = await readProjected(NOTE);
  await step(result, { type: 'UPDATE_SOURCE_TEXT', sourceKey: `${NOTE}:1:1`, textContent: 'Master', sourceLocation: at(NOTE, 1) });
  expect(await readProjected(NOTE)).toContain('Master');
  open(HOME, '/');
  await check(map);
  expect(marked()).toBe(true);
  await act(async () => { await result.current.undo(); });
  expect(await readProjected(NOTE)).toBe(before);
  expect(marked()).toBe(true);
});

/** The migration's write belongs to no undo step: undo brings the old value back, not the old files. */
it.each(KINDS.slice(0, 2).flatMap(([map, field, , files, editor, command]) =>
  (['marked', 'not compared yet'] as const).map(state => ({ map, field, files, editor, command, state }))))(
  '$map: undo of an editor-only edit a scan moved into the files restores the value without its mark ($state)', async ({ map, field, files, editor, command, state }) => {
    const now = () => [h.doc.getMap<Y.Map<unknown>>(map).get(KEY)?.get(field), isFromFiles(h.doc, map, KEY)];
    const result = await site(map, files);
    act(() => noteFromFiles(h.doc, map, KEY));
    setLocalPageFile(HOME); setLocalExpectedRoute('/');
    noteScan([]); // not scanned yet: the edit stays in the editor
    await step(result, command(editor));
    expect(now()).toEqual([editor, false]);
    expect(await readProjected(HOME)).toBe(SITE[HOME]);
    // A scan of real bytes is out of date after the write: the value is compared at the next scan.
    const scan = async () => {
      const [element, usage] = await Promise.all([FILE, HOME].map(async file => sourceVersion((await readProjected(file))!)));
      const el = scanned(FILE, 1, 'h1', HOME);
      noteScan([state === 'marked' ? el : { ...el, sourceLocation: { ...el.sourceLocation, sourceVersion: element }, usageLocation: { ...el.usageLocation, sourceVersion: usage } }]);
      await check(map);
    };
    await scan();
    expect(await readProjected(HOME)).toContain(`"${editor}"`);
    expect(now()).toEqual([editor, state === 'marked']);
    await act(async () => { await result.current.undo(); });
    expect(await readProjected(HOME)).toContain(`"${editor}"`);
    expect(now()).toEqual([files, false]);
    // The next scan moves the restored value too; redo must not trust the files for the edit then.
    await scan(); await scan();
    expect(await readProjected(HOME)).toContain(`"${files}"`);
    expect(now()).toEqual([files, true]);
    await act(async () => { await result.current.redo(); });
    expect(await readProjected(HOME)).toContain(`"${files}"`);
    expect(now()).toEqual([editor, false]);
  });

it.each(KINDS)('%s: undo of an edit the files got after the step restores the value without its mark', async (map, field, attribute, files, editor, command) => {
  const result = setup();
  act(() => h.doc.transact(() => { applyCommand(h.doc, command(files)); noteFromFiles(h.doc, map, KEY, attribute); }, 'hydrate'));
  await step(result, command(editor));
  act(() => noteFromFiles(h.doc, map, KEY, attribute)); // a later image write, or a scan's check of the sources
  await act(async () => { await result.current.undo(); });
  expect(h.doc.getMap<Y.Map<unknown>>(map).get(KEY)?.get(field)).toBe(files);
  expect(isFromFiles(h.doc, map, KEY, attribute)).toBe(false);
});

/** A refused step is removed, and the steps before it still hold marks for files that have changed since. */
it.each(KINDS.slice(0, 2))('%s: undo past a step the files refused does not bring its mark back', async (map, field, _attribute, files, editor, command) => {
  const now = () => [h.doc.getMap<Y.Map<unknown>>(map).get(KEY)?.get(field), isFromFiles(h.doc, map, KEY)];
  const undo = () => act(async () => { await result.current.undo(); });
  const result = await site(map, files);
  act(() => noteFromFiles(h.doc, map, KEY));
  setLocalPageFile(NOTE); setLocalExpectedRoute('/__sq_component_view/Note'); noteScan([]);
  await step(result, { type: 'UPDATE_SOURCE_TEXT', sourceKey: `${NOTE}:1:1`, textContent: 'Master', sourceLocation: at(NOTE, 1) }); // written into its file
  open(HOME, '/');
  await step(result, command(editor)); // written into the page
  expect(await readProjected(HOME)).toContain(`"${editor}"`);
  expect(now()).toEqual([editor, true]);
  const { acceptFileChanges, finishAcceptedFiles } = await import('@/services/durableEdits/fileAcceptance');
  const beforeSource = (await readProjected(HOME))!;
  await finishAcceptedFiles(await acceptFileChanges(`wc://${h.doc.getMap('meta').get('projectId')}`,
    async () => [{ file: HOME, beforeSource, afterSource: `${beforeSource}<p>agent</p>\n` }]));
  for (let i = 0; i < 3; i++) {
    await undo();
    const [value, marked] = now();
    if (marked) expect(await readProjected(HOME)).toContain(`"${value}"`);
  }
  expect(await readProjected(HOME)).toContain(`"${editor}"`);
  expect(now()).toEqual([files, false]);
});

it('undo past a step a migration made stale does not bring another value\'s mark back', async () => {
  const [, , , files, editor, command] = KINDS[1];
  const now = () => [h.doc.getMap<Y.Map<unknown>>('sourceClasses').get(KEY)?.get('classes'), isFromFiles(h.doc, 'sourceClasses', KEY)];
  const result = await site('sourceClasses', files);
  act(() => noteFromFiles(h.doc, 'sourceClasses', KEY));
  setLocalPageFile(ABOUT); setLocalExpectedRoute('/about'); noteScan([]);
  await step(result, edit('sourceText', NOTE, 1, 'editor only')); // on another page, not scanned: stays in the editor
  setLocalPageFile(HOME); setLocalExpectedRoute('/'); noteScan([]);
  await step(result, KINDS[0][5]('moved later'));
  open(HOME, '/');
  await step(result, command(editor));
  await check('sourceText'); // moves the text into the same page file
  expect(await readProjected(HOME)).toContain('"moved later"');
  for (let i = 0; i < 3; i++) await act(async () => { await result.current.undo(); });
  expect(await readProjected(HOME)).toContain(`"${editor}"`);
  expect(now()).toEqual([files, false]);
});

/** Review: the live mark is already gone when the next step is undone, so comparing marks alone sees no change. */
it.each(KINDS.slice(0, 2))('%s: no step before a refused one brings a mark back, however many are undone', async (map, field, _attribute, files, editor, command) => {
  const now = () => [h.doc.getMap<Y.Map<unknown>>(map).get(KEY)?.get(field), isFromFiles(h.doc, map, KEY)];
  const result = await site(map, files);
  act(() => noteFromFiles(h.doc, map, KEY));
  const other = map === 'sourceText' ? KINDS[1] : KINDS[0];
  setLocalPageFile(HOME); setLocalExpectedRoute('/'); noteScan([]);
  await step(result, command(`${editor} first`)); // editor only
  setLocalPageFile(ABOUT); setLocalExpectedRoute('/about');
  await step(result, edit(other[0], NOTE, 1, 'elsewhere'));
  open(HOME, '/');
  await step(result, command(editor)); // written into the page
  const { acceptFileChanges, finishAcceptedFiles } = await import('@/services/durableEdits/fileAcceptance');
  const beforeSource = (await readProjected(HOME))!;
  await finishAcceptedFiles(await acceptFileChanges(`wc://${h.doc.getMap('meta').get('projectId')}`,
    async () => [{ file: HOME, beforeSource, afterSource: `${beforeSource}<p>agent</p>\n` }]));
  for (let i = 0; i < 3; i++) await act(async () => { await result.current.undo(); });
  expect(await readProjected(HOME)).toContain(`"${editor}"`);
  expect(now()).toEqual([files, false]);
});
