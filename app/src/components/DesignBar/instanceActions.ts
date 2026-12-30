/**
 * Which menu items a selected layer gets as an instance of a component: the one
 * rule behind every menu. Pure: from the layer, the open file, whether it is the
 * main, and the deleted components.
 */
import type * as Y from 'yjs';
import type { WrapNode } from '@/components/Editor/localStructuralOps';
import { canDetachInstance } from '@/services/durableEdits/detachInstance';
import { localOverridesForPlacement, type LocalMasterOverride } from '@/store/localMasterOverrides';
import { parseKey } from '@/store/types';
import { isComponentPageFile } from '@/utils/componentPages';
import { SQ_SYSTEM_DIR } from '@/utils/systemComponents';
import { isPlacementRoot } from './placementRoot';

export interface InstanceActions {
  /** "Restore component" stands in the place of "Go to main component". null: neither. */
  goTo: 'main' | 'restore' | null;
  /** Push changes and Reset all changes: on site pages. On a component page editing a copy edits the component. */
  edits: boolean;
  /** May it be detached? The planner has the last word (useCanDetach). */
  detach: boolean;
}

export interface InstanceActionsInput {
  key: string | null;
  scannedByKey: ReadonlyMap<string, WrapNode>;
  /** The file whose layers are on screen. */
  pageFile: string | null;
  /** Is the layer its component's main? null: not known yet. */
  isMain: boolean | null;
  deletedPaths: readonly string[];
}

const LIBRARY = /^src\/(components|layouts)\//;
/** On a component page and in the component's own view an edit is an edit of the component. */
const editsComponent = (pageFile: string | null) => isComponentPageFile(pageFile) || LIBRARY.test(pageFile ?? '');

/** null: the layer is no instance, or nothing can be done with it as one. */
export function instanceActions({ key, scannedByKey, pageFile, isMain, deletedPaths }: InstanceActionsInput): InstanceActions | null {
  const parsed = key && isPlacementRoot(key, scannedByKey) ? parseKey(key) : null;
  if (parsed?.type !== 'source' || parsed.file === pageFile) return null;
  const { file } = parsed;
  const inLibrary = LIBRARY.test(file);
  const goTo = deletedPaths.includes(file) ? 'restore' : inLibrary && !isMain ? 'main' : null;
  const edits = inLibrary && !editsComponent(pageFile);
  const detach = isMain === false && canDetachInstance(key, scannedByKey, pageFile);
  return goTo || edits || detach ? { goTo, edits, detach } : null;
}

export interface LayerReset { label: 'Reset text' | 'Reset style' | 'Reset image'; entries: LocalMasterOverride[] }
const RESETS = [['Reset text', 'text'], ['Reset style', 'classes'], ['Reset image', 'image']] as const;

/**
 * What can be taken back on one layer of an instance, per kind. In a list one tag
 * draws every copy, so the changes are those of all copies of the layer. None where
 * an edit is an edit of the component: on a component page and in its own view.
 */
export function layerResets(doc: Y.Doc, key: string, pageFile: string | null): LayerReset[] {
  const layer = parseKey(key);
  if (layer?.type !== 'source' || !pageFile || layer.file === pageFile || layer.file.startsWith(SQ_SYSTEM_DIR)
    || editsComponent(pageFile)) return [];
  const changes = localOverridesForPlacement(doc, layer.file, layer.placement).filter(change => {
    const at = parseKey(change.key);
    return at?.type === 'source' && at.line === layer.line && at.col === layer.col;
  });
  return RESETS.map(([label, kind]) => ({ label, entries: changes.filter(change => change.kind === kind) })).filter(reset => reset.entries.length > 0);
}
