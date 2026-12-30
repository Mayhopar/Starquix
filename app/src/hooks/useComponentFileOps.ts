/**
 * Component FILE operations for the CURRENT runtime — create / rename / delete.
 *
 * The same seam as useFolderManifest: the runtime picks the URL and nothing
 * else, so the Assets panel calls one API and both runtimes get the same UX.
 * Before this existed the panel called app-rooted endpoints directly and simply
 * REFUSED for a local project (`source === 'user-project'`), which is what made
 * the two runtimes look and behave differently.
 *
 * Every call here writes the user's filesystem. Callers pair them with an undo
 * entry; delete returns the previous bytes so that undo can restore the file.
 */
import { useCallback, useMemo } from 'react';
import toast from 'react-hot-toast';
import { useLocalProjectPath } from '@/hooks/useLocalProjectPath';
import { basenameFromAstroSource, layoutAstroSource } from '@/utils/astroAssetPaths';
import type { FileReplay } from '@/context/UndoContext';
import type { DurableFileChange } from '@/services/durableEdits/types';
import { acquireStructuralWrite, releaseStructuralWrite } from '@/store/structuralWriteGuard';
import { localFetch } from '../utils/sqLocalBase';
import { acceptLayoutFileChange, acceptLayoutFileRestore, type LayoutFileSnapshot } from '@/services/durableEdits/layoutFileAcceptance';
import { invertIdentityMaps } from '@/services/durableEdits/sourceIdentity';
import { settleSourceWrites } from '@/services/durableEdits/sourceMaterialization';
import { projectIdFromPath } from '@/utils/localMode';
import type { MutationSnapshot } from '@/store/documentMutation';

/**
 * Outcome of a promote/un-promote. A refusal carries the honest reason when
 * one is known (the Assets panel shows it verbatim); `reason` is absent only
 * when the endpoint failed with nothing to report, and the caller falls back
 * to its generic copy. A success can carry a `warning` the panel shows.
 */
export type PromoteResult =
  | { ok: true; path: string; warning?: string }
  | { ok: false; reason?: string };

export interface ComponentFileOps {
  /** Create `<name>.astro`. Returns the new scanned path, or null on failure. */
  create: (name: string, astroContent: string) => Promise<string | null>;
  /** Rename in place. Returns the NEW scanned path (the folder manifest is
   *  keyed by path and must be repointed), or null on failure — a refusal
   *  (name taken, other files import it) toasts its reason. */
  rename: (componentPath: string, newName: string) => Promise<string | null>;
  /** Local main component. Keep the server's exact file changes for guarded replay. `record` puts the step on the undo
   *  stack before the rename counts as finished: a ⌘Z pressed meanwhile takes back the rename. */
  renameWithHistory: (componentPath: string, newName: string, record?: (replay: FileReplay) => void) => Promise<FileReplay | null>;
  /** Delete. Returns the previous file contents for undo, or null on failure. */
  remove: (componentPath: string) => Promise<string | null>;
  /**
   * task-207 Task 12: move a component into the sq/ folder (promote) or back
   * out. Returns `{ok:true, path}` with the NEW scanned path, or `{ok:false}`
   * with the refusal reason — the name is one of OURS (D2c), something
   * already sits at the destination, or a write failed (in which case the
   * half-landed copy is rolled back so the move is all-or-nothing).
   *
   * Moves the file inside the project's `src/components/sq/`. With no project
   * path there is nothing to move into — refused.
   */
  promote: (componentPath: string, promote: boolean) => Promise<PromoteResult>;
  /**
   * Create `<name>.astro` in the runtime's LAYOUTS root. Returns the scanned
   * path (the shape useLayoutLibrary lists), or null on failure.
   *
   * Files-truth projects accept exact file changes in their project journal;
   * the built-in library outside those projects retains its host writer.
   */
  createLayout: (name: string, astroContent: string, snapshot?: MutationSnapshot) => Promise<string | null>;
  /** Delete by NAME (both endpoints derive `<name>.astro`). Returns the previous
   *  file contents so undo can re-create it, or null on failure. */
  deleteLayout: (name: string, snapshot?: MutationSnapshot) => Promise<string | null>;
  /**
   * task-209 — the user gesture: delete a layout the project's own files
   * import, inlining its whole document into every direct importer so each one
   * keeps rendering on its own, as one accepted project file change.
   * `deleteLayout` above stays the reverse-of-create, where no importer can
   * exist yet.
   *
   * Returns every file's PREVIOUS bytes (the layout included) so one undo can
   * put the whole set back, or `null` on refusal/failure — in which case
   * nothing on disk changed.
   */
  inlineDeleteLayout: (name: string, snapshot?: MutationSnapshot) => Promise<LayoutFileSnapshot[] | null>;
  /** Accept a grouped restore, retaining inverse source identities and refusing
   * if a returned deletion snapshot no longer matches the accepted source. */
  restoreFiles: (files: LayoutFileSnapshot[], snapshot?: MutationSnapshot) => Promise<boolean>;
}

async function postJson(url: string, body: unknown, onRefused?: (reason: string) => void): Promise<Record<string, unknown> | null> {
  try {
    const init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    };
    // /__sq/local/* rides the local transport (localFetch); the
    // built-in-library routes stay on the app host.
    const resp = url.startsWith('/__sq/local/') ? await localFetch(url, init) : await fetch(url, init);
    if (!resp.ok) {
      // Only a 409's text is written for the user (ComponentFileError); other failures carry no UI copy.
      const reason = resp.status === 409 ? ((await resp.json()) as { error?: unknown }).error : null;
      if (typeof reason === 'string') onRefused?.(reason);
      return null;
    }
    return (await resp.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function renameLocal(path: string, componentPath: string, newName: string,
  onRefused: (reason: string) => void, history?: { guardedHistory: true; expectedFiles?: DurableFileChange[] },
  done?: (renamed: { path: string; files: unknown }) => void) {
  await acquireStructuralWrite(history?.expectedFiles && 'quiet'); // with them it is an undo or redo of a rename
  try {
    await settleSourceWrites(projectIdFromPath(path));
    const result = await postJson('/__sq/local/component-rename', { path, componentPath, newName, ...history }, onRefused);
    if (!result || result.success === false || typeof result.path !== 'string' || !result.path) return null;
    const renamed = { path: result.path, files: result.files };
    done?.(renamed);
    return renamed;
  } finally { releaseStructuralWrite(); }
}

function isRenameReceipt(files: unknown): files is DurableFileChange[] {
  const valid = (source: unknown) => source === null || typeof source === 'string';
  return Array.isArray(files) && files.length >= 2 && files.every(change =>
    typeof change?.file === 'string' && valid(change.beforeSource) && valid(change.afterSource));
}

export function useComponentFileOps(): ComponentFileOps {
  const localPath = useLocalProjectPath();

  const create = useCallback(async (name: string, astroContent: string) => {
    const r = localPath
      ? await postJson('/__sq/local/component-create', { path: localPath, name, astroContent })
      : await postJson('/__sq/save-component', { name, astroContent, targetDir: 'built-in' });
    if (!r) return null;
    const path = typeof r.path === 'string' ? r.path : `library/${name}.astro`;
    return path;
  }, [localPath]);

  const rename = useCallback(async (componentPath: string, newName: string) => {
    if (localPath) return (await renameLocal(localPath, componentPath, newName, toast.error))?.path ?? null;
    const r = await postJson('/__sq/rename-component', { componentPath, newName }, toast.error);
    return typeof r?.path === 'string' ? r.path : null;
  }, [localPath]);

  const renameWithHistory = useCallback(async (componentPath: string, newName: string, record?: (replay: FileReplay) => void) => {
    const oldName = basenameFromAstroSource(componentPath);
    if (!localPath || !oldName) return null;
    const history = ({ path, files }: { path: string; files: unknown }): FileReplay => {
      const replay = async (undo: boolean) => {
        // Never fall back to an unguarded inverse on an older project runtime.
        if (!isRenameReceipt(files)) throw new Error('Missing file changes for this component rename.');
        const expected = undo ? files.map(({ file, beforeSource, afterSource }) =>
          ({ file, beforeSource: afterSource, afterSource: beforeSource })) : files;
        const name = undo ? oldName : newName;
        let reason = `Could not rename to “${name}”.`;
        const moved = await renameLocal(localPath, undo ? path : componentPath, name, message => { reason = message; },
          { guardedHistory: true, expectedFiles: expected });
        if (!moved) throw new Error(reason);
      };
      return { reverse: () => replay(true), forward: () => replay(false) };
    };
    const result = await renameLocal(localPath, componentPath, newName, toast.error, { guardedHistory: true }, renamed => record?.(history(renamed)));
    return result && history(result);
  }, [localPath]);

  const remove = useCallback(async (componentPath: string) => {
    if (localPath) await settleSourceWrites(projectIdFromPath(localPath));
    const r = localPath
      ? await postJson('/__sq/local/component-delete', { path: localPath, componentPath })
      : await postJson('/__sq/delete-component', { componentPath });
    if (!r) return null;
    return typeof r.content === 'string' ? r.content : '';
  }, [localPath]);

  const promote = useCallback(async (componentPath: string, promoteIn: boolean): Promise<PromoteResult> => {
    if (!localPath) return { ok: false };
    await settleSourceWrites(projectIdFromPath(localPath));
    const r = await postJson('/__sq/local/component-promote', {
      path: localPath, componentPath, promote: promoteIn,
    });
    // The local endpoint owns its own refusal semantics (409 etc.); no reason
    // text reaches us through postJson, so the caller's generic copy applies.
    return r && typeof r.path === 'string' ? { ok: true, path: r.path } : { ok: false };
  }, [localPath]);

  const createLayout = useCallback(async (name: string, astroContent: string, snapshot?: MutationSnapshot) => {
    if (localPath) {
      try {
        await acceptLayoutFileChange(localPath, { action: 'create', name, astroContent }, snapshot);
        return `src/layouts/${name}.astro`;
      } catch { return null; }
    }
    const r = await postJson('/__sq/save-layout', { name, astroContent });
    if (!r) return null;
    return layoutAstroSource(name);
  }, [localPath]);

  const deleteLayout = useCallback(async (name: string, snapshot?: MutationSnapshot) => {
    if (localPath) {
      try {
        const accepted = await acceptLayoutFileChange(localPath, { action: 'delete', name }, snapshot);
        return accepted.files?.find(file => file.file === `src/layouts/${name}.astro`)?.beforeSource ?? null;
      } catch { return null; }
    }
    const r = await postJson('/__sq/delete-layout', { name });
    if (!r) return null;
    return typeof r.content === 'string' ? r.content : '';
  }, [localPath]);

  const inlineDeleteLayout = useCallback(async (name: string, snapshot?: MutationSnapshot) => {
    if (!localPath) return null;
    try {
      const accepted = await acceptLayoutFileChange(localPath, { action: 'inline-delete', name }, snapshot);
      return (accepted.files ?? []).flatMap(file => file.beforeSource === null ? [] : [{ file: file.file, content: file.beforeSource,
        expectedSource: file.afterSource, ...(file.identityMaps?.length ? { identityMaps: invertIdentityMaps(file.identityMaps) } : {}) }]);
    } catch { return null; }
  }, [localPath]);

  const restoreFiles = useCallback(async (files: LayoutFileSnapshot[], snapshot?: MutationSnapshot) => {
    if (!localPath || files.length === 0) return false;
    try { await acceptLayoutFileRestore(localPath, files, snapshot); return true; }
    catch { return false; }
  }, [localPath]);

  return useMemo(
    () => ({ create, rename, renameWithHistory, remove, promote, createLayout, deleteLayout, inlineDeleteLayout, restoreFiles }),
    [create, rename, renameWithHistory, remove, promote, createLayout, deleteLayout, inlineDeleteLayout, restoreFiles],
  );
}
