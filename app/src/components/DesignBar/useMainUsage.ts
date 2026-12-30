import { useEffect, useMemo, useState } from 'react';
import type { SourceLocation } from '@/bridge/types';
import type { ScannedElement } from '@/context/SelectionContext';
import { mainNameOf } from '@/services/durableEdits/componentPage';
import { isMainAt } from '@/services/durableEdits/deleteComponents';
import { readProjectedSourceState } from '@/services/durableEdits/projectedSource';
import { importTargets } from '@/services/durableEdits/templateScope';

/**
 * Is the placed component at `usage` its component's main? Then the name the page
 * imports it under, which need not be the file's own. false: an instance. null: the
 * page has not been read yet. The page is read again after each scan, including undo and redo.
 */
export function useMainUsage(
  projectId: string | null | undefined,
  usage: SourceLocation | null,
  key: string | null | undefined,
  scannedByKey: ReadonlyMap<string, ScannedElement>,
  componentPath: string | null,
): string | false | null {
  const pageFile = usage && componentPath ? usage.file : null;
  const [page, setPage] = useState<{ projectId: string; file: string; source: string } | null>(null);

  useEffect(() => {
    if (!projectId || !pageFile) {
      setPage(null);
      return;
    }
    let live = true;
    void readProjectedSourceState(projectId, pageFile).then(source => {
      if (live) setPage(last => source === null ? null
        : last?.projectId === projectId && last.file === pageFile && last.source === source ? last : { projectId, file: pageFile, source });
    }).catch(error => {
      if (live) setPage(null);
      console.error('[main usage] could not read page', error);
    });
    return () => { live = false; };
  }, [projectId, pageFile, scannedByKey]);

  const parentKey = key ? scannedByKey.get(key)?.parentKey : null;
  const frame = parentKey ? scannedByKey.get(parentKey)?.setName : undefined;
  const source = page && page.projectId === projectId && page.file === pageFile ? page.source : null;
  return useMemo(() => {
    if (!usage || !key || !componentPath) return null;
    const fileName = componentPath.split('/').pop()!.replace(/\.astro$/i, '');
    if (source === null) return frame === fileName ? frame : null;
    // By its frame first: that holds also while the lines on the canvas are older than the page.
    if (frame && importTargets(source, usage.file).get(frame) === componentPath) return frame;
    return isMainAt(source, usage, componentPath) && (mainNameOf(source, usage.file, componentPath) ?? fileName);
  }, [usage, key, componentPath, source, frame]);
}
