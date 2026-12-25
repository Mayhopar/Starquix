// @vitest-environment node
// Audit 2026-10-18: writes land strictly in order, so ONE refused write
// blocked every later save, showed nothing, and Export/git flushes hung. A
// deferred class/text edit or post save now re-applies itself to bytes that
// moved under it; a true conflict is one deterministic issue the user can discard.
import 'fake-indexeddb/auto';
import * as Y from 'yjs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { db } from '@/db';
import { putProjectFiles } from '@/db/projectFiles';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { markFilesTruth, unmarkFilesTruth } from '@/utils/localMode';
import { acceptProjectEdit } from '../acceptance';
import { classCommands } from '../classCommands';
import { textCommands } from '../textCommands';
import { flushDurableSourceWrites } from '../sourceMaterialization';
import { getMaterializationStatus } from '../materializer';
import { prepareSourceCommand, dispatchSourceCommand } from '../commandReceipts';
import { sourceVersion } from '../sourceIdentity';
import type { MaterializationCommand } from '../types';

let projectId: string, sequence = 0;
const file = 'src/pages/index.astro';
const page = '<html>\n<head>\n<title>T</title>\n</head>\n<body>\n<main class="p-2">Привет</main>\n<p class="x">Two</p>\n</body>\n</html>\n';
const origin = { armed: true, pageFile: file };
const postFile = 'src/content/blog/hello.mdx';
const post = '---\ntitle: "Hi"\ndraft: true\n---\nOne.\n\nTwo.\n\nThree.\n';
let runtime: ReturnType<typeof projectFsRuntime>;
let outsideWrite: string | null = null, outsideAt = file;
let doc: Y.Doc;
const outside = (bytes: string, at = file) => writeFileSync(join(runtime.root, at), bytes);
beforeEach(async () => {
  // The materializer keeps per-project state for the session: one id per test.
  projectId = `browser_refused_write_recovery_${++sequence}`;
  await db.delete(); await db.open(); markFilesTruth(projectId);
  doc = new Y.Doc(); doc.getMap('meta').set('projectId', projectId);
  outsideWrite = null; outsideAt = file;
  runtime = projectFsRuntime(projectId, { [file]: page, [postFile]: post }, { beforeCommand: async () => {
    if (outsideWrite !== null) { outside(outsideWrite, outsideAt); outsideWrite = null; }
  } });
});
afterEach(() => { runtime.close(); unmarkFilesTruth(projectId); doc.destroy(); });
const accept = (operationId: string, commands: MaterializationCommand[]) =>
  acceptProjectEdit(doc, { projectId, operationId, mutate: () => {}, commands });
const classEdit = (line: number, from: string, to: string, bytes = page) =>
  classCommands({ file, line, column: 1, sourceVersion: sourceVersion(bytes) }, to, from, origin);
/** A post editor save as acceptPreparedPostWrite records it: prepared against `post`. */
const postSave = (afterSource: string): MaterializationCommand[] => [{ kind: 'post-write', payload: {
  collection: 'blog', slug: 'hello', frontmatter: { title: 'Hi' }, body: afterSource.split('---\n')[2],
  expectedSource: post, preparedFiles: [{ file: postFile, beforeSource: post, afterSource }] } }];

// Owner 2026-11-08: an agent in the terminal sed-edited a post the editor still
// had a save queued for → "changed outside Starquix", and every later save of
// the project held behind it.
it('re-applies a pending post save to a post an outside agent changed elsewhere', async () => {
  const mine = post.replace('One.', 'One, by me.');
  await accept('post', postSave(mine));
  outside(post.replace('Three.', 'Three, by the agent.'), postFile);
  await flushDurableSourceWrites(projectId);
  expect(runtime.read(postFile)).toBe(mine.replace('Three.', 'Three, by the agent.'));
});

it('re-applies a post save whose file moved between preparation and the write', async () => {
  const mine = post.replace('draft: true', 'draft: false');
  await accept('post', postSave(mine));
  outsideAt = postFile; outsideWrite = post.replace('Two.', 'Two, by the agent.');
  await flushDurableSourceWrites(projectId);
  expect(runtime.read(postFile)).toBe(mine.replace('Two.', 'Two, by the agent.'));
}, 10_000);

it('lets the newer agent text win the same words of a queued post save — no issue, no block (owner: newest wins)', async () => {
  await accept('post', postSave(post.replace('One.', 'First.').replace('Three.', 'Three, by me.')));
  outside(post.replace('One.', 'Uno.'), postFile);
  await flushDurableSourceWrites(projectId);
  expect(getMaterializationStatus(projectId).issue).toBeNull();
  expect(runtime.read(postFile)).toBe(post.replace('One.', 'Uno.').replace('Three.', 'Three, by me.'));
});

it('re-applies a pending class edit to a file an outside editor changed elsewhere', async () => {
  await accept('class', classEdit(6, 'p-2', 'p-4'));
  outside(page.replace('<title>T</title>', '<title>Сайт</title>'));
  await flushDurableSourceWrites(projectId);
  expect(runtime.read(file)).toBe(page.replace('<title>T</title>', '<title>Сайт</title>').replace('p-2', 'p-4'));
});

it('re-applies a pending text edit to a file an outside editor changed elsewhere', async () => {
  await accept('text', textCommands({ file, line: 6, column: 1, sourceVersion: sourceVersion(page) }, 'Пока', origin));
  outside(page.replace('Two', 'Два'));
  await flushDurableSourceWrites(projectId);
  expect(runtime.read(file)).toBe(page.replace('Two', 'Два').replace('Привет', 'Пока'));
});

it('re-applies an edit whose file moved between preparation and the write', async () => {
  await accept('class', classEdit(6, 'p-2', 'p-4'));
  outsideWrite = page.replace('Two', 'Два');
  await flushDurableSourceWrites(projectId);
  expect(runtime.read(file)).toBe(page.replace('Two', 'Два').replace('p-2', 'p-4'));
}, 10_000);

it('lets a newer outside class on the same element win, and later edits still save — no issue', async () => {
  await accept('mine', classEdit(6, 'p-2', 'p-4'));
  await accept('later', classEdit(7, 'x', 'y'));
  outside(page.replace('p-2', 'p-8'));
  await flushDurableSourceWrites(projectId);
  expect(runtime.read(file)).toBe(page.replace('p-2', 'p-8').replace('class="x"', 'class="y"'));
  expect(getMaterializationStatus(projectId).issue).toBeNull();
});

it('records a verified disk write even when the Dexie mirror row went stale', async () => {
  await putProjectFiles(projectId, [{ path: file, content: new TextEncoder().encode('stale mirror') }]);
  await prepareSourceCommand(projectId, 'stale', { kind: 'file-batch', payload: { files: [{ file, beforeSource: page, afterSource: page.replace('Two', 'Два') }] } });
  expect(await dispatchSourceCommand(projectId, 'stale')).toMatchObject({ status: 'written' });
  const row = await db.projectFiles.get(`${projectId}:${file}`);
  expect(new TextDecoder().decode(row!.content)).toBe(page.replace('Two', 'Два'));
});

it('refuses the whole class/text gesture when a literal class became runtime-owned before acceptance', async () => {
  const changed = page.replace('class="p-2"', 'class={runtimeValue}');
  outside(changed);
  const rowsBefore = await db.durableEdits.count();
  await expect(accept('runtime-refusal', [
    ...classEdit(6, 'p-2', 'p-8'),
    ...textCommands({ file, line: 7, column: 1, sourceVersion: sourceVersion(page) }, 'Changed', origin),
  ])).rejects.toThrow(/Not saved\..*class is a dynamic expression/);
  expect(runtime.read(file)).toBe(changed);
  expect(await db.durableEdits.count()).toBe(rowsBefore);
});

it('loads read-only selection capabilities and rejects stale versions', async () => {
  const { setActiveSaveProjectId } = await import('@/services/pendingProjectMutations');
  const { loadSelectionCapabilities } = await import('@/services/editability/selectionCapabilities');
  setActiveSaveProjectId(projectId);
  try {
    const target = { file, start: page.indexOf('<main'), sourceVersion: sourceVersion(page) };
    expect((await loadSelectionCapabilities(target)).fields.classes).toMatchObject({ writable: true });
    const changed = page.replace('class="p-2"', 'class={runtimeValue}');
    outside(changed);
    expect((await loadSelectionCapabilities(target)).fields.classes).toMatchObject({ writable: false, code: 'stale-source' });
    expect(runtime.read(file)).toBe(changed);
    expect(await db.durableEdits.count()).toBe(0);
  } finally { setActiveSaveProjectId(null); }
});

// Owner 2026-12-25: change a text's size, select it or another text at once: the whole panel was dead for the ~5 s until
// the file write, because the scan still named the bytes from before the accepted edit.
it('a tag scanned before an accepted, unwritten edit keeps its controls', async () => {
  const { setActiveSaveProjectId } = await import('@/services/pendingProjectMutations');
  const { loadSelectionCapabilities } = await import('@/services/editability/selectionCapabilities');
  const oneLine = page.replace('</main>\n<p', '</main><p'); // the first tag's edit moves the second one
  outside(oneLine);
  setActiveSaveProjectId(projectId);
  try {
    await accept('size', classEdit(6, 'p-2', 'p-2 text-[42px]', oneLine));
    expect(runtime.read(file)).toBe(oneLine);
    const accepted = oneLine.replace('p-2', 'p-2 text-[42px]');
    for (const [tag, classes] of [['<main', 'class="p-2 text-[42px]"'], ['<p', 'class="x"']]) {
      const caps = await loadSelectionCapabilities({ file, start: -1, line: 6, column: oneLine.split('\n')[5].indexOf(tag) + 1, sourceVersion: sourceVersion(oneLine) });
      expect(caps.fields.classes, tag).toMatchObject({ writable: true });
      expect(caps.fields.text, tag).toMatchObject({ writable: true });
      expect((caps.fields.classes as unknown as { spans: Array<{ start: number; end: number }> }).spans.map(s => accepted.slice(s.start, s.end))).toEqual([classes]);
    }
    outside(oneLine.replace('class="x"', 'class={runtimeValue}')); // bytes no scan and no accepted edit describe
    await flushDurableSourceWrites(projectId);
    expect((await loadSelectionCapabilities({ file, start: -1, line: 6, column: 1, sourceVersion: sourceVersion(oneLine) })).fields.classes)
      .toMatchObject({ writable: false, code: 'stale-source' });
  } finally { setActiveSaveProjectId(null); }
});

it('prepares a supported legacy class command without a scan version before accepting it', async () => {
  await accept('legacy-literal', classCommands({ file, line: 6, column: 1 }, 'p-8', 'p-2', origin));
  const [row] = await db.durableEdits.toArray();
  expect(row.commands[0].kind).toBe('class-write');
  expect((row.commands[0].payload as { preparedFiles?: unknown[] }).preparedFiles).toHaveLength(1);
  await flushDurableSourceWrites(projectId);
  expect(runtime.read(file)).toBe(page.replace('p-2', 'p-8'));
});

it.each(['dynamic', 'missing', 'compound'] as const)('refuses %s legacy class ownership before any journal or document change', async kind => {
  const changed = kind === 'missing' ? page : page.replace('class="p-2"', 'class={runtimeValue}');
  outside(changed);
  const baseline = Y.encodeStateAsUpdate(doc);
  const command = classCommands({ file, line: kind === 'missing' ? 30 : 6, column: 1 }, 'p-8', 'p-2', origin);
  const commands = kind === 'compound' ? [...classCommands({ file, line: 7, column: 1 }, 'p-4', 'x', origin), ...command] : command;
  await expect(acceptProjectEdit(doc, { projectId, operationId: `legacy-${kind}`, commands,
    mutate: staged => { staged.getMap('meta').set('draft', 'must not publish'); } })).rejects.toThrow(/Not saved\./);
  expect(Y.encodeStateAsUpdate(doc)).toEqual(baseline);
  expect(runtime.read(file)).toBe(changed);
  expect(await db.durableEdits.count()).toBe(0);
});
