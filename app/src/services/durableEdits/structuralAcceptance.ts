import type * as Y from 'yjs';
import { getActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { captureLocalWriteOrigin, isForeignStructuralWrite, type LocalWriteOrigin } from '@/utils/localWriteScope';
import type { StructuralOp } from '@/store/structuralUndo';
import { structuralFile } from './structuralTransform';
import { acceptFileChanges, finishAcceptedFiles } from './fileAcceptance';
import { prepareSourceGesture } from './sourceGesture';

/** Source-only edits use the same project acceptance lane as document edits. */
/** `origin`: the surface the gesture was made on, when it waited for its write
 *  turn while the user moved on (default: the current surface). */
/** `operations` as a function: planned inside the slot, where the source includes every edit made before. */
export async function acceptStructuralOperations(operations: StructuralOp[] | (() => Promise<StructuralOp[]>), options: { doc?: Y.Doc; masterWrite?: boolean; origin?: LocalWriteOrigin; validateFiles?: (files: readonly import('./types').DurableFileChange[]) => Promise<void> } = {}) {
  const projectId = options.doc?.getMap('meta').get('projectId') as string | undefined ?? getActiveSaveProjectId();
  if (!projectId) throw new Error('Project storage is not ready');
  const origin = options.origin ?? captureLocalWriteOrigin();
  const plan = typeof operations === 'function' ? operations : null;
  const listed = typeof operations === 'function' ? [] : structuredClone(operations);
  if (!options.masterWrite && listed.some(op => isForeignStructuralWrite(origin, structuralFile(op)))) {
    throw new Error('Structural edits cannot change another surface file');
  }
  const results: Array<Record<string, unknown>> = [];
  // Only the explicitly requested import files gain project-wide scope;
  // the gesture cannot reuse this authorization for element transforms.
  const masterImportFiles = options.masterWrite ? listed.filter(op => op.kind === 'import').map(structuralFile) : [];
  const gesture = prepareSourceGesture(projectId, masterImportFiles, origin);
    const accepted = await acceptFileChanges(`wc://${projectId}`, async () => {
      for (const op of plan ? await plan() : listed) {
        if (op.kind === 'insert' || op.kind === 'remove') op.loc = await gesture.resolve(op.loc);
        else if (op.kind === 'move') { op.from = await gesture.resolve(op.from); op.to = await gesture.resolve(op.to); }
        results.push(await gesture.apply(op));
      }
      return [...gesture.files.values()];
    }, options.doc, undefined, undefined, { validateFiles: options.validateFiles,
      shifts: plan || listed.some(op => ['insert', 'append-page', 'remove'].includes(op.kind)) ? 'gesture' : undefined });
    for (const result of results) result.sourceFiles = accepted.files;
    void finishAcceptedFiles(accepted);
    return results;
}
