/**
 * The files mark (FROM_FILES_FIELD): an override entry records the value the
 * files are known to carry — from a scan seed or an accepted write — keeps it
 * through storage, and loses it on the next editor-only edit.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { db } from '@/db';
import { applyCommand } from '../commands';
import { acceptEditorCommands } from '../commandGesture';
import { FROM_FILES_FIELD, isFromFiles, isImageBookkeepingField, noteFromFiles, forEachSourceImageAttrsEntry } from '../sourceOverrideEntries';
import { hasLocalMasterOverrides, localMasterOutdated, localOverridesForPlacement, resetLocalOverrides } from '../localMasterOverrides';
import type { EditorCommand } from '../types';
import { handleElementsScanned } from '@/components/Canvas/viewportMessages/scanning';
import { makeFakeCtx, makeFakeIframe } from '@/components/Canvas/viewportMessages/__tests__/fakeContext';
import { serializeSourceClasses, serializeSourceImageAttrs, restoreSourceClasses, restoreSourceImageAttrs, KEY_SCHEME } from '@/hooks/useSourceOverridesPersistence';
import { serializeSourceText, restoreSourceText } from '@/hooks/useSourceTextPersistence';
import { resetClassWriteBaselines } from '@/services/classWriteBaseline';
import { applySourceClassTarget } from '@/services/durableEdits/sourceClassIdentity';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { setLocalExpectedRoute, setLocalPageFile, _resetLocalPageSyncForTests } from '@/utils/localPageSync';
import { markFilesTruth } from '@/utils/localMode';
import { noteScan } from '@/utils/propOverrides';

const FILE = 'src/components/PersonPhoto.astro', PLACEMENT = 's4db83f82b016cfb0';
const TEXT = `${FILE}:13:7~${PLACEMENT}`, CARD = `${FILE}:12:3~${PLACEMENT}`, IMG = `${FILE}:14:7~${PLACEMENT}`;
const el = (key: string, tagName: string, line: number, column: number, extra: object) => ({ key, parentKey: null, tagName, classes: '',
  sourceLocation: { file: FILE, line, column }, rect: { top: 0, left: 0, width: 10, height: 10 }, ...extra });
const ELEMENTS = [
  el(TEXT, 'a', 13, 7, { textContent: 'mayhopar.com', masterText: 'Website' }),
  el(CARD, 'div', 12, 3, { classes: 'card px-4 opacity-90', masterClasses: 'card px-4' }),
  el(IMG, 'img', 14, 7, { imageSrc: '/b.jpg', masterSrc: '/a.jpg' }),
];
const scan = (doc: Y.Doc) => handleElementsScanned(makeFakeCtx({ refs: { iframe: makeFakeIframe().iframe }, env: { doc } }), { elements: ELEMENTS });
const seeded = () => { const doc = new Y.Doc(); scan(doc); return doc; };
const marks = (doc: Y.Doc) => [isFromFiles(doc, 'sourceText', TEXT), isFromFiles(doc, 'sourceClasses', CARD), isFromFiles(doc, 'sourceImageAttributes', IMG, 'src')];
const entry = (doc: Y.Doc, map: string, key: string) => doc.getMap<Y.Map<unknown>>(map).get(key)!;

afterEach(() => { resetClassWriteBaselines(); _resetLocalPageSyncForTests(); noteScan([]); localStorage.clear(); });

const set = (doc: Y.Doc, text: string, classes: string, src: string) => doc.transact(() => {
  applyCommand(doc, { type: 'UPDATE_SOURCE_TEXT', sourceKey: TEXT, textContent: text });
  applyCommand(doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: CARD, classes });
  applyCommand(doc, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: IMG, attribute: 'src', value: src });
});

describe('scan and editor edits', () => {
  it('M1: a scan seeds text, class and image entries as carried by the files', () => {
    expect(marks(seeded())).toEqual([true, true, true]);
  });

  it('M2: an editor-only edit clears the mark, also when it returns to the files’ value', () => {
    const doc = seeded();
    set(doc, 'other', 'card px-8', '/c.jpg');
    expect(marks(doc)).toEqual([false, false, false]);
    set(doc, 'mayhopar.com', 'card px-4 opacity-90', '/b.jpg');
    expect(marks(doc)).toEqual([false, false, false]);
  });

  it('a grid drag clears the class mark the same way', () => {
    const doc = seeded();
    applyCommand(doc, { type: 'SET_GRID_SPAN', key: CARD, gridColumn: 'col-span-2', gridRow: '' });
    expect(entry(doc, 'sourceClasses', CARD).has(FROM_FILES_FIELD)).toBe(false);
  });

  it('M3: editing alt keeps the src mark and leaves alt unmarked', () => {
    const doc = seeded();
    applyCommand(doc, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: IMG, attribute: 'alt', value: 'A photo' });
    expect(isFromFiles(doc, 'sourceImageAttributes', IMG, 'src')).toBe(true);
    expect(isFromFiles(doc, 'sourceImageAttributes', IMG, 'alt')).toBe(false);
    noteFromFiles(doc, 'sourceImageAttributes', IMG, 'alt');
    applyCommand(doc, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: IMG, attribute: 'src', value: '/c.jpg' });
    expect(isFromFiles(doc, 'sourceImageAttributes', IMG, 'src')).toBe(false);
    expect(isFromFiles(doc, 'sourceImageAttributes', IMG, 'alt')).toBe(true);
  });

  it('an existing unmarked entry is not marked because the page shows its value (D4)', () => {
    const doc = new Y.Doc();
    set(doc, 'mayhopar.com', 'card px-4 opacity-90', '/b.jpg');
    scan(doc);
    expect(marks(doc)).toEqual([false, false, false]);
  });

  it('another element taking the coordinate drops the mark; the same element keeps it', () => {
    const doc = seeded(), sourceLocation = { file: FILE, line: 12, column: 3 };
    applySourceClassTarget(doc, CARD, { sourceLocation, reset: false });
    expect(marks(doc)[1]).toBe(true);
    applySourceClassTarget(doc, CARD, { sourceLocation, reset: true });
    expect(entry(doc, 'sourceClasses', CARD).has(FROM_FILES_FIELD)).toBe(false);
  });

  it('a mark without an entry, or an unreadable one, is no mark', () => {
    const doc = seeded();
    noteFromFiles(doc, 'sourceText', 'src/x.astro:1:1');
    expect(doc.getMap('sourceText').has('src/x.astro:1:1')).toBe(false);
    for (const bad of ['{', '[]', 'null', '7', '{"src":3}']) {
      entry(doc, 'sourceImageAttributes', IMG).set(FROM_FILES_FIELD, bad);
      expect(isFromFiles(doc, 'sourceImageAttributes', IMG, 'src')).toBe(false);
    }
  });

  it('M8: marked entries still count for *, Push and Reset, and the mark is never an <img> attribute', () => {
    const doc = seeded();
    expect(localOverridesForPlacement(doc, FILE, PLACEMENT).map(o => o.value)).toEqual(['card px-4 opacity-90', 'mayhopar.com', { src: '/b.jpg' }]);
    expect(isImageBookkeepingField(FROM_FILES_FIELD)).toBe(true);
  });
});

describe('localStorage', () => {
  const store = (kind: string, entries: object) => localStorage.setItem(`sq:source-${kind}:p`, JSON.stringify({ keyScheme: KEY_SCHEME, entries }));
  const save = (doc: Y.Doc) => { store('text', serializeSourceText(doc)); store('classes', serializeSourceClasses(doc)); store('images', serializeSourceImageAttrs(doc)); };
  const restore = () => { const doc = new Y.Doc(); restoreSourceText(doc, 'p'); restoreSourceClasses(doc, 'p'); restoreSourceImageAttrs(doc, 'p'); return doc; };
  const imageAttributes = (doc: Y.Doc) => { const out: unknown[] = []; forEachSourceImageAttrsEntry(doc, e => out.push(e.attributes)); return out; };

  it('M4: the mark survives two round trips; the image keeps only real attributes', () => {
    let doc = seeded();
    for (let i = 0; i < 2; i++) {
      save(doc);
      resetClassWriteBaselines();
      doc = restore();
      expect(marks(doc)).toEqual([true, true, true]);
      expect(imageAttributes(doc)).toEqual([{ src: '/b.jpg' }]);
    }
    // v0.0.2 restores every STRING of an image entry as an <img> attribute.
    expect(serializeSourceImageAttrs(doc)[IMG]).toEqual({ src: '/b.jpg', [FROM_FILES_FIELD]: { src: '/b.jpg' } });
  });

  it('marked entries after reopen: * shows, a moved master is outdated, Push gets every value, Reset drops them', async () => {
    save(seeded());
    resetClassWriteBaselines();
    const doc = restore();
    expect(marks(doc)).toEqual([true, true, true]);
    expect(hasLocalMasterOverrides(doc, FILE, PLACEMENT)).toBe(true);
    expect(localMasterOutdated(doc, FILE, PLACEMENT)).toBe(false);
    entry(doc, 'sourceText', TEXT).set('fileText', 'New master');
    expect(localMasterOutdated(doc, FILE, PLACEMENT)).toBe(true);
    const entries = localOverridesForPlacement(doc, FILE, PLACEMENT);
    expect(entries.map(o => o.value)).toEqual(['card px-4 opacity-90', 'mayhopar.com', { src: '/b.jpg' }]);
    await resetLocalOverrides(doc, entries);
    expect(hasLocalMasterOverrides(doc, FILE, PLACEMENT)).toBe(false);
  });

  it('a mark an edit outdated is not saved', () => {
    const doc = seeded();
    set(doc, 'other', 'card px-8', '/c.jpg');
    save(doc);
    expect(JSON.stringify(localStorage)).not.toMatch(/fromFiles/i);
    expect(marks(restore())).toEqual([false, false, false]);
  });

  it.each([
    ['missing', undefined, undefined],
    ['numeric', 7, 7],
    ['null', null, null],
    ['of another value', 'x', { src: '/x.jpg' }],
    ['malformed', {}, { src: 3 }],
    ['an array', [], []],
    ['a string on the image', 'x', '{"src":"/b.jpg"}'],
  ])('M5: a stored mark that is %s restores the entry unmarked', (_name, mark, imageMark) => {
    store('text', { [TEXT]: { textContent: 'mayhopar.com', baseText: 'Website', fromFiles: mark } });
    store('classes', { [CARD]: { classes: 'card px-4 opacity-90', baseClasses: 'card px-4', fromFiles: mark } });
    store('images', { [IMG]: { src: '/b.jpg', [FROM_FILES_FIELD]: imageMark } });
    const doc = restore();
    expect(marks(doc)).toEqual([false, false, false]);
    expect(entry(doc, 'sourceText', TEXT).get('textContent')).toBe('mayhopar.com');
    expect(entry(doc, 'sourceClasses', CARD).get('classes')).toBe('card px-4 opacity-90');
    expect(imageAttributes(doc)).toEqual([{ src: '/b.jpg' }]);
    expect(entry(doc, 'sourceImageAttributes', IMG).has(FROM_FILES_FIELD)).toBe(false);
  });
});

describe('M6: accepted writes (image writes: hooks/useSourceImageSync.test.ts)', () => {
  const PAGE = 'src/pages/index.astro', COMPONENT = 'src/components/Hero.astro', KEY = `${COMPONENT}:1:1~s1`, BROKEN = `${COMPONENT}:2:1~s1`;
  const at = (file: string, line: number) => ({ file, line, column: 1 });
  const scanned = (key: string, line: number, tagName: string) => ({ key, parentKey: null, tagName, sourceLocation: at(COMPONENT, line), usageLocation: at(PAGE, 1) });
  let doc: Y.Doc, runtime: ReturnType<typeof projectFsRuntime>;
  beforeEach(async () => {
    await db.delete(); await db.open();
    const projectId = `browser_${crypto.randomUUID()}`;
    markFilesTruth(projectId);
    doc = new Y.Doc(); doc.getMap('meta').set('projectId', projectId);
    runtime = projectFsRuntime(projectId, { [COMPONENT]: '<h1 class="text-xl">Website</h1>\n<p>{Astro.props.a + 1}</p>\n', [PAGE]: '<Hero />\n' });
    setLocalPageFile(PAGE); setLocalExpectedRoute('/');
    noteScan([scanned(KEY, 1, 'h1'), scanned(BROKEN, 2, 'p')]);
  });
  afterEach(() => { runtime.close(); doc.destroy(); });
  const text = (sourceKey: string, line: number): EditorCommand => ({ type: 'UPDATE_SOURCE_TEXT', sourceKey, textContent: 'mayhopar.com', sourceLocation: at(COMPONENT, line) });

  it('an instance class and text edit written as page props are marked', async () => {
    await acceptEditorCommands(doc, [{ type: 'UPDATE_SOURCE_CLASSES', sourceKey: KEY, classes: 'text-xl italic', originalClasses: 'text-xl', sourceLocation: at(COMPONENT, 1) }]);
    expect(isFromFiles(doc, 'sourceClasses', KEY)).toBe(true);
    await acceptEditorCommands(doc, [text(KEY, 1)]);
    expect(isFromFiles(doc, 'sourceText', KEY)).toBe(true);
  });

  it('an edit no page prop carries (not scanned yet) is not marked', async () => {
    noteScan([]);
    await acceptEditorCommands(doc, [text(KEY, 1)]);
    expect(entry(doc, 'sourceText', KEY).get('textContent')).toBe('mayhopar.com');
    expect(isFromFiles(doc, 'sourceText', KEY)).toBe(false);
  });

  it('a refused edit marks nothing', async () => {
    await expect(acceptEditorCommands(doc, [text(BROKEN, 2)])).rejects.toThrow('text with expressions');
    expect(isFromFiles(doc, 'sourceText', BROKEN)).toBe(false);
  });
});
