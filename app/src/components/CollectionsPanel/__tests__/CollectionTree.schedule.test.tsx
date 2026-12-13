/** Scheduled posts (docs/plans/2026-12-13-scheduled-posts.md Task 4): check many posts, see which are scheduled. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';
import { todayUtc } from '@/core/schedule/schedule';

const mockOpenPost = vi.fn();

vi.mock('@/core/collections/content-ops', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  contentOps: { createPost: vi.fn(), deletePost: vi.fn(), deleteCollection: vi.fn(), schedulePosts: vi.fn() },
}));
vi.mock('@/context/PostEditorContext', () => ({
  usePostEditor: () => ({ openPost: mockOpenPost, closePost: vi.fn(), editingPost: null }),
}));
vi.mock('@/store/hooks', () => ({ useDispatch: () => vi.fn(), useEditorDoc: () => ({}) }));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: vi.fn(), claimSnapshot: vi.fn() }) }));
vi.mock('@/context/VariablesContext', () => ({ useVariables: () => ({ setActiveCollectionId: vi.fn() }) }));

import { CollectionTree } from '../CollectionTree';

const post = (slug: string, date: string) => ({ slug, frontmatter: { title: slug, date }, body: '', filePath: `src/content/blog/${slug}.mdx` });
const tree = (fields = [{ id: 'f', name: 'date', type: 'date' }], posts = [post('a', '2026-01-01'), post('b', '2026-01-02'), post('c', '2026-01-03')]) =>
  render(<CollectionTree collection={{ id: 'local:blog', name: 'blog', fields, createdAt: '' } as never} diskPosts={posts as never} />);

describe('CollectionTree: scheduled posts', () => {
  beforeEach(() => vi.clearAllMocks());

  it('a click checks one post; a shift-click checks the range to it', () => {
    const { getByLabelText, getByText } = tree();
    fireEvent.click(getByLabelText('Select a.mdx'));
    expect(getByText('Schedule 1 post…')).toBeTruthy();
    fireEvent.click(getByLabelText('Select c.mdx'), { shiftKey: true });
    expect(getByText('Schedule 3 posts…')).toBeTruthy();
    expect(getByText('3 selected')).toBeTruthy();
  });

  it('Select all checks every post; Clear empties the selection', () => {
    const { getByTitle, getByText, queryByText } = tree();
    fireEvent.click(getByTitle('Select all'));
    expect(getByText('Schedule 3 posts…')).toBeTruthy();
    fireEvent.click(getByText('Clear'));
    expect(queryByText(/selected$/)).toBeNull();
  });

  it('a post dated after today shows "Scheduled · Dec 20"; a post dated today shows none', () => {
    const { getByText, queryAllByText } = tree(undefined, [post('later', '2099-12-20'), post('now', todayUtc())]);
    expect(getByText('Scheduled · Dec 20')).toBeTruthy();
    expect(queryAllByText(/^Scheduled ·/)).toHaveLength(1);
  });

  it('a collection without a date field cannot schedule', () => {
    const { getByLabelText, getByText } = tree([]);
    fireEvent.click(getByLabelText('Select a.mdx'));
    const button = getByText('Schedule 1 post…').closest('button')!;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe('Add a date field to schedule posts.');
  });

  it('a click on the title still opens the post', () => {
    const { getByText } = tree();
    fireEvent.click(getByText('b.mdx'));
    expect(mockOpenPost).toHaveBeenCalledWith('blog', 'b');
  });
});
