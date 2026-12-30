/** Lists to insert from skip a deleted component; the scan and its names still know it. */
import { beforeEach, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { markFilesTruth } from '@/utils/localMode';
import { projectComponentNames, useComponentLibrary } from '../useComponentLibrary';

vi.mock('@/hooks/useLocalProjectPath', () => ({ useLocalProjectPath: () => 'wc://browser_d' }));
const comp = (name: string, extra: object = {}) => ({ name, path: `src/components/${name}.astro`, source: 'user-project', html: '<p/>', category: '', props: [], slots: [], dependencies: [], ...extra });
let disk: unknown[];

beforeEach(() => {
  vi.restoreAllMocks();
  markFilesTruth('browser_d');
  vi.spyOn(globalThis, 'fetch').mockImplementation(async url => Response.json(String(url).includes('/__sq/local/') ? disk : []));
});

it('a marked component is only in `deleted`, and the lists keep their identity', async () => {
  disk = [comp('Card', { deleted: true }), comp('Hero')];
  const { result, rerender } = renderHook(() => useComponentLibrary());
  await waitFor(() => expect(result.current.projectState.status).toBe('ready'));
  const first = result.current;
  expect(first.userProject.map(c => c.name)).toEqual(['Hero']);
  expect(first.projectState.data!.map(c => c.name)).toEqual(['Hero']);
  expect(first.deleted.map(c => c.name)).toEqual(['Card']);
  expect(projectComponentNames('browser_d')).toEqual(['Card', 'Hero']);
  rerender();
  expect(result.current.userProject).toBe(first.userProject);
  expect(result.current.projectState).toBe(first.projectState);
  expect(result.current.deleted).toBe(first.deleted);
});

it('a project without marks: the same rows, nothing deleted', async () => {
  disk = [comp('Card'), comp('Hero')];
  const { result } = renderHook(() => useComponentLibrary());
  await waitFor(() => expect(result.current.userProject.map(c => c.name)).toEqual(['Card', 'Hero']));
  expect(result.current.projectState.data).toBe(result.current.userProject);
  expect(result.current.deleted).toEqual([]);
});
