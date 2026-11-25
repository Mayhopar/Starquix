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

  it('later pages skip clicks probed on earlier ones; the report goes in with the project', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    vi.mocked(importFilesTruthProject).mockClear();
    const urls = ['https://ex.com/', ...[1, 2, 3].map((i) => `https://ex.com/p${i}/`)];
    const capture = vi.fn(async (url: string, _options?: { skip?: string[]; still?: boolean }) => {
      await new Promise((r) => setTimeout(r, url === urls[0] ? 0 : 10)); // the home page finishes first
      const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'button', children: ['Menu'] }]);
      return { ...ir, url, findings: [{ kind: 'click', node: 1, sig: 'S', ...(url === urls[0] ? { probed: true, changed: 2 } : { probed: false }) }] };
    });
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { discover: vi.fn(async () => urls), capture,
      assets: vi.fn(async () => []), fonts: vi.fn(async () => ({ css: '', files: [] })) } };
    await importFromUrl('https://ex.com/', 'Ex');
    expect(capture.mock.calls.map(([, o]) => o?.skip)).toEqual([[], [], [], ['S']]);
    const [, , metadata] = vi.mocked(importFilesTruthProject).mock.calls[0];
    expect(metadata?.map((e) => e.path)).toEqual(['.starquix/import-report.json']);
    const report = JSON.parse(new TextDecoder().decode(metadata![0].content));
    expect(report.items).toEqual([{ kind: 'click', what: 'button "Menu"', part: { tag: 'button', name: 'Menu', size: 4 }, detail: {}, pages: ['/', '/p1/', '/p2/', '/p3/'] }]);
  });

  it('waits still (what moves by itself) on top-level pages and the first 3 of each URL group', async () => {
    const urls = ['https://ex.com/', 'https://ex.com/about/', ...'abcde'.split('').map((s) => `https://ex.com/posts/${s}/`)];
    const capture = vi.fn(async (url: string, _options?: { skip?: string[]; still?: boolean }) =>
      ({ ...makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: [url] }]), url }));
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { discover: vi.fn(async () => urls), capture,
      assets: vi.fn(async () => []), fonts: vi.fn(async () => ({ css: '', files: [] })) } };
    await importFromUrl('https://ex.com/', 'Ex');
    expect(capture.mock.calls.map(([url, o]) => `${new URL(url).pathname} ${o?.still}`)).toEqual(['/ true', '/about/ true',
      '/posts/a/ true', '/posts/b/ true', '/posts/c/ true', '/posts/d/ false', '/posts/e/ false']);
  });

  it('captures 3 pages at once and keeps the sitemap order', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    vi.mocked(importFilesTruthProject).mockClear();
    const urls = ['https://ex.com/', ...[1, 2, 3, 4].map((i) => `https://ex.com/p${i}/`)];
    let inFlight = 0;
    let most = 0;
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: {
      discover: vi.fn(async () => urls),
      capture: vi.fn(async (url: string) => {
        inFlight++; most = Math.max(most, inFlight);
        await new Promise((r) => setTimeout(r, url.endsWith('p1/') ? 30 : 5)); // p1 finishes last
        inFlight--;
        return { ...makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: [url] }]), url };
      }),
      assets: vi.fn(async () => []),
      fonts: vi.fn(async () => ({ css: '', files: [] })),
    } };
    const progress = vi.fn();
    await importFromUrl('https://ex.com/', 'Ex', progress);
    expect(most).toBe(3);
    expect(progress.mock.calls.at(-1)).toEqual([5, 5]);
    const paths = vi.mocked(importFilesTruthProject).mock.calls[0][0].map((e) => e.path).filter((p) => p.startsWith('src/pages/'));
    expect(paths).toEqual(['src/pages/index.astro', 'src/pages/p1/index.astro', 'src/pages/p2/index.astro', 'src/pages/p3/index.astro', 'src/pages/p4/index.astro']);
  });

  it('fonts come from every page that draws with a family no earlier page did', async () => {
    const families: Record<string, string[]> = { 'https://ex.com/': ['A'], 'https://ex.com/p1/': ['A'], 'https://ex.com/p2/': ['A', 'Icons'] };
    const fonts = vi.fn(async () => ({ css: '', files: [] }));
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: {
      discover: vi.fn(async () => Object.keys(families)),
      capture: vi.fn(async (url: string) => {
        const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: [url] }]);
        return { ...ir, url, fontSources: { ...ir.fontSources, pageUrl: url, families: families[url] } };
      }),
      assets: vi.fn(async () => []),
      fonts,
    } };
    await importFromUrl('https://ex.com/', 'Ex');
    expect(fonts.mock.calls[0][0].map((f: { pageUrl: string }) => f.pageUrl)).toEqual(['https://ex.com/', 'https://ex.com/p2/']);
  });

  it('needs the desktop app', async () => {
    await expect(importFromUrl('https://ex.com/', 'Ex')).rejects.toThrow('Website import needs the Starquix desktop app.');
  });

  it('accepts a bare domain', () => {
    expect(normalizeSiteUrl(' ex.com ')).toBe('https://ex.com/');
  });
});
