/** Scheduled posts (docs/plans/2026-12-13-scheduled-posts.md Task 4): Finder selection, right-click "Schedule…", the clock. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';
import { todayUtc } from '@/core/schedule/schedule';

const mockOpenPost = vi.fn();
let editing: { collection: string; slug: string } | null = null;

vi.mock('@/core/collections/content-ops', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  contentOps: { createPost: vi.fn(), deletePost: vi.fn(), deleteCollection: vi.fn() },
}));
vi.mock('@/context/PostEditorContext', () => ({
  usePostEditor: () => ({ openPost: mockOpenPost, closePost: vi.fn(), editingPost: editing }),
}));
vi.mock('@/store/hooks', () => ({ useDispatch: () => vi.fn(), useEditorDoc: () => ({}) }));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: vi.fn(), claimSnapshot: vi.fn() }) }));
vi.mock('@/context/VariablesContext', () => ({ useVariables: () => ({ setActiveCollectionId: vi.fn() }) }));
// The window itself is ScheduleDialog.test: here, which posts it opens for.
vi.mock('../ScheduleDialog', () => ({ ScheduleDialog: ({ posts }: { posts: Array<{ slug: string }> }) => <div role="dialog">{posts.map((p) => p.slug).join(',')}</div> }));

import { CollectionTree } from '../CollectionTree';

const post = (slug: string, date: string) => ({ slug, frontmatter: { title: slug, date }, body: '', filePath: `src/content/blog/${slug}.mdx` });
const POSTS = ['a', 'b', 'c', 'd'].map((s, i) => post(s, `2026-01-0${i + 1}`));
const tree = (fields = [{ id: 'f', name: 'date', type: 'date' }], posts = POSTS) =>
  render(<CollectionTree collection={{ id: 'local:blog', name: 'blog', fields, createdAt: '' } as never} diskPosts={posts as never} />);
/** Right-click a post, pick "Schedule…": the slugs the window opens for. */
const schedule = (view: ReturnType<typeof tree>, file: string) => {
  fireEvent.contextMenu(view.getByText(file));
  fireEvent.click(view.getByText('Schedule…'));
  return view.getByRole('dialog').textContent;
};

describe('CollectionTree: scheduled posts', () => {
  beforeEach(() => { vi.clearAllMocks(); editing = null; });

  it('a plain click opens the post, as before', () => {
    const view = tree();
    fireEvent.click(view.getByText('b.mdx'));
    expect(mockOpenPost).toHaveBeenCalledWith('blog', 'b');
  });

  it('⌘-click toggles posts without opening them; Schedule… acts on the selection', () => {
    const view = tree();
    fireEvent.click(view.getByText('a.mdx'), { metaKey: true });
    fireEvent.click(view.getByText('c.mdx'), { metaKey: true });
    fireEvent.click(view.getByText('d.mdx'), { metaKey: true });
    fireEvent.click(view.getByText('d.mdx'), { metaKey: true }); // toggled off again
    expect(mockOpenPost).not.toHaveBeenCalled();
    expect(schedule(view, 'c.mdx')).toBe('a,c');
  });

  it('shift-click adds the range from the last clicked post, the open post included', () => {
    editing = { collection: 'blog', slug: 'a' };
    const view = tree();
    fireEvent.click(view.getByText('c.mdx'), { shiftKey: true });
    expect(mockOpenPost).not.toHaveBeenCalled();
    expect(schedule(view, 'b.mdx')).toBe('a,b,c');
  });

  it('Schedule… on a post outside the selection opens for that post alone', () => {
    const view = tree();
    fireEvent.click(view.getByText('a.mdx'), { metaKey: true });
    fireEvent.click(view.getByText('b.mdx'), { metaKey: true });
    expect(schedule(view, 'd.mdx')).toBe('d');
  });

  it('Select all selects every post', () => {
    const view = tree();
    fireEvent.click(view.getByTitle('Select all'));
    expect(schedule(view, 'a.mdx')).toBe('a,b,c,d');
  });

  it('a collection without a date field cannot schedule', () => {
    const view = tree([]);
    fireEvent.contextMenu(view.getByText('a.mdx'));
    const item = view.getByText('Schedule…').closest('[title]');
    expect(item?.getAttribute('title')).toBe('Add a date field to schedule posts.');
    fireEvent.click(view.getByText('Schedule…'));
    expect(view.queryByRole('dialog')).toBeNull();
  });

  it('a post dated after today shows a clock, "Goes live Dec 20"; a post dated today keeps the page icon', async () => {
    const view = tree(undefined, [post('later', '2099-12-20'), post('now', todayUtc())]);
    const clocks = view.container.querySelectorAll('[data-sq-icon="clock"]');
    expect(clocks).toHaveLength(1);
    expect(view.container.querySelectorAll('[data-sq-icon="page"]')).toHaveLength(1);
    fireEvent.mouseEnter(clocks[0].parentElement!);
    expect((await view.findByRole('tooltip')).textContent).toBe('Goes live Dec 20');
    expect(view.queryByText(/^Scheduled ·/)).toBeNull();
  });
});
