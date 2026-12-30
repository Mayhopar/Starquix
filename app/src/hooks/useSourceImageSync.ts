/**
 * Source-image attribute sync.
 *
 * Observes the `sourceImageAttributes` Yjs map, posts
 * SYNC_IMAGE_ATTR_TO_IFRAME messages, and writes each change that no accepted
 * edit wrote already through ViteImageWriter immediately (durable acceptance). Write-only sink.
 *
 * Extracted from ClassStoreContext.tsx 2026-05-22 (task-014).
 */

import { useEffect, useRef } from 'react';
import * as Y from 'yjs';
import { viteImageWriter } from '@/services/ViteImageWriter';
import { registeredSourceLocation, currentScannedSourceLocation } from '@/utils/sourceLocationKey';
import type { SourceLocation } from '@/bridge';
import { isLocalProjectId } from '@/utils/localMode';
import { isPublishedUnshown } from '@/utils/propOverrides';
import { requestImageAttrRestore } from '@/components/Canvas/restoreOverrides';
import { isImageBookkeepingField, isSourceOwnedImageValue, noteFromFiles, forgetImageFromFiles, HYDRATE_ORIGIN } from '@/store/sourceOverrideEntries';

import { overrideWritten } from '@/services/durableEdits/propOverrideCommands';
import { allowsCrossFileOverrideWrite, captureLocalWriteOrigin, isCrossFileAtOrigin, type LocalWriteOrigin } from '@/utils/localWriteScope';
import { parseKey } from '@/store/types';
import { getActiveSaveProjectId } from '@/services/pendingProjectMutations';

type AttrMap = Map<string, string>;

interface PendingImage { key: string; sourceLocation: SourceLocation; attribute: string; value: string; origin: LocalWriteOrigin; restored: boolean }
// A project queue outlives its disposable doc/hook while a refused edit remains.
const queues = new Map<string | Y.Doc, ReturnType<typeof createImageQueue>>();
function createImageQueue(projectId: string | null, queueKey: string | Y.Doc) {
  const dirty = new Map<string, PendingImage>();
  let inFlight: Promise<void> | null = null;
  let mounts = 0;
  let doc: Y.Doc | null = null; // the live doc: a retained edit outlives the one it was made in
  const entryOf = (edit: PendingImage) => {
    const entry = doc?.getMap<Y.Map<unknown>>('sourceImageAttributes').get(edit.key);
    return entry?.get(edit.attribute) === edit.value ? entry : undefined;
  };
  const cleanup = () => { if (!mounts && !dirty.size && !inFlight) queues.delete(queueKey); };
  // Every edit dispatches at once: the local writer accepts it durably before
  // resolving. A refusal keeps the edit here and the next edit/mount retries it.
  const flush = (): Promise<void> => {
    if (inFlight) return inFlight;
    const drain = async () => {
      while (dirty.size) {
        if (projectId !== null && getActiveSaveProjectId() !== projectId) throw new Error('Image destination project is not active');
        const results = await Promise.allSettled([...dirty].map(async ([id, edit]) => {
          try {
            if (!(projectId && isLocalProjectId(projectId)) && !viteImageWriter.isAvailable()) throw new Error('Image writer is not ready');
            const ok = await viteImageWriter.writeImageUpdate(edit.sourceLocation, edit.attribute as 'src' | 'alt' | 'loading', edit.value, false, edit.origin, true, edit.key);
            if (!ok) throw new Error('Image source write was refused');
          } catch (error) {
            // Undo restores the files mark with its value; without the write the files do not carry it.
            // A mark restored from storage never waited for this write: a refusal at boot says nothing about it.
            if (!edit.restored) forgetImageFromFiles(entryOf(edit), edit.attribute);
            throw error;
          }
          if (dirty.get(id) !== edit) return;
          dirty.delete(id);
          if (!entryOf(edit)) return;
          // From a component view (an undo there) the write reaches the component, not the page that passes this copy's value.
          const at = parseKey(edit.key), file = edit.sourceLocation.file;
          const reachedPage = isCrossFileAtOrigin(edit.origin, file) && !allowsCrossFileOverrideWrite(edit.origin, file);
          if (at?.type !== 'source' || !at.placement || reachedPage) noteFromFiles(doc!, 'sourceImageAttributes', edit.key, edit.attribute);
          else if (!edit.restored) forgetImageFromFiles(entryOf(edit), edit.attribute);
        }));
        const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (failed) throw failed.reason;
      }
    };
    inFlight = drain().then(() => { inFlight = null; cleanup(); }, error => { inFlight = null; console.error('[image source]', error); throw error; });
    return inFlight;
  };
  return {
    mount() {
      mounts++;
      if (dirty.size) void flush().catch(() => {});
      return () => { mounts--; cleanup(); };
    },
    attach(live: Y.Doc) { doc = live; },
    markDirty(key: string, sourceLocation: SourceLocation, attribute: string, value: string, initial: boolean) {
      const id = `${key}:${attribute}`;
      // Hydrating a replacement doc is not a new gesture. Keep retained intent.
      if (initial && dirty.has(id)) return;
      dirty.set(id, { key, sourceLocation: { ...sourceLocation }, attribute, value, origin: captureLocalWriteOrigin(), restored: initial });
      void flush().catch(() => {});
    },
  };
}

export function useSourceImageSync(
  doc: Y.Doc,
  isUndoingOrRedoing: () => boolean,
  projectId: string | null = getActiveSaveProjectId(),
): void {
  const prevAttributesRef = useRef<Map<string, AttrMap>>(new Map());
  const prevOwnedAttributesRef = useRef<Map<string, Set<string>>>(new Map());
  const queueKey = projectId ?? doc;
  const queueRef = useRef<{ key: string | Y.Doc; queue: ReturnType<typeof createImageQueue> } | null>(null);
  if (queueRef.current?.key !== queueKey) {
    const queue = queues.get(queueKey) ?? createImageQueue(projectId, queueKey);
    queues.set(queueKey, queue);
    queueRef.current = { key: queueKey, queue };
  }
  const queue = queueRef.current.queue;
  useEffect(() => queue.mount(), [queue]);

  useEffect(() => {
    queue.attach(doc);
    const sourceImageAttributes = doc.getMap('sourceImageAttributes');
    let initial = true;

    /** An instance picture on a page: its accepted edit, undo or redo wrote the prop. Written once more from here,
     *  it could land after the user's next step. */
    const carried = (key: string, location: SourceLocation, attribute: string, value: string) => {
      if (attribute !== 'src' && attribute !== 'alt') return false;
      const origin = captureLocalWriteOrigin();
      if (!isCrossFileAtOrigin(origin, location.file) || allowsCrossFileOverrideWrite(origin, location.file)) return false;
      return isUndoingOrRedoing() || (projectId !== null && overrideWritten(projectId, attribute, key, value));
    };

    const sync = (_events?: unknown, tr?: Y.Transaction) => {
      // A scan seed or a cache restore is not a gesture — painting it is enough.
      const hydrating = tr?.origin === HYDRATE_ORIGIN;
      const current = new Map<string, AttrMap>();
      const owned = new Map<string, Set<string>>();

      sourceImageAttributes.forEach((yAttrs, key) => {
        const attrs = yAttrs as Y.Map<unknown>;
        const attrMap: AttrMap = new Map();
        attrs.forEach((value, attrKey) => {
          if (isImageBookkeepingField(attrKey)) return; // anchors, not attributes
          if (typeof value === 'string') attrMap.set(attrKey, value);
        });
        if (attrMap.size > 0) current.set(key, attrMap);
        owned.set(key, new Set([...attrMap].filter(([attribute, value]) => isSourceOwnedImageValue(attrs, attribute, value)).map(([attribute]) => attribute)));
      });

      const prev = prevAttributesRef.current;

      current.forEach((attrMap, key) => {
        if (isPublishedUnshown(key)) return;
        // A coordinate key is only an index. A NEW gesture names the element
        // of the current admitted scan; a registration retained on the same key
        // (e.g. a class edit made when another element sat there) projects to
        // THAT element — desktop 2026-10-04: an upload landed on the <a> that
        // occupied the img's coordinate before a reorder, or failed 'Source
        // element has been deleted' after duplicate/delete/undo/redo. Hydration
        // and undo/redo replay keep the registered identity.
        const sourceLocation = (!initial && !isUndoingOrRedoing()
          ? currentScannedSourceLocation(projectId ?? (doc.getMap('meta').get('projectId') as string | undefined), key)
          : undefined) ?? registeredSourceLocation(doc, key, 'sourceImageAttributes');
        if (!sourceLocation) return;

        const prevMap = prev.get(key);

        attrMap.forEach((value, attribute) => {
          if (prevMap?.get(attribute) === value) return;

          // Owned carriers are transient live feedback, never a reload overlay.
          if (initial && owned.get(key)?.has(attribute)) return;
          window.postMessage(
            {
              type: 'SYNC_IMAGE_ATTR_TO_IFRAME',
              payload: { key, attribute, value },
            },
            '*'
          );

          // The accepted file command already owns this exact value, including
          // snapshot replay. Keep preview publication, but never accept it twice.
          const replayingOwnedValue = isUndoingOrRedoing() && prevOwnedAttributesRef.current.get(key)?.has(attribute);
          if (!owned.get(key)?.has(attribute) && !replayingOwnedValue && !hydrating && !carried(key, sourceLocation, attribute, value)) {
            queue.markDirty(key, sourceLocation, attribute, value, initial);
          }
        });
      });

      // task-151: an entry the undo REMOVED means "put the image back the way
      // the source renders it". Nothing used to fire here — the key simply
      // vanished from `current` — so the canvas kept the discarded src until a
      // full preview reload. The value cannot come from the parent: the scan
      // payload reports boundAssetPath and (since task-186 FIX-2) the src value
      // alone — never alt/loading — so the answer is the baseline the bridge
      // captured before it applied the first override (bridge
      // handleRestoreOriginalImageAttributes).
      if (isUndoingOrRedoing()) {
        // The page prop of an instance picture is the undo step's own (store/durableDispatch.ts): a second write
        // here could only guess what to take off, and took the card's title along with its description.
        prev.forEach((attrMap, key) => {
          if (!current.has(key) && !isPublishedUnshown(key)) requestImageAttrRestore({ key, attributes: Array.from(attrMap.keys()) });
        });
      }

      prevAttributesRef.current = current;
      prevOwnedAttributesRef.current = owned;
      initial = false;
    };

    sync();
    sourceImageAttributes.observeDeep(sync);

    return () => {
      sourceImageAttributes.unobserveDeep(sync);
    };
  }, [doc, queue, isUndoingOrRedoing]);

}
