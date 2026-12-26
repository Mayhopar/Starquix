import { useEffect } from 'react';
import { isDesktop } from '@/services/desktopDriver';
import { isLocalProjectId } from '@/utils/localMode';
import { isRepoMode } from '@/services/repoMode';
import { readLocalFileOrNull, rewriteLocalFile } from '@/utils/localElementSource';

/** Writes AGENTS.md and CLAUDE.md once when a desktop project opens. Not in a user's own repo (repoMode.ts): their
 *  agent files are theirs. */
export function useAgentFiles(projectId: string | null | undefined): void {
  useEffect(() => {
    if (!projectId || !isDesktop() || isRepoMode() || !isLocalProjectId(projectId)) return;
    // Loaded on demand: the tool registry behind it stays out of AIContext's import graph in the browser and in tests.
    void import('./ensureAgentFiles').then(({ ensureAgentFiles }) => ensureAgentFiles({
      read: readLocalFileOrNull,
      write: (f, t) => rewriteLocalFile(f, () => t).then(() => {}),
    })).catch((e) => console.warn('[agent files]', e));
  }, [projectId]);
}
