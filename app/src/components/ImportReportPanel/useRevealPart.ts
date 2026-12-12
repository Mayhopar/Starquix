import { useCallback } from 'react';
import { normalizeLocalRoute } from '@/components/Canvas/previewSrc';
import { usePages } from '@/context/PagesContext';
import { useSelectionContext } from '@/context/SelectionContext';
import { partOf, type Part, type ReportItem } from '@/services/wpImport/report';
import { localPageId } from '@/utils/localMode';
import { onRoute, useRevealScanned } from '@/hooks/useRevealKey';

const FIND_WAIT_MS = 3_000;

/** The part's key on the canvas (the bridge's FIND_ELEMENT through the canvas frame), null when it isn't there. */
export function findOnCanvas(part: Part): Promise<string | null> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    const done = (key: string | null) => { clearTimeout(timer); window.removeEventListener('sq:find-element-result', onResult); resolve(key); };
    const onResult = (e: Event) => {
      const d = (e as CustomEvent<{ requestId?: string; key?: string | null }>).detail;
      if (d?.requestId === requestId) done(d.key ?? null); // every frame shows the same page: the first answer is the answer
    };
    const timer = setTimeout(() => done(null), FIND_WAIT_MS);
    window.addEventListener('sq:find-element-result', onResult);
    window.dispatchEvent(new CustomEvent('sq:find-element', { detail: { requestId, ...part } }));
  });
}

/** An import-report item → its page opened on the canvas and, when the copy has the part, the part selected as a Layers
 *  click selects it and brought into view. 'shown', 'page' (opened; nothing to select: a popup the copy left out) or
 *  'missing' (the part isn't on the page any more, or the page never loaded). */
export function useRevealPart(): (item: ReportItem) => Promise<'shown' | 'page' | 'missing'> {
  const { pages, activePageId, setActivePage } = usePages();
  const { select } = useSelectionContext();
  const reveal = useRevealScanned();
  return useCallback(async (item: ReportItem) => {
    const route = item.pages[0];
    if (route === undefined) return 'page'; // a page that isn't in the copy: nothing to open
    const pageId = localPageId(normalizeLocalRoute(route)); // the editor's routes have no trailing slash
    if (pageId !== activePageId && pages.some((p) => p.id === pageId)) {
      setActivePage(pageId);
      if (!(await onRoute(route))) return 'missing';
    }
    const part = partOf(item);
    if (!part) return 'page';
    const key = await findOnCanvas(part);
    if (!key) return 'missing';
    if (!(await reveal(key))) select(key); // the canvas found it before its scan reached the editor
    return 'shown';
  }, [pages, activePageId, setActivePage, select, reveal]);
}
