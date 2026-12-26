// task-133 Task 5: post-insert pending selection — one-shot, exact-line-only
// match against the next scan that covers the inserted file.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  setLocalPendingSelection,
  peekLocalPendingSelection,
  clearLocalPendingSelection,
  resolveLocalPendingMatch,
  resolveOwnedLocalPendingMatch,
  getSelectionEpoch,
  noteSelectionChanged,
} from '../localPendingSelection';

import { noteLocalAcceptedSourceRevision } from '../localPageSync';
import { setActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { sourceVersion } from '@/vite-plugin/source-transform-identity';

const FILE = 'src/pages/index.astro';

describe('localPendingSelection store', () => {
  beforeEach(() => clearLocalPendingSelection());

  it('set → peek returns the predicted prefix; clear empties it', () => {
    setLocalPendingSelection(FILE, 12);
    expect(peekLocalPendingSelection()).toEqual({ file: FILE, predicted: `${FILE}:12:` });
    clearLocalPendingSelection();
    expect(peekLocalPendingSelection()).toBeNull();
  });

  // e2e A2 2026-11-10: the user's newer selection wins over a gesture's pending.
  it('a gesture whose selection changed before its write landed sets no pending, and never clears a newer one', () => {
    const epoch = getSelectionEpoch();
    setLocalPendingSelection(FILE, 3, epoch);
    expect(peekLocalPendingSelection()).toMatchObject({ predicted: `${FILE}:3:` });
    noteSelectionChanged();
    expect(peekLocalPendingSelection()).toBeNull(); // re-selected past: gone for every reader
    setLocalPendingSelection(FILE, 7, getSelectionEpoch()); // a newer gesture
    setLocalPendingSelection(FILE, 12, epoch);              // the older one lands late
    expect(peekLocalPendingSelection()).toMatchObject({ predicted: `${FILE}:7:` });
    setLocalPendingSelection(FILE, 20); // no epoch: never stale (callers without a gesture)
    noteSelectionChanged();
    expect(peekLocalPendingSelection()).toMatchObject({ predicted: `${FILE}:20:` });
  });
});

describe('resolveLocalPendingMatch', () => {
  const pending = { file: FILE, predicted: `${FILE}:12:` };

  it('matches the exact-line key when the scan covers the file', () => {
    const keys = [`${FILE}:3:1`, `${FILE}:12:5`, 'src/components/Hero.astro:2:1'];
    expect(resolveLocalPendingMatch(pending, keys)).toEqual({ key: `${FILE}:12:5`, consumed: true });
  });

  it('does NOT fuzz to ±1 lines — a shifted sibling must not be selected (carry-forward b)', () => {
    const keys = [`${FILE}:11:1`, `${FILE}:13:1`];
    expect(resolveLocalPendingMatch(pending, keys)).toEqual({ key: null, consumed: true });
  });

  it('skips instance-suffixed keys at the exact line', () => {
    const keys = [`${FILE}:12:5#1`, `${FILE}:3:1`];
    expect(resolveLocalPendingMatch(pending, keys)).toEqual({ key: null, consumed: true });
  });

  it('is not consumed by a scan that does not cover the file', () => {
    const keys = ['src/pages/about.astro:12:5', 'other-key'];
    expect(resolveLocalPendingMatch(pending, keys)).toEqual({ key: null, consumed: false });
  });

  it('consumes (match or not) on the first scan covering the file — no sticky pending', () => {
    // File present but nothing at line 12 (component emitted no data-sq-source).
    const keys = [`${FILE}:3:1`, `${FILE}:40:2`];
    expect(resolveLocalPendingMatch(pending, keys)).toEqual({ key: null, consumed: true });
  });
});

// Create component on a component page: the page file is rewritten as a plain file batch, so the pending carries
// no accepted source point. The new component's root has its key in the component file and names the page by its usage tag.
// ⌥⌘K ⌘D ⌘D ⌘D (2026-12-26): a scan of the file as it was before the copies put the selection on whatever stood on that
// line then (the text "Two"); the next scan had no such layer, and nothing was selected.
describe('resolveOwnedLocalPendingMatch on a canvas that still shows the old file', () => {
  it('waits for the scan of the new file instead of taking the old layer on that line', async () => {
    const PAGE = 'src/component-pages/Page1.astro', project = `browser_pending_${crypto.randomUUID()}`;
    const [before, after] = ['<p>Two</p>\n', '<P />\n<p>Two</p>\n'];
    noteLocalAcceptedSourceRevision(project, 1, [{ kind: 'file-batch', payload: { files: [{ file: PAGE, beforeSource: before, afterSource: after }] } }] as never);
    setActiveSaveProjectId(project);
    setLocalPendingSelection(PAGE, 1);
    const pending = peekLocalPendingSelection()!;
    const scan = (key: string, source: string) => [{ key, sourceLocation: { file: PAGE, line: 1, column: 1, sourceVersion: sourceVersion(source) } }];
    expect(await resolveOwnedLocalPendingMatch(pending, scan(`${PAGE}:1:1`, before), project, 0)).toEqual({ key: null, consumed: false });
    expect(await resolveOwnedLocalPendingMatch(pending, scan(`${PAGE}:1:1`, after), project, 1)).toMatchObject({ consumed: true });
    // One element left with its old stamp (a layout's body after a refresh) does not hold it back.
    expect(await resolveOwnedLocalPendingMatch(pending, [...scan('body', before), ...scan(`${PAGE}:1:1`, after)], project, 1)).toMatchObject({ consumed: true });
    setActiveSaveProjectId(null);
  });
});

describe('resolveOwnedLocalPendingMatch without an accepted source point', () => {
  beforeEach(() => clearLocalPendingSelection());
  const PAGE = 'src/component-pages/Page1.astro';
  const root = { key: 'src/components/P.astro:4:1~s1', usageLocation: { file: PAGE, line: 6, column: 3 } };
  const elements = [{ key: `${PAGE}:5:1` }, root];

  it('selects the component root whose usage tag sits on the predicted line', async () => {
    setLocalPendingSelection(PAGE, 6);
    expect(await resolveOwnedLocalPendingMatch(peekLocalPendingSelection()!, elements, undefined, 0)).toEqual({ key: root.key, consumed: true });
  });

  it('still prefers a key on that line, and never takes a usage on another line', async () => {
    setLocalPendingSelection(PAGE, 5);
    expect(await resolveOwnedLocalPendingMatch(peekLocalPendingSelection()!, elements, undefined, 0)).toEqual({ key: `${PAGE}:5:1`, consumed: true });
    setLocalPendingSelection(PAGE, 7);
    expect(await resolveOwnedLocalPendingMatch(peekLocalPendingSelection()!, elements, undefined, 0)).toEqual({ key: null, consumed: true });
  });
});
