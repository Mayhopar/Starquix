import 'fake-indexeddb/auto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { acceptFileChanges } from '../fileAcceptance';
import { flushDurableSourceWritesThrough } from '../sourceMaterialization';
import { readProjectedSourceState, withProjectedSource } from '../projectedSource';

let projectId: string, runtime: ReturnType<typeof projectFsRuntime>, releaseWrite: (() => void) | undefined;
let writeGate: Promise<void>;
const file = 'src/pages/index.astro';
beforeEach(async () => {
  await db.delete(); await db.open(); projectId = `projection-race-${crypto.randomUUID()}`; writeGate = Promise.resolve();
  runtime = projectFsRuntime(projectId, { [file]: '<main>Original</main>\n' }, { beforeCommand: () => writeGate });
});
afterEach(() => { releaseWrite?.(); vi.restoreAllMocks(); runtime.close(); });

it('reads the accepted bytes whether the row materialized during projection or not', async () => {
  const first = await acceptFileChanges(`wc://${projectId}`, [{ file, beforeSource: '<main>Original</main>\n', afterSource: '<main>First</main>\n' }]);
  await flushDurableSourceWritesThrough(projectId, first.revision);
  writeGate = new Promise<void>(resolve => { releaseWrite = resolve; });
  const second = await acceptFileChanges(`wc://${projectId}`, [{ file, beforeSource: '<main>First</main>\n', afterSource: '<main>Second</main>\n' }]);
  // Not materialized yet: projected on top of the disk (First).
  expect(await withProjectedSource(projectId, second.revision, () => readProjectedSourceState(projectId, file))).toBe('<main>Second</main>\n');
  expect(runtime.read(file)).toBe('<main>First</main>\n');
  releaseWrite!(); await flushDurableSourceWritesThrough(projectId, second.revision);
  // Materialized: the disk IS the baseline (files are truth).
  expect(runtime.read(file)).toBe('<main>Second</main>\n');
  expect(await withProjectedSource(projectId, second.revision, () => readProjectedSourceState(projectId, file))).toBe('<main>Second</main>\n');
});

// ⇧⌘Z mashed over "Create component" (2026-12-26): the next step planned while the last one had written its component
// file but not yet its page. The file already in place read as an outsider's, so the whole step counted as not made.
it('an edit of two files stays accepted while only one of them is on disk yet', async () => {
  const card = 'src/components/Card.astro', page = '<main>Original</main>\n', placed = '<main><Card /></main>\n', source = '<p>Card</p>\n';
  const read = (revision: number) => withProjectedSource(projectId, revision, async () =>
    [await readProjectedSourceState(projectId, file), await readProjectedSourceState(projectId, card)]);
  mkdirSync(join(runtime.root, 'src/components'), { recursive: true });

  writeGate = new Promise<void>(resolve => { releaseWrite = resolve; });
  const created = await acceptFileChanges(`wc://${projectId}`, [{ file, beforeSource: page, afterSource: placed }, { file: card, beforeSource: null, afterSource: source }]);
  writeFileSync(join(runtime.root, card), source); // half written
  expect(await read(created.revision)).toEqual([placed, source]);
  releaseWrite!(); await flushDurableSourceWritesThrough(projectId, created.revision);

  writeGate = new Promise<void>(resolve => { releaseWrite = resolve; });
  const undone = await acceptFileChanges(`wc://${projectId}`, [{ file, beforeSource: placed, afterSource: page }, { file: card, beforeSource: source, afterSource: null }]);
  rmSync(join(runtime.root, card));
  expect(await read(undone.revision)).toEqual([page, null]);
  releaseWrite!(); await flushDurableSourceWritesThrough(projectId, undone.revision);
  expect(runtime.read(file)).toBe(page);
});
