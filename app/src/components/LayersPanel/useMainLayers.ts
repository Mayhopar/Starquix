import { useEffect, useMemo, useState } from 'react';
import type { ScannedElement } from '@/context/SelectionContext';
import { readProjectedSourceState } from '@/services/durableEdits/projectedSource';
import { mainUsagesOf } from '@/services/durableEdits/componentPage';
import { basenameFromAstroSource } from '@/utils/astroAssetPaths';
import { isComponentFile, isComponentPageFile } from '@/utils/componentPages';

const NONE: ReadonlySet<string> = new Set();

/**
 * Layer keys of the main components a component page holds. Every other placed
 * component, there and on site pages, is an instance (Figma: ❖ and ◇).
 */
export function useMainLayers(
  projectId: string | null | undefined, pageFile: string | null, scannedElements: readonly ScannedElement[],
): ReadonlySet<string> {
  // The first copy of each component in the file: only it can be the main (mainUsageOf).
  const first = useMemo(() => {
    const out = new Map<string, ScannedElement>();
    if (!isComponentPageFile(pageFile)) return out;
    const before = (a: ScannedElement, b: ScannedElement) => a.usageLocation!.line - b.usageLocation!.line || a.usageLocation!.column - b.usageLocation!.column;
    for (const el of scannedElements) {
      const file = el.sourceLocation?.file;
      if (el.usageLocation?.file !== pageFile || !isComponentFile(file)) continue;
      const name = basenameFromAstroSource(file!)!;
      const known = out.get(name);
      if (!known || before(el, known) < 0) out.set(name, el); // scan order: a component's root comes before its layers
    }
    return out;
  }, [pageFile, scannedElements]);

  // Read again only when a component changes place in the file (as useVariantNames does).
  const places = [...first].map(([name, el]) => `${name}@${el.usageLocation!.line}:${el.usageLocation!.column}`).join('|');
  const [instancesOnly, setInstancesOnly] = useState(''); // names, as text: the same answer renders nothing again
  useEffect(() => {
    if (!projectId || !pageFile || !places) return;
    let live = true;
    const names = places.split('|').map(place => place.split('@')[0]);
    void readProjectedSourceState(projectId, pageFile).then(source => {
      const mains = mainUsagesOf(source ?? '', names);
      if (live) setInstancesOnly(names.filter(name => !mains.has(name)).join('|'));
    }).catch(error => console.error('[main layers] could not read the page', error));
    return () => { live = false; };
  }, [projectId, pageFile, places]);

  // A component not read yet was made a moment ago: its first copy is the main.
  return useMemo(() => {
    const others = instancesOnly.split('|');
    return first.size ? new Set([...first].filter(([name]) => !others.includes(name)).map(([, el]) => el.key)) : NONE;
  }, [first, instancesOnly]);
}
