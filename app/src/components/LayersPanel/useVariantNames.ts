import { useEffect, useMemo, useState } from 'react';
import type { ScannedElement } from '@/context/SelectionContext';
import { readProjectedSourceState } from '@/services/durableEdits/projectedSource';
import { variantRootNames } from '@/services/durableEdits/componentSet';

const KEY = /^(.+\.astro):(\d+):(\d+)/;

/**
 * Layer key → variant name, for every layer of a component with variants that
 * sits directly in its section. A single component in a section has no entry.
 * The name is read from the set's file: a variant's root layer is
 * the element its `{variant === 'Name' && …}` branch opens with.
 */
export function useVariantNames(
  projectId: string | null | undefined,
  scannedElements: readonly ScannedElement[],
  scannedByKey: ReadonlyMap<string, ScannedElement>,
): Map<string, string> {
  const roots = useMemo(
    () => scannedElements.filter(el => !!el.parentKey && !!scannedByKey.get(el.parentKey)?.setName).map(el => el.key).join('|'),
    [scannedElements, scannedByKey],
  );
  const [sources, setSources] = useState<Record<string, string>>({});
  // shortcut: re-reads only when the variant layers change place in the file; a rename that keeps every line needs its own trigger.
  useEffect(() => {
    if (!projectId || !roots) return;
    let live = true;
    const files = [...new Set(roots.split('|').map(key => key.match(KEY)?.[1]).filter((f): f is string => !!f))];
    void Promise.all(files.map(async file => [file, (await readProjectedSourceState(projectId, file)) ?? ''] as const))
      .then(read => { if (live) setSources(Object.fromEntries(read)); })
      .catch(error => console.error('[variants] could not read a set file', error));
    return () => { live = false; };
  }, [projectId, roots]);
  return useMemo(() => {
    const out = new Map<string, string>();
    if (!roots) return out;
    const namesByFile = new Map<string, Map<string, string>>();
    for (const key of roots.split('|')) {
      const m = key.match(KEY);
      if (!m) continue;
      if (!namesByFile.has(m[1])) namesByFile.set(m[1], variantRootNames(sources[m[1]] ?? ''));
      // A file with no variants is a single component in its section: no entry, it shows its own name.
      const names = namesByFile.get(m[1])!;
      if (names.size) out.set(key, names.get(`${m[2]}:${m[3]}`) ?? 'Variant');
    }
    return out;
  }, [roots, sources]);
}
