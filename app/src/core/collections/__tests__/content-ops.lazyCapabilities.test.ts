import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { contentOps, setLocalContentSource } from '../content-ops';

// Which of a post's keys its source lets the editor write is a patch attempt per key. Listing a blog of thousands of
// posts paid it for every post — about a minute of a frozen editor on 5,730 (2026-11-27) — though only the post editor
// asks, about the one post it opens.
const scan = vi.hoisted(() => vi.fn((_raw: string, values: Record<string, unknown>) => ('locked' in values ? ['locked'] : [])));
const localFetch = vi.hoisted(() => vi.fn());
vi.mock('@/postmodel/frontmatterCapabilities', () => ({ readOnlyFrontmatterKeys: scan }));
vi.mock('@/utils/sqLocalBase', () => ({ localFetch }));
vi.mock('@/services/durableEdits/acceptance', () => ({ inspectAcceptedProject: async (_id: string, read: (rev: number) => Promise<unknown>) => read(1) }));
vi.mock('@/services/durableEdits/projectedSource', () => ({
  withProjectedSource: async (_id: string, _rev: number, run: () => Promise<unknown>) => run(),
  projectedSourceFiles: () => [],
}));

beforeEach(() => {
  scan.mockClear();
  const files = { 'src/content/blog/a.md': '---\ntitle: A\n---\nBody', 'src/content/blog/b.md': '---\ntitle: B\nlocked: x\n---\nBody' };
  localFetch.mockReset().mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ files }) }));
  setLocalContentSource('wc://p');
});
afterEach(() => setLocalContentSource(null));

describe('a post’s read-only keys', () => {
  it('are not worked out by listing the posts — only when a post is asked for them, and then once', async () => {
    const posts = (await contentOps.fetchCollections())[0].posts;
    expect(posts.map((p) => p.slug).sort()).toEqual(['a', 'b']);
    expect(scan).not.toHaveBeenCalled();
    const b = posts.find((p) => p.slug === 'b')!;
    expect(b.readOnlyPropertyKeys).toEqual(['locked']);
    expect(b.readOnlyPropertyKeys).toEqual(['locked']);
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('a post with none has no such property to compare or copy', async () => {
    const a = (await contentOps.fetchCollections())[0].posts.find((p) => p.slug === 'a')!;
    expect(a.readOnlyPropertyKeys).toBeUndefined();
    expect(a).toEqual({ slug: 'a', frontmatter: { title: 'A' }, body: 'Body', filePath: 'src/content/blog/a.md' });
  });
});
