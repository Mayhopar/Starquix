import { describe, it, expect, vi, afterEach } from 'vitest';
import { importFailure, importFromUrl, normalizeSiteUrl, progressLabel } from '../importFromUrl';
import type { WpIr } from '../types';
import { makeIr } from './fixtures';

vi.mock('@/services/projectImport/createFilesTruthProject', async (original) => ({
  ...(await original<typeof import('@/services/projectImport/createFilesTruthProject')>()),
  importFilesTruthProject: vi.fn(async () => ({ projectId: 'browser_w', fileCount: 1, skipped: 0 })),
}));

afterEach(() => { delete (globalThis as { sqDesktop?: unknown }).sqDesktop; });
/** What discovery returns: each page with its sitemap type (none here unless given). */
const found = (urls: string[], type: (url: string) => string | null = () => null, capped = false, sitemap = true) => ({ pages: urls.map((url) => ({ url, type: type(url) })), capped, sitemap });

describe('importFailure (what the window says)', () => {
  it.each([
    ["Error invoking remote method 'sq:wp-discover': Error: net::ERR_NAME_NOT_RESOLVED", 'No site answers at this address. Check the spelling.'],
    ['net::ERR_INTERNET_DISCONNECTED', 'You seem to be offline. Check the connection, then try again.'],
    ["Error invoking remote method 'sq:wp-capture': Error: Timed out", 'The site didn’t answer in time. Try again in a moment.'],
    ['No page of this site could be captured.', 'No page of this site could be captured.'],
  ])('%s', (message, detail) => {
    expect(importFailure(new Error(message))).toEqual({ title: 'Could not import this website', detail });
  });
});

describe('importFromUrl', () => {
  it('captures every page it can, skips the ones it cannot, then imports', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: {
      discover: vi.fn(async () => found(['https://ex.com/', 'https://ex.com/broken/'])),
      capture: vi.fn(async (url: string) => {
        if (url.includes('broken')) throw new Error('boom');
        return makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: ['Hi'] }]);
      }),
      assets: vi.fn(async () => []),
      fonts: vi.fn(async () => ({ css: '', files: [] })),
    } };
    const progress = vi.fn();
    await expect(importFromUrl('https://ex.com/', 'Ex', { onProgress: progress })).resolves.toMatchObject({ projectId: 'browser_w' });
    // It says what it is doing (growth ledger, H4): finding pages, each capture, the downloads, the build.
    expect(progress.mock.calls.map(([p]) => p)).toEqual([{ phase: 'finding' }, { phase: 'capturing', done: 0, total: 2 }, { phase: 'capturing', done: 1, total: 2 },
      { phase: 'capturing', done: 2, total: 2 }, { phase: 'downloading', total: 1 }, { phase: 'building' }]);
    expect(progress.mock.calls.map(([p]) => progressLabel(p))).toEqual(['Finding pages…', 'Capturing 0 of 2…', 'Capturing 1 of 2…', 'Capturing 2 of 2…', 'Downloading 1 file…', 'Building the project…']);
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
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { discover: vi.fn(async () => found(urls)), capture,
      assets: vi.fn(async () => []), fonts: vi.fn(async () => ({ css: '', files: [] })) } };
    await importFromUrl('https://ex.com/', 'Ex');
    expect(capture.mock.calls.map(([, o]) => o?.skip)).toEqual([[], ['S'], ['S'], ['S']]); // the first page goes alone (it sets the site's breakpoints)
    const [, , metadata] = vi.mocked(importFilesTruthProject).mock.calls[0];
    expect(metadata?.map((e) => e.path)).toEqual(['.starquix/import-report.json']);
    const report = JSON.parse(new TextDecoder().decode(metadata![0].content));
    expect(report.items).toEqual([{ kind: 'click', what: 'button "Menu"', part: { tag: 'button', name: 'Menu', size: 4 }, detail: {}, pages: ['/', '/p1/', '/p2/', '/p3/'] }]);
  });

  it('waits still (what moves by itself) on top-level pages and the first 3 of each URL group', async () => {
    const urls = ['https://ex.com/', 'https://ex.com/about/', ...'abcde'.split('').map((s) => `https://ex.com/posts/${s}/`)];
    const capture = vi.fn(async (url: string, _options?: { skip?: string[]; still?: boolean }) =>
      ({ ...makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: [url] }]), url }));
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { discover: vi.fn(async () => found(urls)), capture,
      assets: vi.fn(async () => []), fonts: vi.fn(async () => ({ css: '', files: [] })) } };
    await importFromUrl('https://ex.com/', 'Ex');
    expect(capture.mock.calls.map(([url, o]) => `${new URL(url).pathname} ${o?.still}`)).toEqual(['/ true', '/about/ true',
      '/posts/a/ true', '/posts/b/ true', '/posts/c/ true', '/posts/d/ false', '/posts/e/ false']);
  });

  it('a sitemap type is one group whatever its URLs: flat posts wait still on the first 3 only, and become a collection', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    vi.mocked(importFilesTruthProject).mockClear();
    const urls = ['https://ex.com/', 'https://ex.com/about/', ...'abcde'.split('').map((s) => `https://ex.com/post-${s}/`)];
    const capture = vi.fn(async (url: string, _options?: { skip?: string[]; still?: boolean }) =>
      ({ ...makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: [url] }]), url }));
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { discover: vi.fn(async () => found(urls, (u) => (u.includes('post-') ? 'post' : 'page'))), capture,
      assets: vi.fn(async () => []), fonts: vi.fn(async () => ({ css: '', files: [] })) } };
    await importFromUrl('https://ex.com/', 'Ex');
    expect(capture.mock.calls.map(([url, o]) => `${new URL(url).pathname} ${o?.still}`)).toEqual(['/ true', '/about/ true',
      '/post-a/ true', '/post-b/ true', '/post-c/ true', '/post-d/ false', '/post-e/ false']);
    const [entries, , metadata] = vi.mocked(importFilesTruthProject).mock.calls[0];
    expect(entries.map((e) => e.path)).toEqual(expect.arrayContaining(['src/content/posts/post-a.mdx', 'src/pages/[slug].astro']));
    expect(JSON.parse(new TextDecoder().decode(metadata![0].content)).groups).toEqual([null, null, ...Array(5).fill('type:post')]);
  });

  it('what was lost on the way is in the report: a page the site refused, more pages than the import takes, files past the limit', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    vi.mocked(importFilesTruthProject).mockClear();
    const urls = ['https://ex.com/', 'https://ex.com/gone/'];
    const assets = vi.fn(async (wanted: string[]) => wanted.map((url) => ({ url, bytes: url.includes('big') ? null : new Uint8Array([1]), ...(url.includes('big') ? { why: 'large' } : {}) })));
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { discover: vi.fn(async () => found(urls, () => null, true)),
      capture: vi.fn(async (url: string) => {
        if (url.includes('gone')) throw new Error("Error invoking remote method 'sq:wp-capture': Error: HTTP 404"); // as it crosses from the desktop side
        return { ...makeIr([{ tag: 'body', children: [1, 2] }, { tag: 'img', attrs: { src: 'https://ex.com/a.png' } }, { tag: 'video', attrs: { src: 'https://ex.com/big.mp4' } }]), url,
          assets: ['https://ex.com/a.png', 'https://ex.com/big.mp4'] };
      }), assets, fonts: vi.fn(async () => ({ css: '', files: [] })) } };
    await importFromUrl('https://ex.com/', 'Ex');
    const report = JSON.parse(new TextDecoder().decode(vi.mocked(importFilesTruthProject).mock.calls[0][2]![0].content));
    expect(report.items.map((i: { kind: string; what: string; detail: { why?: string } }) => [i.kind, i.what, i.detail.why])).toEqual([
      ['page', '/gone/', 'HTTP 404'], ['page', 'More pages', 'cap 2'], ['file', '1 file over 25 MB', 'large']]);
  });

  // Growth ledger, M: a big site says what it found and takes what the user leaves ticked.
  it('a site of more than 20 pages asks which groups to take: “Pages” first, then each type or folder; the home page always comes; what was left out is in the report', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    vi.mocked(importFilesTruthProject).mockClear();
    const blog = Array.from({ length: 15 }, (_, i) => `https://ex.com/blog/p${i}/`), shop = Array.from({ length: 6 }, (_, i) => `https://ex.com/s${i}/`);
    const capture = vi.fn(async (url: string) => ({ ...makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: ['Hi'] }]), url }));
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { discover: vi.fn(async () => found(['https://ex.com/', 'https://ex.com/about/', ...blog, ...shop], (u) => (shop.includes(u) ? 'product' : null))),
      capture, assets: vi.fn(async () => []), fonts: vi.fn(async () => ({ css: '', files: [] })) } };
    const choose = vi.fn(async () => ['url:blog']);
    const progress = vi.fn();
    await importFromUrl('https://ex.com/', 'Ex', { choose, onProgress: progress });
    expect(choose).toHaveBeenCalledWith([{ key: '', name: 'Pages', pages: 2, home: true }, { key: 'url:blog', name: '/blog/…', pages: 15 }, { key: 'type:product', name: 'Products', pages: 6 }]);
    expect(capture.mock.calls.map(([u]) => u).sort()).toEqual(['https://ex.com/', ...blog].sort());
    expect(progress.mock.calls[1][0]).toEqual({ phase: 'capturing', done: 0, total: 16 });
    const report = JSON.parse(new TextDecoder().decode(vi.mocked(importFilesTruthProject).mock.calls[0][2]![0].content));
    expect(report.items.filter((i: { kind: string }) => i.kind === 'page').map((i: { what: string; detail: { why?: string } }) => [i.what, i.detail.why])).toEqual([['Pages left out', 'unpicked 7']]);
  });

  it('up to 20 pages: nothing is asked; a cancel while the choice is open stops the import', async () => {
    const pages = (n: number) => ['https://ex.com/', ...Array.from({ length: n - 1 }, (_, i) => `https://ex.com/p${i}/`)];
    const wp = (n: number) => ({ discover: vi.fn(async () => found(pages(n))), capture: vi.fn(async (url: string) => ({ ...makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: ['Hi'] }]), url })),
      cancel: vi.fn(), assets: vi.fn(async () => []), fonts: vi.fn(async () => ({ css: '', files: [] })) });
    const choose = vi.fn(async () => []);
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: wp(20) };
    await importFromUrl('https://ex.com/', 'Ex', { choose });
    expect(choose).not.toHaveBeenCalled();
    const stop = new AbortController();
    const big = wp(21);
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: big };
    const waiting = importFromUrl('https://ex.com/', 'Ex', { signal: stop.signal, choose: () => new Promise(() => { setTimeout(() => stop.abort(), 0); }) });
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    expect(big.capture).not.toHaveBeenCalled();
  });

  // Growth ledger, N: one set of breakpoints a site.
  it('the first page captured sets the site’s breakpoints: it goes alone, and every other page is sampled at its widths; if it fails, the next one sets them', async () => {
    const ranges = [{ bp: 'base', width: 375 }, { bp: 'sm', width: 641 }, { bp: 'md', width: 782 }, { bp: 'lg', width: 1025 }, { bp: 'xl', width: 1280 }, { bp: '2xl', width: 1536 }] as WpIr['ranges'];
    const urls = ['https://ex.com/', ...[1, 2, 3, 4].map((i) => `https://ex.com/p${i}/`)];
    const run = async (broken: string[]) => {
      let inFlight = 0, alone = true;
      const capture = vi.fn(async (url: string, options?: { ranges?: WpIr['ranges'] }) => {
        if (inFlight++ > 0 && !options?.ranges) alone = false; // a page with no widths given started beside another
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        if (broken.includes(url)) throw new Error('boom');
        return { ...makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: ['Hi'] }]), url, ranges: options?.ranges ?? (url === urls[0] ? ranges : ranges.map((r) => ({ ...r, width: r.width + 1 }))) };
      });
      (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { discover: vi.fn(async () => found(urls)), capture, assets: vi.fn(async () => []), fonts: vi.fn(async () => ({ css: '', files: [] })) } };
      await importFromUrl('https://ex.com/', 'Ex');
      return { given: new Map(capture.mock.calls.map(([url, o]) => [url, o?.ranges])), alone };
    };
    const first = await run([]);
    expect(first.alone).toBe(true);
    expect(first.given.get(urls[0])).toBeUndefined();
    expect(urls.slice(1).map((u) => first.given.get(u))).toEqual([ranges, ranges, ranges, ranges]);
    const second = await run([urls[0]]); // the home page fails: /p1/ sets the widths (its own: one wider)
    expect([second.given.get(urls[0]), second.given.get(urls[1])]).toEqual([undefined, undefined]);
    expect(second.given.get(urls[2])?.[2]).toEqual({ bp: 'md', width: 783 });
    expect(second.alone).toBe(true);
  });

  it('a project over the importer’s limits drops files from the end of the wanted list instead of failing after the whole capture', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    vi.mocked(importFilesTruthProject).mockClear();
    const urls = ['https://ex.com/', ...Array.from({ length: 600 }, (_, i) => `https://ex.com/p${i}/`)];
    const images = Array.from({ length: 1500 }, (_, i) => `https://ex.com/i${i}.png`);
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { discover: vi.fn(async () => found(urls)),
      capture: vi.fn(async (url: string) => {
        const mine = url.endsWith('.com/') ? images : [];
        return { ...makeIr([{ tag: 'body', children: mine.map((_, i) => i + 1) }, ...mine.map((src) => ({ tag: 'img', attrs: { src } }))]), url, assets: mine };
      }),
      assets: vi.fn(async (wanted: string[]) => wanted.map((url) => ({ url, bytes: new Uint8Array([1]) }))), fonts: vi.fn(async () => ({ css: '', files: [] })) } };
    await importFromUrl('https://ex.com/', 'Ex');
    const [entries, , metadata] = vi.mocked(importFilesTruthProject).mock.calls[0];
    expect(entries.length).toBeLessThanOrEqual(2000);
    expect(entries.filter((e) => e.path.startsWith('public/wp-assets/')).length).toBeGreaterThan(1300); // only what had to go
    const report = JSON.parse(new TextDecoder().decode(metadata![0].content));
    expect(report.items.find((i: { kind: string }) => i.kind === 'file')).toMatchObject({ detail: { why: 'cap' }, pages: ['/'] });
  }, 60_000);

  it('a cancelled import stops: no further page is captured, the desktop closes its capture windows, no project is created', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    vi.mocked(importFilesTruthProject).mockClear();
    const stop = new AbortController();
    const capture = vi.fn(async (url: string) => { stop.abort(); return { ...makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: [url] }]), url }; });
    const cancel = vi.fn();
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { discover: vi.fn(async () => found(Array.from({ length: 8 }, (_, i) => `https://ex.com/p${i}/`))),
      capture, cancel, assets: vi.fn(async () => []), fonts: vi.fn(async () => ({ css: '', files: [] })) } };
    await expect(importFromUrl('https://ex.com/', 'Ex', { signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(capture.mock.calls.length).toBeLessThanOrEqual(3); // the three already under way
    expect(cancel).toHaveBeenCalled();
    expect(importFilesTruthProject).not.toHaveBeenCalled();
  });

  it('the copy gets a sitemap when the live site had one — not when its pages were found by following links; downloads get the byte budget', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    const run = async (sitemap: boolean) => {
      vi.mocked(importFilesTruthProject).mockClear();
      const assets = vi.fn(async (wanted: string[]) => wanted.map((url) => ({ url, bytes: new Uint8Array([1]) })));
      (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { discover: vi.fn(async () => found(['https://ex.com/', 'https://ex.com/a/'], undefined, false, sitemap)),
        capture: vi.fn(async (url: string) => ({ ...makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: [url] }]), url })), assets, fonts: vi.fn(async () => ({ css: '', files: [] })) } };
      await importFromUrl('https://ex.com/', 'Ex');
      expect(assets).toHaveBeenCalledWith(expect.any(Array), 500 * 1024 * 1024);
      return vi.mocked(importFilesTruthProject).mock.calls[0][0].map((e) => e.path);
    };
    expect(await run(true)).toContain('public/robots.txt');
    expect(await run(false)).not.toContain('public/robots.txt');
  });

  it('captures 3 pages at once and keeps the sitemap order', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    vi.mocked(importFilesTruthProject).mockClear();
    const urls = ['https://ex.com/', ...[1, 2, 3, 4].map((i) => `https://ex.com/p${i}/`)];
    let inFlight = 0;
    let most = 0;
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: {
      discover: vi.fn(async () => found(urls)),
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
    await importFromUrl('https://ex.com/', 'Ex', { onProgress: progress });
    expect(most).toBe(3);
    expect(progress.mock.calls.filter(([p]) => p.phase === 'capturing').at(-1)).toEqual([{ phase: 'capturing', done: 5, total: 5 }]);
    const paths = vi.mocked(importFilesTruthProject).mock.calls[0][0].map((e) => e.path).filter((p) => p.startsWith('src/pages/'));
    expect(paths).toEqual(['src/pages/index.astro', 'src/pages/p1/index.astro', 'src/pages/p2/index.astro', 'src/pages/p3/index.astro', 'src/pages/p4/index.astro']);
  });

  it('fonts come from every page that draws with a family no earlier page did', async () => {
    const families: Record<string, string[]> = { 'https://ex.com/': ['A'], 'https://ex.com/p1/': ['A'], 'https://ex.com/p2/': ['A', 'Icons'] };
    const fonts = vi.fn(async () => ({ css: '', files: [] }));
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: {
      discover: vi.fn(async () => found(Object.keys(families))),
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
