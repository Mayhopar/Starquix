import { inspectAcceptedProject } from '../durableEdits/acceptance';
import { instanceOverrideCapability } from '@/utils/propOverrides';
import type { PropOverrideTarget } from '../durableEdits/propOverrideCommands';
import { analyzeTag, unavailableCapabilities, type Field, type Operation, type VariantTarget } from '../../../../preview-template/src/plugins/sq-editable-capabilities.js';
import { getActiveSaveProjectId } from '../pendingProjectMutations';
import { readProjectedSourceState, withProjectedSource } from '../durableEdits/projectedSource';
import { sourceVersion } from '../durableEdits/sourceIdentity';
import { acquireStructuralWrite, releaseStructuralWrite } from '@/store/structuralWriteGuard';
import type { SourceLocation } from '@/bridge';

export const sourceOffset = (source: string, loc: Pick<SourceLocation, 'line' | 'column'>) =>
  source.split('\n').slice(0, loc.line - 1).reduce((n, line) => n + line.length + 1, 0) + loc.column - 1;

/** Read only, serialized with acceptance so projections cannot overlap. */
export async function loadSelectionCapabilities(target: { file: string; start: number; sourceVersion: string; baseClasses?: string; variant?: VariantTarget; line?: number; column?: number; instanceOverride?: PropOverrideTarget | null }) {
  const projectId = getActiveSaveProjectId();
  if (!projectId) return unavailableCapabilities('missing-node', 'No active source project.');
  await acquireStructuralWrite();
  try {
    return await inspectAcceptedProject(projectId, revision => withProjectedSource(projectId, revision, async () => {
      const source = await readProjectedSourceState(projectId, target.file);
      if (projectId !== getActiveSaveProjectId() || source === null || sourceVersion(source) !== target.sourceVersion)
        return unavailableCapabilities('stale-source', 'The source changed. Refresh the selection before editing.');
      const result = await analyzeTag(target.start < 0 && target.line && target.column ? sourceOffset(source, { line: target.line, column: target.column }) : target.start, { ...target, source });
      if (target.instanceOverride) {
        const owner = target.instanceOverride;
        if (owner.refused) return unavailableCapabilities('unowned-content', owner.refused);
        for (const kind of ['class', 'text', 'src', 'alt'] as const) result.fields[kind === 'class' ? 'classes' : kind] = instanceOverrideCapability(source, owner.element, kind);
        const lock = { writable: false as const, code: 'unowned-content' as const, reason: 'Structural edits cannot change another surface file' };
        result.operations = { insert: lock, delete: lock, move: lock, duplicate: lock, replace: lock };
      }
      return result;
    }));
  } finally { releaseStructuralWrite(); }
}

/** Called only inside existing durable preparation, after current source resolution. */
export async function assertSourceCapability(source: string, loc: SourceLocation, field: Field | Operation, baseClasses?: string) {
  const result = await analyzeTag(sourceOffset(source, loc), { file: loc.file, source, baseClasses });
  const isOperation = field in result.operations;
  const capability = isOperation ? result.operations[field as Operation] : result.fields[field as Field];
  if (capability?.writable) return;
  // Structure operations are the structural writer's call: it widens a
  // whole expression (a `{cond && <el/>}` guard or a `.map()` body) and
  // throws for anything it cannot relocate. The analyzer's operation lock
  // (`loop-structure`, `unowned-content`) is a UI-level hint, not an
  // acceptance gate — refusing here regressed wrap/unwrap/move of guarded
  // and loop-authored markup the writer has always handled.
  if (isOperation && (capability?.code === 'loop-structure' || capability?.code === 'unowned-content')) return;
  throw new Error(`Not saved. ${capability?.reason ?? 'This field has no authored owner.'}`);
}
