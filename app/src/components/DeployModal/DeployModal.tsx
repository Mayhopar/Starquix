// src/components/DeployModal/DeployModal.tsx
/**
 * The Publish window (desktop, docs/plans/2026-10-20-publish-sheet-design.md S3/S4, drawn as the owner's Figma —
 * docs/plans/2026-10-21-publish-figma-ledger.md; the owner's drawing, 2026-11-29): one sheet (PublishFlow) — two layers, Push to
 * GitHub and Deploy to <host>, each with its items under its row (their accounts among them: Log in / Log out), one footer. Versions is its own window
 * (VersionPanel.VersionsWindow); a notice's "Open Versions" swaps them.
 */
import { awaitProjectFiles } from '@/services/durableEdits/sourceMaterialization';
import { useCallback } from 'react';
import { GitError, type GitClient } from '@/services/git/gitClient';
import { PublishFlow } from './PublishFlow';
import { Window } from './publishParts';
import headerImage from '@/assets/images/windows/publish.webp';
import { assertPublishable } from '@/export/filesTruthZip';
import { selectProjectId } from '@/store/selectors';
import type * as Y from 'yjs';
import { deploymentFailureCopy, type DeployFailureStage } from '@/export/operationFailure';
import { InstanceOverlayExportError, instanceOverlayCopy, type BlockedEdit } from '@/export/instanceOverlayGuard';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  doc: Y.Doc;
  projectName: string;
  client: GitClient;
  /** Swaps this window for Versions (merges, branches). */
  onOpenVersions: () => void;
  /** Selects an edit the files can't carry, on its page (this window has closed). */
  onShowEdit: (edit: BlockedEdit) => void;
}

export function DeployModal({ isOpen, onClose, doc, projectName, client, onOpenVersions, onShowEdit }: Props) {
  /** Publish to Cloudflare builds the folder on disk in main: drain the journal, then the Export guard
   *  (docs/plans/2026-10-16-cloudflare-one-click-design.md, ledger 38). A refusal carries the deploy path's curated copy. */
  const cloudflareCheck = useCallback(async () => {
    const projectId = selectProjectId(doc) ?? '';
    let stage: DeployFailureStage = 'files';
    try {
      await awaitProjectFiles(projectId);
      stage = 'prepare';
      await assertPublishable(projectId, doc);
    } catch (err) {
      if (err instanceof InstanceOverlayExportError) {
        const copy = instanceOverlayCopy(err.edits, 'publish');
        throw new GitError('refused', copy.title, { detail: copy.detail, action: { label: 'Show me', onClick: () => { onClose(); onShowEdit(err.edits[0]); } } });
      }
      const copy = deploymentFailureCopy(stage);
      throw new GitError('refused', copy.title, { detail: copy.detail });
    }
  }, [doc, onClose, onShowEdit]);

  return (
    <Window isOpen={isOpen} onClose={onClose} title="Publish" closeButton image={headerImage} imagePosition="center 60%">{/* owner 2026-11-30: ✕ top right, no Cancel */}
      <PublishFlow client={client} projectName={projectName} check={cloudflareCheck} onOpenVersions={onOpenVersions} active={isOpen} />
    </Window>
  );
}
