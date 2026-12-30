import { useCallback, useRef } from 'react';
import { useEditorDoc } from '@/store/hooks';
import { useUndoContext } from '@/context/UndoContext';
import { useSelectionContext, useScannedElementsRef } from '@/context/SelectionContext';
import { detachInstances } from '@/services/durableEdits/detachInstance';
import { selectProjectId } from '@/store/selectors';
import { isLocalProjectId } from '@/utils/localMode';
import { getLocalScreenPageFile } from '@/utils/localPageSync';
import { getSelectionEpoch, setLocalPendingRestore } from '@/utils/localPendingSelection';

/** Detach the selected instances: the one function every trigger (menus, shortcut) calls. */
export function useDetachInstances(): () => void {
  const doc = useEditorDoc();
  const { takeSnapshot, claimSnapshot } = useUndoContext();
  const { selectedKey, additionalSelections, select } = useSelectionContext();
  const { scannedByKeyRef } = useScannedElementsRef();
  const latest = useRef({ doc, takeSnapshot, claimSnapshot, selectedKey, additionalSelections, select });
  latest.current = { doc, takeSnapshot, claimSnapshot, selectedKey, additionalSelections, select };

  return useCallback(() => {
    const { doc, takeSnapshot, claimSnapshot, selectedKey, additionalSelections, select } = latest.current;
    const page = getLocalScreenPageFile();
    // Every project the editor opens is files-truth; before its flag is read there is nothing to write to.
    if (!selectedKey || !page || !isLocalProjectId(selectProjectId(doc) ?? '')) return;
    // Keys are positions: after ⌘Z only the instance itself may be selected again, after ⌘⇧Z nothing.
    const restore = (key: string | null) => setLocalPendingRestore(page, key, getSelectionEpoch());
    takeSnapshot({ reverse: () => restore(selectedKey), forward: () => restore(null) });
    void detachInstances({
      doc,
      keys: [selectedKey, ...additionalSelections.map(e => e.key)],
      scannedByKey: scannedByKeyRef.current,
      snapshot: claimSnapshot(),
      deselect: () => select(null),
    });
  }, [scannedByKeyRef]);
}
