import { useMemo } from 'react';
import { useYjsValue } from '@/store/hooks';
import { selectProjectId } from '@/store/selectors';
import { isDesktop } from '@/services/desktopDriver';
import { isWebDemo } from '@/services/webDesktop';
import { createGitClient } from './gitClient';

/** The open project's git client on desktop (publishing lives in the desktop app); null in a browser. */
export function useGitClient() {
  const projectId = useYjsValue(selectProjectId);
  return useMemo(() => (projectId && isDesktop() && !isWebDemo() ? createGitClient(projectId) : null), [projectId]);
}
