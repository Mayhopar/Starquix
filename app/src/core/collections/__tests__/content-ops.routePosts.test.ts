import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fetchRoutePosts, setLocalContentSource } from '../content-ops';

// The posts the Pages list unfolds under a route (growth ledger, T): the entries of the collection the route reads.
const DIR = 'wc://p';
const h = vi.hoisted(() => ({ files: {} as Record<string, string>, pages: [] as Array<Record<string, unknown>>, projected: [] as Array<{ file: string; afterSource: string | null }> }));
const localFetch = vi.hoisted(() => vi.fn());
vi.mock('@/utils/sqLocalBase', () => ({ localFetch }));
vi.mock('@/services/durableEdits/acceptance', () => ({ inspectAcceptedProject: async (_id: string, read: (rev: number) => Promise<unknown>) => read(1) }));
vi.mock('@/services/durableEdits/projectedSource', () => ({
  withProjectedSource: async (_id: string, _rev: number, run: () => Promise<unknown>) => run(),
  projectedSourceFiles: () => h.projected,
}));
const route = (name: string, collection?: string) => ({ route: name, file: `src/pages${name}.astro`, dynamic: true, ...(collection ? { collection } : {}) });

beforeEach(() => {
  h.projected = [];
  h.pages = [route('/[...slug]', 'posts')];
  h.files = { 'src/content/posts/2026/11/a.mdx': '---\ntitle: "A"\ndate: 2026-11-22T19:24:00Z\ntags: ["Essays"]\n---\n', 'src/content/posts/b.md': '---\ntitle: B\n---\n' };
  localFetch.mockReset().mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => (url.startsWith('/__sq/local/pages') ? { pages: h.pages } : { files: { ...h.files } }) }));
  setLocalContentSource(DIR);
});
afterEach(() => setLocalContentSource(null));

describe('fetchRoutePosts', () => {
  it('the entries of the collection the route reads, as a list shows them — asked without their bodies', async () => {
    expect(await fetchRoutePosts('/[...slug]')).toEqual({ collection: 'posts', posts: [
      { id: '2026/11/a', title: 'A', date: '2026-11-22T19:24:00Z', tags: ['Essays'], categories: [] }, // the date as written
      { id: 'b', title: 'B', date: null, tags: [], categories: [] },
    ] });
    expect(localFetch).toHaveBeenCalledWith(`/__sq/local/content?path=${encodeURIComponent(DIR)}&collection=posts&heads=1`);
  });

  it('a post accepted but not yet written to disk is in it; one accepted as deleted is not', async () => {
    h.projected = [{ file: 'src/content/posts/new.mdx', afterSource: '---\ntitle: New\n---\nBody' }, { file: 'src/content/posts/b.md', afterSource: null }];
    expect((await fetchRoutePosts('/[...slug]'))!.posts.map((p) => p.id)).toEqual(['2026/11/a', 'new']);
  });

  it('nothing for a route that reads no collection, the blog convention’s /<collection>/[slug], or no open project', async () => {
    h.pages = [route('/docs/[slug]'), route('/posts/[slug]', 'posts'), route('/blog/[slug]', 'posts')];
    expect(await fetchRoutePosts('/docs/[slug]')).toBeNull();
    expect(await fetchRoutePosts('/posts/[slug]')).toBeNull();
    expect((await fetchRoutePosts('/blog/[slug]'))?.posts).toHaveLength(2); // not the convention: its folder isn't its collection's name
    setLocalContentSource(null);
    expect(await fetchRoutePosts('/[...slug]')).toBeNull();
  });
});
