import type { IssueCopy } from '@/utils/operationIssue';
import { InstanceOverlayExportError, instanceOverlayCopy } from './instanceOverlayGuard';

export type DeployFailureStage = 'files' | 'prepare' | 'build' | 'upload';
const deploymentFailures: Record<DeployFailureStage, IssueCopy> = {
  files: { title: 'Deployment could not start because a change has not reached the project files yet.', detail: 'No deployment was sent. Wait for the preview to catch up, then try again.' },
  prepare: { title: 'The project files could not be prepared for deployment.', detail: 'No deployment was sent. The project remains open.' },
  build: { title: 'The project could not be built for deployment.', detail: 'No deployment was sent. Check that the project can build before trying again.' },
  upload: { title: 'Deployment has not been confirmed.', detail: 'Check your provider’s deployments before trying again to avoid creating a duplicate.' },
};
export function deploymentFailureCopy(stage: DeployFailureStage): IssueCopy {
  return deploymentFailures[stage];
}

export class ExportActionError extends Error {
  constructor(readonly stage: 'files' | 'archive', readonly cause: unknown) {
    super(cause instanceof InstanceOverlayExportError ? cause.message : stage === 'files'
      ? 'Export could not start because a change has not reached the project files yet.'
      : 'The project archive could not be prepared.');
    this.name = 'ExportActionError';
  }
}
export function exportFailureMessage(error: unknown): string {
  const overlay = error instanceof ExportActionError ? error.cause : error;
  if (overlay instanceof InstanceOverlayExportError) { const c = instanceOverlayCopy(overlay.edits, 'export'); return `${c.title} ${c.detail}`; }
  return error instanceof ExportActionError
    ? error.stage === 'files'
      ? 'Export could not start because a change has not reached the project files yet.'
      : 'The project archive could not be prepared.'
    : 'The project could not be exported.';
}
