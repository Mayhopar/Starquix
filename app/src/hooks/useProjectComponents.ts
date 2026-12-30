import { useMemo } from 'react';
import type { ScannedComponent } from './useComponentLibrary';

const NONE: ScannedComponent[] = [];

/**
 * Every component of the project, deleted ones too: for what a page holds, which
 * may be a deleted one. Never for a list to insert from: that is `userProject`.
 */
export function useProjectComponents({ userProject, deleted = NONE }: { userProject: ScannedComponent[]; deleted?: ScannedComponent[] }): ScannedComponent[] {
  return useMemo(() => [...userProject, ...deleted], [userProject, deleted]);
}
