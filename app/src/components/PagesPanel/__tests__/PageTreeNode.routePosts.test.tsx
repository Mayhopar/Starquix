/**
 * A big blog's posts in the Pages list (growth ledger, T): a rest route fed by a collection keeps its row, and every
 * entry unfolds under it — grouped by date (year → month), or by tags / categories, a group's rows only while it is open.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { PageData } from '@/store/types';
import type { ListedPost } from '@/utils/groupPosts';

const post = (id: string, title: string, date: string | null, tags: string[] = []): ListedPost => ({ id, title, date, tags, categories: [] });
const h = vi.hoisted(() => ({
  setActivePage: vi.fn(), toggleExpanded: vi.fn(), ensureLocalPage: vi.fn((_doc: unknown, path: string) => path.slice(1).replace(/\//g, '-')), openPost: vi.fn(),
  route: null as null | { collection: string; posts: unknown[]; loading: boolean },
  activePageId: 'index',
}));
vi.mock('@/context/PagesContext', () => ({
  usePages: () => ({ activePageId: h.activePageId, expandedIds: new Set<string>(['slug']), pages: [], setActivePage: h.setActivePage, toggleExpanded: h.toggleExpanded,
    expandPages: vi.fn(), renamePage: vi.fn(), deletePage: vi.fn(), setHomePage: vi.fn() }),
}));
vi.mock('@/context/PostEditorContext', () => ({ usePostEditor: () => ({ clearPreviewPost: vi.fn(), previewPost: null, openPost: h.openPost }) }));
vi.mock('@/hooks/useContentCollections', () => ({ useContentCollections: () => ({ collections: [] }) }));
vi.mock('@/hooks/useRoutePosts', () => ({ useRoutePosts: (route: string) => (route.includes('[') ? h.route : null) }));
vi.mock('@/store/hooks', () => ({ useYjsValue: () => [], useEditorDoc: () => ({}), useProjectId: () => 'p1' }));
vi.mock('@/store/selectors', () => ({ selectIsPostPage: () => false, selectPageBlogCollectionIds: () => [], selectIsPageRowVisible: () => true }));
vi.mock('@/store/collectionSelectors', () => ({ selectContentCollections: () => [] }));
vi.mock('@/store/useProjectSync', () => ({ ensureLocalPage: h.ensureLocalPage }));
vi.mock('@/hooks/useGoToPost', () => ({ useGoToPost: () => vi.fn() }));
vi.mock('@/ai/AIContext', () => ({ useAI: () => ({ activeKeys: [], recentlyTouchedKeys: [] }) }));
vi.mock('@/assets/icons', async (orig) => Object.fromEntries(Object.keys(await orig<Record<string, unknown>>()).map((k) => [k, () => null])));
vi.mock('@/components/ui', async (orig) => ({ ...(await orig<Record<string, unknown>>()),
  useTreeNodeDnd: () => ({ setNodeRef: () => {}, attributes: {}, listeners: {}, isDragging: false, dropZone: null }) }));

import { PageTreeNode } from '../PageTreeNode';

const route: PageData = { id: 'slug', name: '/[...slug]', rootElementIds: [], children: [] } as PageData;
const renderRoute = () => render(<PageTreeNode page={route} depth={0} index={0} siblingIds={['slug']} parentId={null} />);
const rows = () => screen.queryAllByTestId('route-post').map((r) => r.textContent);
const groups = () => screen.queryAllByTestId('route-group').map((r) => r.textContent);

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  h.setActivePage.mockClear(); h.toggleExpanded.mockClear(); h.ensureLocalPage.mockClear(); h.openPost.mockClear();
  h.activePageId = 'index';
  h.route = { collection: 'posts', loading: false, posts: [post('2026/11/a', 'Alpha', '2026-11-22T10:00:00Z', ['Essays']), post('2026/11/b', 'Bravo', '2026-11-01T10:00:00Z'),
    post('2026/03/c', 'Charlie', '2026-03-24T10:00:00Z', ['Essays', 'Travel']), post('2002/06/d', 'Delta', '2002-06-29T10:00:00Z', ['Travel'])] };
});

describe('Pages panel — a collection route’s posts, grouped', () => {
  it('by date: years with their counts; a year’s months and a month’s posts only once opened', () => {
    renderRoute();
    expect(groups()).toEqual(['20263', '20021']);
    expect(rows()).toEqual([]);
    fireEvent.click(screen.getByText('2026'));
    expect(groups()).toEqual(['20263', 'November2', 'March1', '20021']);
    fireEvent.click(screen.getByText('November'));
    expect(rows()).toEqual(['Alpha', 'Bravo']);
    fireEvent.click(screen.getByText('2026')); // closed again: its rows are gone
    expect(rows()).toEqual([]);
  });

  it('a click on a post shows its page (made for it then); a double click opens it for editing', () => {
    renderRoute();
    fireEvent.click(screen.getByText('2026'));
    fireEvent.click(screen.getByText('March'));
    fireEvent.click(screen.getByText('Charlie'));
    expect(h.ensureLocalPage).toHaveBeenCalledWith(expect.anything(), '/2026/03/c');
    expect(h.setActivePage).toHaveBeenCalledWith('2026-03-c');
    fireEvent.doubleClick(screen.getByText('Charlie'));
    expect(h.openPost).toHaveBeenCalledWith('posts', '2026/03/c');
  });

  it('a click on the route’s own row opens and closes it: it has no page of its own to show', () => {
    renderRoute();
    fireEvent.click(screen.getByTestId('page-item'));
    expect(h.toggleExpanded).toHaveBeenCalledWith('slug');
    expect(h.setActivePage).not.toHaveBeenCalled();
  });

  it('what was open is open again when the panel comes back (a switch of tabs unmounts it)', () => {
    const first = renderRoute();
    fireEvent.click(screen.getByText('2026'));
    expect(groups()).toContain('November2');
    first.unmount();
    renderRoute();
    expect(groups()).toContain('November2');
  });

  it('a route with a plain parameter (/[slug]: a site’s posts at /<post-name>) addresses a post the same way', () => {
    h.route = { collection: 'posts', loading: false, posts: [post('hello', 'Hello', '2026-03-24T10:00:00Z')] };
    render(<PageTreeNode page={{ ...route, name: '/[slug]' }} depth={0} index={0} siblingIds={['slug']} parentId={null} />);
    fireEvent.click(screen.getByText('2026'));
    fireEvent.click(screen.getByText('March'));
    fireEvent.click(screen.getByText('Hello'));
    expect(h.ensureLocalPage).toHaveBeenCalledWith(expect.anything(), '/hello');
  });

  it('the row’s menu groups them by tags instead — then years and months — and remembers it', () => {
    const { unmount } = renderRoute();
    fireEvent.contextMenu(screen.getByTestId('page-item'));
    expect(screen.queryByText('Group by categories')).toBeNull(); // no post has categories
    fireEvent.click(screen.getByText('Group by tags'));
    expect(groups()).toEqual(['Essays2', 'Travel2', 'No tags1']);
    fireEvent.click(screen.getByText('Travel'));
    expect(groups()).toEqual(['Essays2', 'Travel2', '20261', '20021', 'No tags1']);
    unmount();
    renderRoute();
    expect(groups()).toEqual(['Essays2', 'Travel2', '20261', '20021', 'No tags1']); // by tags still, Travel still open
  });

  it('while the posts are being read the row can be opened, and shows placeholders; with none it has nothing to open', () => {
    h.route = { collection: 'posts', posts: [], loading: true };
    const { unmount } = renderRoute();
    expect(screen.getByRole('status', { name: 'Loading posts' })).toBeTruthy();
    unmount();
    h.route = { collection: 'posts', posts: [], loading: false };
    renderRoute();
    expect(screen.queryByRole('status')).toBeNull();
    expect(groups()).toEqual([]);
  });
});
