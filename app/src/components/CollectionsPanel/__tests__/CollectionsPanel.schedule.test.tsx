/** Scheduled posts: a daily GitHub workflow that is off means no post goes live; the Content tab says so, once. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';
import * as Y from 'yjs';
import { createEditorDoc } from '@/store/createEditorDoc';

let doc: Y.Doc;
const scheduleStatus = vi.fn();
vi.mock('@/services/git/useGitClient', () => ({ useGitClient: () => ({ scheduleStatus }) }));
vi.mock('@/hooks/useContentCollections', () => ({ useContentCollections: () => ({ isLoading: false, collections: [{ name: 'blog', inferredFields: [],
  posts: [{ slug: 'later', frontmatter: { date: '2099-12-20' }, body: '', filePath: 'src/content/blog/later.mdx' }] }] }) }));
vi.mock('@/hooks/useLocalProjectPath', () => ({ useLocalProjectPath: () => '/Users/me/site' }));
vi.mock('@/store/hooks', () => ({ useYjsValue: (selector: (d: Y.Doc) => unknown) => selector(doc), useDispatch: () => vi.fn(), useEditorDoc: () => doc }));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: vi.fn(), claimSnapshot: vi.fn() }) }));
vi.mock('@/context/PostEditorContext', () => ({ usePostEditor: () => ({ openPost: vi.fn(), closePost: vi.fn(), editingPost: null }) }));
vi.mock('@/context/VariablesContext', () => ({ useVariables: () => ({ setActiveCollectionId: vi.fn() }) }));

import { CollectionsPanel } from '../CollectionsPanel';

const PAUSED = 'Scheduled posts are paused: the daily GitHub workflow is turned off.';
let n = 0;
beforeEach(() => { vi.clearAllMocks(); doc = createEditorDoc(); doc.getMap('meta').set('projectId', `schedule-${++n}`); });

describe('CollectionsPanel: scheduled posts paused', () => {
  it('a workflow turned off by a person shows the notice; the check runs once per project', async () => {
    scheduleStatus.mockResolvedValue({ state: 'disabled_manually' });
    const first = render(<CollectionsPanel />);
    expect(await first.findByText(PAUSED)).toBeTruthy();
    first.unmount();
    render(<CollectionsPanel />);
    expect(scheduleStatus).toHaveBeenCalledTimes(1);
  });

  it('an active workflow, or a failed check (offline, signed out), shows nothing', async () => {
    scheduleStatus.mockResolvedValue({ state: 'active', reenabled: true });
    const on = render(<CollectionsPanel />);
    await vi.waitFor(() => expect(scheduleStatus).toHaveBeenCalledTimes(1));
    expect(on.queryByText(PAUSED)).toBeNull();
    on.unmount();
    doc.getMap('meta').set('projectId', `schedule-${++n}`);
    scheduleStatus.mockRejectedValue(new Error('offline'));
    const off = render(<CollectionsPanel />);
    await vi.waitFor(() => expect(scheduleStatus).toHaveBeenCalledTimes(2));
    expect(off.queryByText(PAUSED)).toBeNull();
  });
});
