import { describe, it, expect, vi, afterEach } from 'vitest';
import { compareWithLive, pagesToCompare, COMPARE_WIDTHS } from '../compare';
import { describe as say, parseReport, type ImportReport } from '../report';

afterEach(() => { delete (globalThis as { sqDesktop?: unknown }).sqDesktop; });

const report = (pages: string[], items: ImportReport['items'] = []): ImportReport => ({ version: 1, site: 'https://ex.com/', pages, items });
const shot = (width: number, mismatch: number, areas: Array<{ part?: { tag: string; id: string; name: string }; y?: number }> = []) =>
  ({ width, capped: false, mismatch, areas: areas.map((a) => ({ x: 0, y: a.y ?? 0, w: 100, h: 100, ...(a.part ? { part: a.part } : {}) })) });
const hero = { part: { tag: 'section', id: 'hero', name: 'Welcome' } };
const desktop = (compare: (live: string, copy: string, widths: number[]) => Promise<unknown>) => {
  (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { compare: vi.fn(compare) } };
  return (globalThis as unknown as { sqDesktop: { wpImport: { compare: ReturnType<typeof vi.fn> } } }).sqDesktop.wpImport.compare;
};

describe('pagesToCompare', () => {
  it('one page per template: every top-level page, the first of each URL group, at most 12', () => {
    expect(pagesToCompare(report(['/', '/about/', '/posts/a/', '/posts/b/', '/2002/06/x/', '/2003/01/y/', '/topics/t/']))).toEqual(
      ['/', '/about/', '/posts/a/', '/2002/06/x/', '/topics/t/']);
    expect(pagesToCompare(report(Array.from({ length: 20 }, (_, i) => `/p${i}/`)))).toHaveLength(12);
    // A sitemap type is one template whatever its URLs (the report records each page's group).
    expect(pagesToCompare({ ...report(['/', '/a/', '/b/', '/about/']), groups: [null, 'type:post', 'type:post', null] })).toEqual(['/', '/a/', '/about/']);
  });
});

describe('compareWithLive', () => {
  it('a site that lives in a folder: a page’s live address is its route inside that folder (growth ledger, H11)', async () => {
    const compare = desktop(async () => [shot(375, 0), shot(768, 0), shot(1440, 0)]);
    await compareWithLive({ ...report(['/', '/about/']), site: 'https://ex.com/shop/' }, 'http://127.0.0.1:4321');
    expect(compare.mock.calls.map(([live, copy]) => [live, copy])).toEqual([['https://ex.com/shop/', 'http://127.0.0.1:4321/'], ['https://ex.com/shop/about/', 'http://127.0.0.1:4321/about/']]);
  });

  it('shoots live and copy at 375/768/1440; an area that differs at several widths is one item', async () => {
    const compare = desktop(async () => [shot(375, 0.02, [hero]), shot(768, 0.01, [hero]), shot(1440, 0)]);
    const progress = vi.fn();
    const r = await compareWithLive(report(['/']), 'http://127.0.0.1:4321', { onProgress: progress });
    expect(compare).toHaveBeenCalledWith('https://ex.com/', 'http://127.0.0.1:4321/', COMPARE_WIDTHS);
    expect(r.compare).toEqual({ pages: [{ route: '/', widths: [{ width: 375, mismatch: 0.02 }, { width: 768, mismatch: 0.01 }, { width: 1440, mismatch: 0 }] }] });
    expect(r.items.map((i) => [i.kind, i.what, say(i), i.pages])).toEqual([['differs', 'section#hero', 'Looks different from the live site at 375 and 768 px wide', ['/']]]);
    expect(progress.mock.calls).toEqual([[0, 1], [1, 1]]);
  });

  it('an area without a name is placed by how far down it is', async () => {
    desktop(async () => [shot(375, 0.1, [{ y: 1200 }])]);
    const r = await compareWithLive(report(['/']), 'http://127.0.0.1:4321');
    expect(r.items.map((i) => i.what)).toEqual(['The area 1200 px down']);
  });

  it('a run replaces the last run’s areas and keeps every other item', async () => {
    desktop(async () => [shot(375, 0)]);
    const before = report(['/'], [{ kind: 'click', what: 'button "Menu"', detail: {}, pages: ['/'] }, { kind: 'differs', what: 'old', detail: { widths: [375] }, pages: ['/'] }]);
    expect((await compareWithLive(before, 'http://127.0.0.1:4321')).items.map((i) => i.what)).toEqual(['button "Menu"']);
  });

  it('a page that can’t be compared says so; the others go on', async () => {
    desktop(async (live) => { if (live.endsWith('/a/')) throw new Error('timeout'); return [shot(375, 0)]; });
    const r = await compareWithLive(report(['/a/', '/b/']), 'http://127.0.0.1:4321');
    expect(r.compare?.pages).toEqual([{ route: '/a/', error: 'Couldn’t compare: timeout' }, { route: '/b/', widths: [{ width: 375, mismatch: 0 }] }]);
  });

  it('stopped: the pages compared so far are kept', async () => {
    const stop = new AbortController();
    desktop(async () => { stop.abort(); return [shot(375, 0.3)]; });
    const r = await compareWithLive(report(['/a/', '/b/']), 'http://127.0.0.1:4321', { signal: stop.signal });
    expect(r.compare?.pages.map((p) => p.route)).toEqual(['/a/']);
  });

  it('the result round-trips through the saved file', async () => {
    desktop(async () => [shot(375, 0.25, [{ part: { tag: 'p', id: '', name: 'Hi' } }])]);
    const r = await compareWithLive(report(['/']), 'http://127.0.0.1:4321');
    expect(parseReport(JSON.stringify(r))).toEqual(r);
    expect(parseReport(JSON.stringify({ ...r, compare: { pages: [{ route: 1 }] } }))?.compare).toBeUndefined();
  });

  it('without the desktop app it says so', async () => {
    await expect(compareWithLive(report(['/']), 'http://127.0.0.1:4321')).rejects.toThrow(/desktop app/);
  });
});
