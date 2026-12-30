import { useEffect, useRef } from 'react';
import { useComponentLibrary } from '@/hooks/useComponentLibrary';
import { useLocalProjectPath } from '@/hooks/useLocalProjectPath';
import { cleanUpDeletedComponents } from '@/services/durableEdits/deleteComponents';
import { projectIdFromPath } from '@/utils/localMode';

/** Once per open: deleted components nothing uses any more go. What the user deletes after that stays until the next open, for undo. */
export function DeletedComponentsCleanup() {
  const projectPath = useLocalProjectPath();
  const { projectState, deleted } = useComponentLibrary();
  const done = useRef<string | null>(null);
  useEffect(() => {
    const projectId = projectIdFromPath(projectPath);
    if (!projectPath || !projectId || projectState.status !== 'ready' || done.current === projectPath) return;
    done.current = projectPath;
    if (deleted.length) void cleanUpDeletedComponents({ projectId, projectPath, marked: deleted.map(c => c.path) });
  }, [projectPath, projectState.status, deleted]);
  return null;
}
