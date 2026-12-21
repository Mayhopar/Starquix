import { useEffect, useState } from 'react';
import type { SourceLocation } from '@/bridge/types';
import type { ScannedElement } from '@/context/SelectionContext';
import { readProjectedSourceState } from '@/services/durableEdits/projectedSource';
import { mainUsageOf } from '@/services/durableEdits/componentPage';

/** Recheck the selected placement against the page after each scan, including undo and redo. */
export function useMainUsage(
  projectId: string | null | undefined,
  usage: SourceLocation | null,
  key: string | null | undefined,
  scannedByKey: ReadonlyMap<string, ScannedElement>,
  componentPath: string | null,
): boolean {
  const pageFile = usage?.file;
  const name = componentPath?.split('/').pop()?.replace(/\.astro$/i, '');
  const [main, setMain] = useState<{
    projectId: string; pageFile: string; name: string; location: SourceLocation;
  } | null>(null);

  useEffect(() => {
    if (!projectId || !pageFile || !name) {
      setMain(null);
      return;
    }
    let live = true;
    void readProjectedSourceState(projectId, pageFile).then(source => {
      if (!live) return;
      const location = source && mainUsageOf(source, name);
      setMain(location ? { projectId, pageFile, name, location } : null);
    }).catch(error => {
      if (live) setMain(null);
      console.error('[main usage] could not read page', error);
    });
    return () => { live = false; };
  }, [projectId, pageFile, name, scannedByKey]);

  if (!usage || !key || !name) return false;
  const parentKey = scannedByKey.get(key)?.parentKey;
  if (parentKey && scannedByKey.get(parentKey)?.setName === name) return true;
  return !!main && main.projectId === projectId && main.pageFile === pageFile && main.name === name
    && main.location.line === usage.line && main.location.column === usage.column;
}
