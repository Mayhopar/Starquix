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

// Detach: several results, each at its exact place.
describe('several exact places', () => {
  beforeEach(() => clearLocalPendingSelection());
  const PAGE = 'src/pages/index.astro', CARD = 'src/components/Card2.astro';
  const loc = (line: number, column: number) => ({ file: PAGE, line, column });
  const root = (column: number, key: string) => ({ key, sourceLocation: { file: CARD, line: 1, column: 1 }, usageLocation: loc(6, column) });
  const wait = (elements: Parameters<typeof resolveOwnedLocalPendingMatch>[1]) => resolveOwnedLocalPendingMatch(peekLocalPendingSelection()!, elements, undefined, 0);

  it('selects the first and reports the others, in the order given', async () => {
    const also = [loc(8, 3), loc(6, 10), loc(6, 1)];
    setLocalPendingSelection(PAGE, 8, undefined, also);
    const elements = [{ key: 'main', sourceLocation: loc(5, 1) }, root(1, 'one'), root(10, 'two'), { key: 'inside', usageLocation: loc(6, 10) }, { key: 'p', sourceLocation: loc(8, 3) }];
    expect(await wait(elements)).toEqual({ key: 'p', others: ['two', 'one'], consumed: true });
  });

  it('two on one line: line and column decide, and a place that shows nothing is passed over', async () => {
    setLocalPendingSelection(PAGE, 6, undefined, [loc(6, 10)]);
    expect(await wait([root(1, 'one'), root(10, 'two')])).toEqual({ key: 'two', others: [], consumed: true });
    expect(await wait([root(1, 'one')])).toEqual({ key: null, others: [], consumed: true });
    setLocalPendingSelection(PAGE, 7, undefined, [loc(7, 1), loc(6, 10)]);
    expect(await wait([root(1, 'one'), root(10, 'two')])).toEqual({ key: 'two', others: [], consumed: true });
  });

  it('in a list the first copy stands for the tag; a scan of another file is waited out', async () => {
    setLocalPendingSelection(PAGE, 6, undefined, [loc(6, 1)]);
    expect(await wait([root(1, 'li'), root(1, 'li#1')])).toEqual({ key: 'li', others: [], consumed: true });
    expect(await wait([{ key: 'x', sourceLocation: { ...loc(6, 1), file: 'src/pages/about.astro' } }])).toMatchObject({ key: null, consumed: false });
  });
});

// DET1 (2026-12-27): ⌥⌘K then ⌥⌘B gives a page the bytes it had. The layout's body still had its stamp from before both, which
// is the newest again, so a scan of the page in between passed for the new one: nothing stood there, and nothing was selected.
it('a page that is back at earlier bytes: an old stamp left on the layout does not make the scan in between the new one', async () => {
  const PAGE = 'src/pages/index.astro', project = `browser_back_${crypto.randomUUID()}`;
  const plain = '<Layout>\n<h1>Hi</h1>\n</Layout>\n', component = `import H1\n${plain.replace('<h1>Hi</h1>', '<H1 />')}`;
  const change = (beforeSource: string, afterSource: string) => [{ kind: 'file-batch', payload: { files: [{ file: PAGE, beforeSource, afterSource }] } }] as never;
  noteLocalAcceptedSourceRevision(project, 1, change(plain, component));
  noteLocalAcceptedSourceRevision(project, 2, change(component, plain));
  setActiveSaveProjectId(project);
  try {
    const on = (source: string, line: number) => ({ file: PAGE, line, column: 1, sourceVersion: sourceVersion(source) });
    const body = (source: string) => ({ key: 'src/layouts/Layout.astro:1:1~s1', usageLocation: on(source, 1) });
    setLocalPendingSelection(PAGE, 2, getSelectionEpoch(), [{ file: PAGE, line: 2, column: 1 }]);
    const wait = (elements: Parameters<typeof resolveOwnedLocalPendingMatch>[1]) => resolveOwnedLocalPendingMatch(peekLocalPendingSelection()!, elements, project, 2);
    const h1 = { key: `${PAGE}:2:1`, sourceLocation: on(plain, 2) };
    expect(await wait([body(plain), { key: 'H1', usageLocation: on(component, 3) }])).toEqual({ key: null, consumed: false });
    // An old layer on that very place is not the result either.
    expect(await wait([body(plain), { key: 'main', sourceLocation: on(component, 2) }])).toEqual({ key: null, consumed: false });
    expect(await wait([body(plain), h1])).toEqual({ key: h1.key, others: [], consumed: true });
    expect(await wait([body(component), h1])).toEqual({ key: h1.key, others: [], consumed: true });
    // The new page without it: nothing to wait for.
    expect(await wait([body(plain)])).toEqual({ key: null, others: [], consumed: true });
  } finally { clearLocalPendingSelection(); setActiveSaveProjectId(null); }
});

it('an undo on a page that holds only components still finds its key', async () => {
  const { setLocalPendingRestore } = await import('../localPendingSelection');
  setActiveSaveProjectId('browser_only_components');
  try {
    setLocalPendingRestore(FILE, 'src/components/Hero.astro:1:1~p1111111111111111', getSelectionEpoch());
    const hero = { key: 'src/components/Hero.astro:1:1~p1111111111111111', usageLocation: { file: FILE, line: 4, column: 1 } };
    expect(await resolveOwnedLocalPendingMatch({ ...peekLocalPendingSelection()!, projectId: undefined }, [hero], undefined, 0)).toMatchObject({ key: hero.key, consumed: true });
  } finally { clearLocalPendingSelection(); setActiveSaveProjectId(null); }
});
