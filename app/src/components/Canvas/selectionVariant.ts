/**
 * Selection outline color variant for a selected key.
 *
 * Rendered instance DOM never carries the bare Yjs id — addKeysToMarkup keys
 * every tag as `${elementId}:tag-N` — so a selected key that misses the
 * elements map is classified by its OWNING entry. Only real component markers
 * (isComponentYjsEntry) get the cyan component accent; plain created sections
 * (add_page_content: type 'frame' + staticMarkup, no componentType) select
 * blue like any regular element.
 */
import type * as Y from 'yjs';
import { parseKey } from '@/store/types';
import { isComponentYjsEntry } from '@/store/masterEntity';
import { viewedComponentRootName } from '@/components/LayersPanel/resolveLabel';
import type { SelectionVariant } from './SelectionOverlay';

export function selectionVariantForKey(
  doc: Y.Doc,
  selectedKey: string | null,
): SelectionVariant {
  if (!selectedKey) return 'normal';
  const elements = doc.getMap('elements');
  const yEl = elements.get(selectedKey) as Y.Map<unknown> | undefined;
  if (!yEl) {
    const parsed = parseKey(selectedKey);
    const owner =
      parsed?.type === 'instance-child'
        ? (elements.get(parsed.instanceId) as Y.Map<unknown> | undefined)
        : undefined;
    // Unknown owner keeps the old cyan fallback (component internals).
    return !owner || isComponentYjsEntry(owner) ? 'component' : 'normal';
  }
  const slotType = yEl.get('slotType') as string | undefined;
  if (slotType === 'blog') return 'blog';
  if (slotType) return 'slot';
  const type = yEl.get('type') as string | undefined;
  if (type === 'component' || type === 'instance') return 'component';
  return 'normal';
}

/** The canvas selection colour of an element: a `<slot>` tag paints as a slot (no Yjs entry), anything
 *  else by its key (selectionVariantForKey). ONE rule for the primary's overlay and every
 *  multi-selection outline (owner 2026-11-17: a member never wears a colour its own selection lacks).
 *  In a project a layer written in the open file is an ordinary one, as in the Layers list (owner 2026-12-29: a
 *  detached container is not purple). Purple stay a set's frame, the component in its own view, and all that a
 *  component draws. */
export function selectionVariantOf(
  keyVariant: SelectionVariant, key: string,
  layer: { tagName: string; parentKey?: string | null; setName?: string } | undefined, openFile: string | null,
): SelectionVariant {
  if (layer?.tagName === 'slot') return 'slot';
  const parsed = keyVariant === 'component' ? parseKey(key) : null;
  const isOwn = parsed?.type === 'source' && parsed.file === openFile && !layer?.setName && !viewedComponentRootName(key, layer?.parentKey, openFile);
  return isOwn ? 'normal' : keyVariant;
}
