import { describe, it, expect, vi, afterEach } from 'vitest';
import { importFromUrl, normalizeSiteUrl } from '../importFromUrl';
import { makeIr } from './fixtures';

vi.mock('@/services/projectImport/createFilesTruthProject', async (original) => ({
  ...(await original<typeof import('@/services/projectImport/createFilesTruthProject')>()),
  importFilesTruthProject: vi.fn(async () => ({ projectId: 'browser_w', fileCount: 1, skipped: 0 })),
}));

afterEach(() => { delete (globalThis as { sqDesktop?: unknown }).sqDesktop; });

describe('importFromUrl', () => {
  it('captures every page it can, skips the ones it cannot, then imports', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: {
      discover: vi.fn(async () => ['https://ex.com/', 'https://ex.com/broken/']),
      capture: vi.fn(async (url: string) => {
        if (url.includes('broken')) throw new Error('boom');
        return makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: ['Hi'] }]);
      }),
      assets: vi.fn(async () => []),
      fonts: vi.fn(async () => ({ css: '', files: [] })),
    } };
    const progress = vi.fn();
    await expect(importFromUrl('https://ex.com/', 'Ex', progress)).resolves.toMatchObject({ projectId: 'browser_w' });
    expect(progress.mock.calls).toEqual([[0, 2], [1, 2], [2, 2]]);
    const [entries, name] = vi.mocked(importFilesTruthProject).mock.calls[0];
    expect(name).toBe('Ex');
    expect(entries.map((e) => e.path)).toContain('src/pages/index.astro');
  });

  it('needs the desktop app', async () => {
    await expect(importFromUrl('https://ex.com/', 'Ex')).rejects.toThrow('Website import needs the Starquix desktop app.');
  });

  it('accepts a bare domain', () => {
    expect(normalizeSiteUrl(' ex.com ')).toBe('https://ex.com/');
  });
});
