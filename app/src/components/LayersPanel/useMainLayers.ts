import { useEffect, useMemo, useState } from 'react';
import type { ScannedElement } from '@/context/SelectionContext';
import { readProjectedSourceState } from '@/services/durableEdits/projectedSource';
import { mainUsagesOf } from '@/services/durableEdits/componentPage';
import { importTargets } from '@/services/durableEdits/templateScope';
import { isComponentFile, isComponentPageFile } from '@/utils/componentPages';

const NONE: ReadonlySet<string> = new Set();
const placeOf = (loc: { line: number; column: number }) => `${loc.line}:${loc.column}`;

/** Which of each component's copies is its main, by the file the page imports: its number, or -1 for none. */
function mainNumbers(source: string, pageFile: string, copies: ReadonlyArray<readonly [file: string, places: string[]]>): Array<[string, number]> {
  const targets = importTargets(source, pageFile);
  const mains = new Map([...mainUsagesOf(source, targets.keys())].map(([name, loc]) => [targets.get(name), placeOf(loc)]));
  // A main the canvas shows at an older place is taken for the first copy.
  return copies.map(([file, places]) => [file, mains.has(file) ? Math.max(0, places.indexOf(mains.get(file)!)) : -1]);
}

/**
 * Layer keys of the main components a component page holds. Every other placed
 * component, there and on site pages, is an instance (Figma: ❖ and ◇).
 */
export function useMainLayers(
  projectId: string | null | undefined, pageFile: string | null, scannedElements: readonly ScannedElement[],
): ReadonlySet<string> {
  // The copies of each component, in the order of the file.
  const copies = useMemo(() => {
    const out = new Map<string, ScannedElement[]>();
    if (!isComponentPageFile(pageFile)) return out;
    for (const el of scannedElements) {
      const file = el.sourceLocation?.file;
      if (el.usageLocation?.file !== pageFile || !isComponentFile(file)) continue;
      const known = out.get(file!) ?? [];
      // Scan order: a component's root comes before its layers.
      if (!known.some(other => placeOf(other.usageLocation!) === placeOf(el.usageLocation!))) out.set(file!, [...known, el]);
    }
    for (const placed of out.values()) placed.sort((a, b) => a.usageLocation!.line - b.usageLocation!.line || a.usageLocation!.column - b.usageLocation!.column);
    return out;
  }, [pageFile, scannedElements]);

  // Read again only when a component changes place in the file (as useVariantNames does).
  const places = JSON.stringify([...copies].map(([file, placed]) => [file, placed.map(el => placeOf(el.usageLocation!))]));
  const [numbers, setNumbers] = useState('[]'); // as text: the same answer renders nothing again
  useEffect(() => {
    if (!projectId || !pageFile || places === '[]') return;
    let live = true;
    void readProjectedSourceState(projectId, pageFile).then(source => {
      if (live) setNumbers(JSON.stringify(mainNumbers(source ?? '', pageFile, JSON.parse(places))));
    }).catch(error => console.error('[main layers] could not read the page', error));
    return () => { live = false; };
  }, [projectId, pageFile, places]);

  // A component not read yet was made a moment ago: its first copy is the main.
  return useMemo(() => {
    if (!copies.size) return NONE;
    const main = new Map<string, number>(JSON.parse(numbers));
    return new Set([...copies].flatMap(([file, placed]) => placed[main.get(file) ?? 0]?.key ?? []));
  }, [copies, numbers]);
}
