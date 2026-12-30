import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { requestPreviewReload } from '@/components/Canvas/reloadPreview';
import { layerResets, type LayerReset } from '@/components/DesignBar/instanceActions';
import { useUndoContext } from '@/context/UndoContext';
import { anyLayerResets } from '@/services/durableEdits/propOverrideCommands';
import { awaitClassEditsInFlight } from '@/services/inFlightClassEdits';
import { useEditorDoc, useYjsValue } from '@/store/hooks';
import { resetLocalOverrides } from '@/store/localMasterOverrides';
import { selectProjectId } from '@/store/selectors';
import { acquireStructuralWrite, releaseStructuralWrite } from '@/store/structuralWriteGuard';
import { settleAcceptedWrites } from '@/utils/acceptedSource';
import { readLocalFile } from '@/utils/localElementSource';
import { getLocalPageFile, getLocalScreenPageFile } from '@/utils/localPageSync';
import { recoverStaleCanvas } from '@/utils/sourceActionFeedback';

/** Runs one reset: the changes made a moment ago are in it, and a failure says so without its cause. */
export function useRunReset(): (reset: () => Promise<void>) => Promise<void> {
  const doc = useEditorDoc();
  return useCallback(async (reset) => {
    const page = getLocalPageFile();
    await acquireStructuralWrite();
    try {
      await awaitClassEditsInFlight(selectProjectId(doc));
      await settleAcceptedWrites();
      if (getLocalPageFile() !== page) return; // another page is open: what was captured is not on it
      await reset();
      // Not every reset writes a file, so nothing may refresh on its own — re-render
      // the preview from source to get bare master output back onto the canvas. Its ⌘Z
      // goes through the SAME mechanism (store/localUndoRepaint.ts), not a second one.
      requestPreviewReload();
    } catch (error) {
      if (recoverStaleCanvas(error)) return;
      console.error('[reset] failed', error);
      toast.error("Couldn't reset the changes");
    } finally {
      releaseStructuralWrite();
    }
  }, [doc]);
}

/** A stored change may only show an option that a reset leaves on the tag, such as a heading's required title. */
const takesBack = (reset: LayerReset) => anyLayerResets(reset.entries, readLocalFile);

/** "Reset text", "Reset style" and "Reset image" of one layer, for every menu. `key` null: no layer, or several. */
export function useLayerResets(key: string | null): { label: LayerReset['label']; onClick: () => void }[] {
  const doc = useEditorDoc();
  const { takeSnapshot, claimSnapshot } = useUndoContext();
  const runReset = useRunReset();
  const pageFile = getLocalScreenPageFile();
  // As text: a new value of the same change renders nothing again.
  const changed = useYjsValue<string>(d => JSON.stringify((key ? layerResets(d, key, pageFile) : []).map(({ label, entries }) =>
    [label, entries.map(e => [e.key, typeof e.value === 'string' ? '' : Object.keys(e.value)])])));
  const [checked, setChecked] = useState<{ key: string | null; labels: string[] }>({ key: null, labels: [] });
  useEffect(() => {
    if (!key || changed === '[]') return;
    let live = true;
    void Promise.all(layerResets(doc, key, pageFile).map(async reset =>
      await takesBack(reset).catch(() => true) ? [reset.label] : [])) // not readable now: the reset itself will say so
      .then(labels => { if (live) setChecked({ key, labels: labels.flat() }); });
    return () => { live = false; };
  }, [doc, key, pageFile, changed]);

  const run = (label: LayerReset['label']) => runReset(async () => {
    const reset = key && layerResets(doc, key, pageFile).find(r => r.label === label);
    if (!reset || !await takesBack(reset)) return;
    takeSnapshot();
    await resetLocalOverrides(doc, reset.entries, claimSnapshot());
  });
  return (JSON.parse(changed) as [LayerReset['label']][])
    .filter(([label]) => checked.key === key && checked.labels.includes(label))
    .map(([label]) => ({ label, onClick: () => { void run(label); } }));
}
