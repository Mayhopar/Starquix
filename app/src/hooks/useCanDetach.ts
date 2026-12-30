import { useEffect, useState } from 'react';
import type { WrapNode } from '@/components/Editor/localStructuralOps';
import { canBecomePlain } from '@/services/durableEdits/detachInstance';

/**
 * Can at least one of these mains and instances become plain layers? Behind every menu, and the same planner as the
 * gesture. Asked again after each scan; false until the first answer for these layers. `keys`: those the cheap first
 * question (`instanceActions`) let through, none for no question.
 */
export function useCanDetach(
  projectId: string | null | undefined, keys: readonly string[], scannedByKey: ReadonlyMap<string, WrapNode>, pageFile: string | null,
): boolean {
  const asked = JSON.stringify([pageFile, ...keys]);
  const [answer, setAnswer] = useState<string | null>(null); // the question that was answered with yes

  useEffect(() => {
    const [file, ...layers] = JSON.parse(asked) as [string | null, ...string[]];
    if (!projectId || !file || !layers.length) { setAnswer(null); return; }
    let live = true;
    void (async () => {
      let can = false;
      // One yes is enough: of many selected, most are never planned.
      for (const key of layers) {
        can = await canBecomePlain(projectId, key, scannedByKey, file).catch(error => { console.error('[detach] could not ask the planner', error); return false; });
        if (can || !live) break;
      }
      if (live) setAnswer(can ? asked : null);
    })();
    return () => { live = false; };
  }, [projectId, asked, scannedByKey]);

  return keys.length > 0 && answer === asked;
}
