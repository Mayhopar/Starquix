// Thin orchestration the keyboard hook calls: copy / cut / paste / duplicate.
// All deps injected — testable without React. Runtime routing:
//   local (files-truth) → pasteEnvelopeIntoLocal (real file writes)
//   everything else     → pasteEnvelopeIntoDoc (ONE PASTE_ELEMENTS dispatch)
import * as Y from 'yjs';
import type { ScannedElement } from '@/context/SelectionContext';
import type { EditorCommand } from '@/store/types';
import { pruneDescendants } from '@/store/multiSelect';
import type { MultiSelectionEntry } from '@/context/SelectionContext';
import { deleteEntries } from '@/hooks/keyboardShortcutsHelpers';
import { isSourceKeyedElementKey } from '@/components/Editor/localStructuralOps';
import type { PushStructuralUndo } from '@/store/structuralUndo';
import { isLocalProjectId } from '@/utils/localMode';
import { captureSelection } from './capture';
import { decodeEnvelopeHtml, encodeEnvelopeHtml, envelopePayload, type ClipboardEnvelope } from './envelope';
import { readRootSources, SOURCE } from './rootSource';
import { writeClipboardHtml, readClipboardHtml } from './systemClipboard';
import { pasteEnvelopeIntoDoc } from './pasteDoc';
import { pasteEnvelopeIntoLocal } from './pasteLocal';
import { getSelectionEpoch } from '@/utils/localPendingSelection';

export interface ClipboardActionDeps {
  doc: Y.Doc;
  entries: MultiSelectionEntry[];
  scannedByKey: Map<string, ScannedElement>;
  scannedElements: ScannedElement[];
  pageId: string;
  projectId: string;
  selectedElementId: string | null;
  selectedKey: string | null;
  pageFile: string | null;
  dispatch: import('@/store/durableDispatch').EditorDispatch;
  takeSnapshot: () => void;
  claimSnapshot?: () => import('@/store/documentMutation').MutationSnapshot | undefined;
  clearSelection: () => void;
  pushStructuralUndo: PushStructuralUndo;
  /** Local-runtime group delete (deleteLocalElementGroup bound by the hook —
   *  injected to avoid a hook↔service import cycle). `keepComponents`: a main
   *  component that goes does not take its component along. */
  deleteLocalGroup: (members: MultiSelectionEntry[], opts?: { keepComponents?: boolean }) => Promise<void>;
  toast?: (msg: string) => void;
}

const isLocalRuntime = (projectId: string): boolean =>
  isLocalProjectId(projectId);

const prune = (deps: ClipboardActionDeps): MultiSelectionEntry[] =>
  pruneDescendants(deps.entries, (k) => deps.scannedByKey.get(k)?.parentKey);

/** The last copy, when it knows more than the clipboard may carry (rootSource.ts). A paste uses it only while
 *  the clipboard holds that copy. */
let lastCopy: { payload: string | null; env: ClipboardEnvelope } | null = null;

const capture = (deps: ClipboardActionDeps) => captureSelection(prune(deps), {
  doc: deps.doc,
  scannedByKey: deps.scannedByKey,
  toast: deps.toast,
  readSources: isLocalRuntime(deps.projectId) ? keys => readRootSources(keys, deps.projectId, deps.pageFile, deps.scannedByKey) : undefined,
});

async function routePaste(env: ClipboardEnvelope, deps: ClipboardActionDeps, duplicate: boolean, selectionEpoch: number): Promise<void> {
  if (isLocalRuntime(deps.projectId)) {
    if (!deps.pageFile) {
      deps.toast?.('This page has no source file yet — structural edits need a real page file');
      return;
    }
    await pasteEnvelopeIntoLocal(env, {
      scannedElements: deps.scannedElements,
      scannedByKey: deps.scannedByKey,
      selectedKey: deps.selectedKey,
      pageFile: deps.pageFile,
      pushUndo: deps.pushStructuralUndo,
      toast: deps.toast,
      duplicateOf: duplicate ? deps.selectedKey : null,
      selectionEpoch,
    });
    return;
  }
  await pasteEnvelopeIntoDoc(env, {
    doc: deps.doc,
    pageId: deps.pageId,
    targetProjectId: deps.projectId,
    selectedElementId: deps.selectedElementId,
    dispatch: deps.dispatch,
    takeSnapshot: deps.takeSnapshot,
    toast: deps.toast,
  });
}

/** The copy still being made: a paste pressed right after it waits, it never pastes what was there before. */
let copying: Promise<unknown> = Promise.resolve();

export function copySelection(deps: ClipboardActionDeps): Promise<boolean> {
  const copy = writeCopy(deps);
  copying = copy.catch(() => {});
  return copy;
}

async function writeCopy(deps: ClipboardActionDeps): Promise<boolean> {
  const env = await capture(deps);
  if (!env) return false;
  const label = `Starquix: ${env.roots.map((r) => r.label).join(', ')}`;
  const html = encodeEnvelopeHtml(env);
  const ok = await writeClipboardHtml(html, label);
  if (ok) {
    lastCopy = env.roots.some(r => r[SOURCE]) ? { payload: envelopePayload(html), env } : null;
    const n = env.roots.length;
    deps.toast?.(`Copied ${n} element${n === 1 ? '' : 's'}`);
  }
  return ok;
}

export async function cutSelection(deps: ClipboardActionDeps): Promise<void> {
  const ok = await copySelection(deps);
  if (!ok) return;
  const survivors = prune(deps);
  if (isLocalRuntime(deps.projectId) && survivors.some((s) => isSourceKeyedElementKey(s.key))) {
    await deps.deleteLocalGroup(survivors, { keepComponents: true });
    return;
  }
  deps.takeSnapshot();
  await deleteEntries(survivors, deps);
  deps.clearSelection();
}

export async function pasteClipboard(deps: ClipboardActionDeps): Promise<void> {
  const selectionEpoch = getSelectionEpoch(); // the keypress: reading the clipboard is async
  await copying;
  const html = await readClipboardHtml();
  if (html === null) {
    deps.toast?.('Nothing to paste');
    return;
  }
  if (!html.includes('data-sq-clipboard')) return; // foreign clipboard content — not ours, stay silent
  const env = lastCopy?.payload && lastCopy.payload === envelopePayload(html) && lastCopy.env.sourceProjectId === deps.projectId
    ? lastCopy.env : decodeEnvelopeHtml(html);
  if (!env) {
    deps.toast?.("Can't paste — copied with an older Starquix version");
    return;
  }
  await routePaste(env, deps, false, selectionEpoch);
}

export async function duplicateSelection(deps: ClipboardActionDeps): Promise<void> {
  const selectionEpoch = getSelectionEpoch(); // the keypress: reading the copy takes a bridge round trip
  const env = await capture(deps);
  if (!env) return;
  await routePaste(env, deps, true, selectionEpoch);
}
