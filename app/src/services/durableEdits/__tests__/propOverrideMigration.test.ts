/**
 * Overrides made before files carried them live only in the editor store —
 * export/deploy would drop them. After a scan they are written into files
 * (utils/propOverrides.ts), once, and a Push/Reset that removed the entry wins.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import * as Y from 'yjs';

const files: Record<string, string> = {};
const accepted: { file: string; afterSource: string }[][] = [];
vi.mock('@/services/pendingProjectMutations', async (orig) => ({ ...(await orig<object>()), getActiveSaveProjectId: () => 'browser_p' }));
vi.mock('@/utils/localWriteScope', async (orig) => ({ ...(await orig<object>()), captureLocalWriteOrigin: () => ({ armed: true, pageFile: 'src/pages/index.astro' }) }));
vi.mock('../projectedSource', () => ({
  readProjectedSourceState: async (_p: string, f: string) => files[f] ?? null,
  withProjectedSource: async (_p: string, _r: number, run: () => Promise<unknown>) => run(),
}));
vi.mock('../acceptance', () => ({ inspectAcceptedProject: async (_p: string, read: (r: number) => Promise<unknown>) => read(1) }));
vi.mock('../fileAcceptance', () => ({
  acceptFileChanges: async (_f: string, plan: () => Promise<{ file: string; afterSource: string }[]>) => {
    const changes = await plan(); accepted.push(changes); for (const c of changes) files[c.file] = c.afterSource; return {};
  },
  finishAcceptedFiles: async () => ({}),
}));

import { migrateEditorOverrides } from '../propOverrideCommands';
import { noteScan } from '@/utils/propOverrides';
import { applyCommand } from '@/store/commands';
import { isFromFiles, FROM_FILES_FIELD } from '@/store/sourceOverrideEntries';
import { sourceVersion } from '@/vite-plugin/source-transform-identity';

const CARD = 'src/components/Card.astro';
const KEY = `${CARD}:1:1~s1`;
const loc = (file: string, line: number, column: number) => ({ file, line, column });

beforeEach(() => {
  files[CARD] = '<h2 class="text-xl">Card title</h2>\n';
  files['src/pages/index.astro'] = '<Card />\n';
  accepted.length = 0;
  localStorage.clear();
  noteScan([{ key: KEY, parentKey: null, tagName: 'h2', sourceLocation: loc(CARD, 1, 1), usageLocation: loc('src/pages/index.astro', 1, 1) }]);
});

it('writes an editor-only class override into files once', async () => {
  const doc = new Y.Doc();
  applyCommand(doc, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: KEY, classes: 'text-xl', sourceLocation: loc(CARD, 1, 1) });
  applyCommand(doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: KEY, classes: 'text-xl italic' });
  await migrateEditorOverrides(doc, new Set([KEY]));
  expect(files['src/pages/index.astro']).toBe('<Card h2Class="text-xl italic" />\n');
  expect(files[CARD]).toBe('<h2 class={Astro.props.h2Class ?? "text-xl"}>Card title</h2>\n');
  await migrateEditorOverrides(doc, new Set([KEY]));
  expect(accepted).toHaveLength(1);
});

it('a key not on this page, or already in files, writes nothing', async () => {
  const doc = new Y.Doc();
  applyCommand(doc, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: KEY, classes: 'text-xl', sourceLocation: loc(CARD, 1, 1) });
  applyCommand(doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: KEY, classes: 'text-xl underline' });
  await migrateEditorOverrides(doc, new Set(['other']));
  expect(accepted).toHaveLength(0);
  files[CARD] = '<h2 class={Astro.props.h2Class ?? "text-xl"}>Card title</h2>\n';
  files['src/pages/index.astro'] = '<Card h2Class="text-xl underline" />\n';
  await migrateEditorOverrides(doc, new Set([KEY]));
  expect(accepted).toHaveLength(0);
});

it('a value migrated in an earlier session is never written again — a restored file stays restored (owner 2026-10-11)', async () => {
  const doc = new Y.Doc();
  applyCommand(doc, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: KEY, classes: 'text-xl', sourceLocation: loc(CARD, 1, 1) });
  applyCommand(doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: KEY, classes: 'text-xl bg-red-500' });
  await migrateEditorOverrides(doc, new Set([KEY]));
  expect(accepted).toHaveLength(1);
  // The user restores the files (Versions → Restore / an older copy); the editor cache still holds the old edit.
  files[CARD] = '<h2 class="text-xl">Card title</h2>\n';
  files['src/pages/index.astro'] = '<Card />\n';
  vi.resetModules(); // a new session: the in-memory "written" set is gone
  (await import('@/utils/propOverrides')).noteScan([{ key: KEY, parentKey: null, tagName: 'h2', sourceLocation: loc(CARD, 1, 1), usageLocation: loc('src/pages/index.astro', 1, 1) }]);
  const fresh = await import('../propOverrideCommands');
  await fresh.migrateEditorOverrides(doc, new Set([KEY]));
  expect(accepted).toHaveLength(1);
  expect(files['src/pages/index.astro']).toBe('<Card />\n');
});

/** M9: entries made before the files mark existed are compared with the sources after a scan. */
const PAGE = 'src/pages/index.astro';
const IMG = `${CARD}:2:1~s1`;
const MIGRATED = 'sq:override-migrated:browser_p';
const scanned = (key: string, line: number, tagName: string, versions?: { element: string; usage: string }) => ({ key, parentKey: null, tagName,
  sourceLocation: { ...loc(CARD, line, 1), ...(versions && { sourceVersion: versions.element }) },
  usageLocation: { ...loc(PAGE, 1, 1), ...(versions && { sourceVersion: versions.usage }) } });
const classDoc = (classes: string) => {
  const doc = new Y.Doc();
  applyCommand(doc, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: KEY, classes: 'text-xl', sourceLocation: loc(CARD, 1, 1) });
  applyCommand(doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: KEY, classes });
  return doc;
};
const reads = '<h2 class={Astro.props.h2Class ?? "text-xl"}>{Astro.props.h2Text ?? "Card title"}</h2>\n<img src={Astro.props.imgSrc ?? "/a.jpg"} alt={Astro.props.imgAlt ?? "A"} />\n';

it('M9: text, class, src and alt the page already passes are marked, with no write', async () => {
  noteScan([scanned(KEY, 1, 'h2'), scanned(IMG, 2, 'img')]);
  files[CARD] = reads;
  files[PAGE] = '<Card h2Class="text-xl m9" h2Text="Fish &amp; chips" imgSrc="/b.jpg" imgAlt="B" />\n';
  const doc = classDoc('text-xl m9');
  applyCommand(doc, { type: 'UPDATE_SOURCE_TEXT', sourceKey: KEY, textContent: 'Fish & chips' });
  applyCommand(doc, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: IMG, attribute: 'src', value: '/b.jpg' });
  applyCommand(doc, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: IMG, attribute: 'alt', value: 'Not on the page' });
  const before = { ...files };
  await migrateEditorOverrides(doc, new Set([KEY, IMG]));
  expect(accepted).toHaveLength(0);
  expect(files).toEqual(before);
  expect(isFromFiles(doc, 'sourceClasses', KEY)).toBe(true);
  expect(isFromFiles(doc, 'sourceText', KEY)).toBe(true);
  expect(isFromFiles(doc, 'sourceImageAttributes', IMG, 'src')).toBe(true);
  expect(isFromFiles(doc, 'sourceImageAttributes', IMG, 'alt')).toBe(false);
});

it.each([['passes', true], ['does not pass', false]])('M9: an already migrated value the page %s: marked %s, no write, record untouched', async (_name, carried) => {
  const value = `text-xl m9-migrated-${carried}`;
  files[CARD] = reads;
  files[PAGE] = carried ? `<Card h2Class="${value}" />\n` : '<Card />\n';
  const record = JSON.stringify({ [`class|${KEY}`]: value });
  localStorage.setItem(MIGRATED, record);
  const doc = classDoc(value);
  await migrateEditorOverrides(doc, new Set([KEY]));
  expect(accepted).toHaveLength(0);
  expect(localStorage.getItem(MIGRATED)).toBe(record);
  expect(isFromFiles(doc, 'sourceClasses', KEY)).toBe(carried);
  expect(doc.getMap<Y.Map<unknown>>('sourceClasses').get(KEY)!.get('classes')).toBe(value);
});

it('M9: a value changed during the check is not marked', async () => {
  files[CARD] = reads;
  files[PAGE] = '<Card h2Class="text-xl m9-old" />\n';
  const doc = classDoc('text-xl m9-old');
  const pending = migrateEditorOverrides(doc, new Set([KEY]));
  applyCommand(doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: KEY, classes: 'text-xl m9-new' });
  await pending;
  expect(accepted).toHaveLength(0);
  expect(doc.getMap<Y.Map<unknown>>('sourceClasses').get(KEY)!.has(FROM_FILES_FIELD)).toBe(false);
});

it('a scan of older bytes proves nothing; the next scan compares the value', async () => {
  files[CARD] = reads;
  files[PAGE] = '<Card h2Class="text-xl m9-version" />\n';
  localStorage.setItem(MIGRATED, JSON.stringify({ [`class|${KEY}`]: 'text-xl m9-version' }));
  const doc = classDoc('text-xl m9-version');
  noteScan([scanned(KEY, 1, 'h2', { element: sourceVersion(files[CARD]), usage: 'older' })]);
  await migrateEditorOverrides(doc, new Set([KEY]));
  expect(isFromFiles(doc, 'sourceClasses', KEY)).toBe(false);
  noteScan([scanned(KEY, 1, 'h2', { element: sourceVersion(files[CARD]), usage: sourceVersion(files[PAGE]) })]);
  await migrateEditorOverrides(doc, new Set([KEY]));
  expect(isFromFiles(doc, 'sourceClasses', KEY)).toBe(true);
});

it('an edit back to the master value is not marked while a file between passes another one', async () => {
  const LAYOUT = 'src/layouts/Main.astro';
  files[CARD] = '<h2>{Astro.props.h2Text ?? "Card title"}</h2>\n';
  files[LAYOUT] = '<Card h2Text="From layout" />\n';
  files[PAGE] = '<Main />\n';
  noteScan([{ key: KEY, parentKey: 'root', tagName: 'h2', sourceLocation: loc(CARD, 1, 1), usageLocation: loc(LAYOUT, 1, 1) },
    { key: 'root', parentKey: null, tagName: 'div', sourceLocation: loc(LAYOUT, 1, 1), usageLocation: loc(PAGE, 1, 1) }]);
  const doc = new Y.Doc();
  applyCommand(doc, { type: 'UPDATE_SOURCE_TEXT', sourceKey: KEY, textContent: 'Card title' });
  await migrateEditorOverrides(doc, new Set([KEY]));
  expect(accepted).toHaveLength(0);
  expect(isFromFiles(doc, 'sourceText', KEY)).toBe(false);
});
