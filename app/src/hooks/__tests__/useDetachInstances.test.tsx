/** The one function every Detach trigger calls. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import * as Y from 'yjs';

const detachInstances = vi.fn(async (_args: unknown) => true);
vi.mock('@/services/durableEdits/detachInstance', () => ({ detachInstances: (args: unknown) => detachInstances(args) }));
const doc = new Y.Doc();
vi.mock('@/store/hooks', () => ({ useEditorDoc: () => doc }));
const takeSnapshot = vi.fn(), snapshot = { stage: vi.fn(), commit: vi.fn() }, claimSnapshot = vi.fn(() => snapshot);
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot, claimSnapshot }) }));
const select = vi.fn();
let selection: { selectedKey: string | null; additionalSelections: Array<{ key: string; elementId: string | null }> };
const scannedByKey = new Map();
vi.mock('@/context/SelectionContext', () => ({
  useSelectionContext: () => ({ ...selection, select }),
  useScannedElementsRef: () => ({ scannedByKeyRef: { current: scannedByKey } }),
}));

import { markFilesTruth } from '@/utils/localMode';
import { setActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { setLocalPageFile } from '@/utils/localPageSync';
import { clearLocalPendingSelection, peekLocalPendingSelection } from '@/utils/localPendingSelection';
import { useDetachInstances } from '../useDetachInstances';

const KEY = 'src/components/Card.astro:4:1~p1111111111111111', PAGE = 'src/pages/index.astro';
describe('useDetachInstances', () => {
  beforeEach(() => {
    vi.clearAllMocks(); clearLocalPendingSelection();
    doc.getMap('meta').set('projectId', 'p-local'); markFilesTruth('p-local');
    setActiveSaveProjectId('p-local'); setLocalPageFile(PAGE);
    selection = { selectedKey: KEY, additionalSelections: [{ key: 'b', elementId: null }] };
  });

  it('detaches the primary and the extras as one undo step', () => {
    renderHook(() => useDetachInstances()).result.current();
    expect(detachInstances).toHaveBeenCalledWith(expect.objectContaining({ doc, keys: [KEY, 'b'], scannedByKey, snapshot }));
    expect(takeSnapshot).toHaveBeenCalledTimes(1);
    (detachInstances.mock.calls[0][0] as { deselect: () => void }).deselect();
    expect(select).toHaveBeenCalledWith(null);
  });

  it('T10.6 ⌘Z waits for exactly the instance, ⌘⇧Z for nothing', () => {
    renderHook(() => useDetachInstances()).result.current();
    const effect = takeSnapshot.mock.calls[0][0] as { reverse(): void; forward(): void };
    effect.reverse();
    expect(peekLocalPendingSelection()).toMatchObject({ file: PAGE, exact: KEY });
    effect.forward();
    expect(peekLocalPendingSelection()).toMatchObject({ file: PAGE, exact: null });
  });

  it('nothing selected, or no project of files: nothing happens', () => {
    selection = { selectedKey: null, additionalSelections: [] };
    renderHook(() => useDetachInstances()).result.current();
    selection = { selectedKey: KEY, additionalSelections: [] };
    doc.getMap('meta').set('projectId', 'p-unknown');
    renderHook(() => useDetachInstances()).result.current();
    expect(detachInstances).not.toHaveBeenCalled();
    expect(takeSnapshot).not.toHaveBeenCalled();
  });
});
