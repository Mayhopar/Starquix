import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ScannedElement } from '@/context/SelectionContext';
import { beginInsertPlaceholder, placeholderAnchor, GIVE_UP_MS, SHOW_AFTER_MS } from '../insertPlaceholder';
import { admitLocalSourceScan, _resetLocalPageSyncForTests } from '@/utils/localPageSync';


const PAGE = 'src/pages/index.astro';
const loc = (file: string, line: number, column = 1) => ({ file, line, column });
const el = (key: string, tagName: string, more: Partial<ScannedElement> = {}): ScannedElement =>
  ({ key, tagName, parentKey: null, ...more }) as ScannedElement;

// A page of component tags (the usual Astro page): every element lives in a component file; roots are placed by the page.
const hero = el('src/components/Hero.astro:8:1~a', 'section', { sourceLocation: loc('src/components/Hero.astro', 8), usageLocation: loc(PAGE, 6, 3) });
const heroTitle = el('src/components/Hero.astro:9:3~a', 'h1', { parentKey: hero.key, sourceLocation: loc('src/components/Hero.astro', 9, 3), usageLocation: loc(PAGE, 6, 3) });
const cta = el('src/components/CTA.astro:4:1~b', 'section', { sourceLocation: loc('src/components/CTA.astro', 4), usageLocation: loc(PAGE, 7, 3) });
const componentPage = [hero, heroTitle, cta];

// A page with its own markup.
const main = el(`${PAGE}:5:1`, 'main', { sourceLocation: loc(PAGE, 5) });
const img = el(`${PAGE}:6:3`, 'img', { parentKey: main.key, sourceLocation: loc(PAGE, 6, 3) });
const markupPage = [main, img];

describe('placeholderAnchor', () => {
  it('a page of component tags: after the last component the page places, whatever is selected', async () => {
    expect(placeholderAnchor(null, componentPage, PAGE)).toEqual({ key: cta.key, position: 'after' });
    expect(placeholderAnchor(heroTitle, componentPage, PAGE)).toEqual({ key: cta.key, position: 'after' });
  });

  it('an empty page: the end of the page', async () => {
    expect(placeholderAnchor(null, [], PAGE)).toEqual({ key: null, position: 'inside-end' });
  });

  it('the page\'s own markup: inside a selected container, after a selected void element, else the last root', async () => {
    expect(placeholderAnchor(main, markupPage, PAGE)).toEqual({ key: main.key, position: 'inside-end' });
    expect(placeholderAnchor(img, markupPage, PAGE)).toEqual({ key: img.key, position: 'after' });
    expect(placeholderAnchor(null, markupPage, PAGE)).toEqual({ key: main.key, position: 'inside-end' });
  });

  it('no page file or a loop copy: none (the insert refuses too)', async () => {
    expect(placeholderAnchor(null, markupPage, null)).toBeNull();
    expect(placeholderAnchor(el(`${PAGE}:6:3#2`, 'img', { sourceLocation: loc(PAGE, 6, 3) }), markupPage, PAGE)).toBeNull();
  });
});

describe('beginInsertPlaceholder', () => {
  let posted: Array<{ type: string; payload: Record<string, unknown> }>;
  const scan = (n: number) => admitLocalSourceScan(undefined, '/', Array.from({ length: n }, (_, i) => ({ key: `k${i}` })));

  beforeEach(() => {
    vi.useFakeTimers();
    _resetLocalPageSyncForTests();
    posted = [];
    vi.spyOn(window, 'postMessage').mockImplementation(((data: { type: string; payload: Record<string, unknown> }) => { posted.push(data); }) as typeof window.postMessage);
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('shows after a moment where the insert lands, with the component\'s name', async () => {
    beginInsertPlaceholder('Hero2', null, componentPage, PAGE);
    await vi.advanceTimersByTimeAsync(SHOW_AFTER_MS - 1);
    expect(posted).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('SYNC_SHOW_INSERT_PLACEHOLDER');
    expect(posted[0].payload).toMatchObject({ key: cta.key, position: 'after', label: 'Hero2' });
  });

  it('clears on the first scan that holds the component, not before the insert is saved', async () => {
    const settle = beginInsertPlaceholder('Hero2', null, componentPage, PAGE);
    await vi.advanceTimersByTimeAsync(SHOW_AFTER_MS);
    scan(5); // the render may land first…
    expect(posted.map((m) => m.type)).toEqual(['SYNC_SHOW_INSERT_PLACEHOLDER']);
    settle(true); // …the save then finds it
    expect(posted.map((m) => m.type)).toEqual(['SYNC_SHOW_INSERT_PLACEHOLDER', 'SYNC_CLEAR_INSERT_PLACEHOLDER']);
    expect(posted[1].payload.id).toBe(posted[0].payload.id);
  });

  it('saved first: waits for a scan with more elements than the gesture\'s', async () => {
    const settle = beginInsertPlaceholder('Hero2', null, componentPage, PAGE);
    await vi.advanceTimersByTimeAsync(SHOW_AFTER_MS);
    settle(true);
    scan(3); // the import's refresh: nothing new yet
    expect(posted).toHaveLength(1);
    scan(4);
    expect(posted[1].type).toBe('SYNC_CLEAR_INSERT_PLACEHOLDER');
    scan(6);
    expect(posted).toHaveLength(2);
  });

  it('a gesture list that lags the last scan does not count as the component arriving', async () => {
    scan(5); // the page is already 5 elements; the gesture's list (3) is one scan behind
    const settle = beginInsertPlaceholder('Hero2', null, componentPage, PAGE);
    await vi.advanceTimersByTimeAsync(SHOW_AFTER_MS);
    settle(true);
    expect(posted.map((m) => m.type)).toEqual(['SYNC_SHOW_INSERT_PLACEHOLDER']);
    scan(6);
    expect(posted[1].type).toBe('SYNC_CLEAR_INSERT_PLACEHOLDER');
  });

  it('a fast insert never shows it', async () => {
    const settle = beginInsertPlaceholder('Hero2', null, componentPage, PAGE);
    scan(4);
    settle(true);
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(posted).toEqual([]);
  });

  it('a failed insert clears it at once', async () => {
    const settle = beginInsertPlaceholder('Hero2', null, componentPage, PAGE);
    await vi.advanceTimersByTimeAsync(SHOW_AFTER_MS);
    settle(false);
    expect(posted.map((m) => m.type)).toEqual(['SYNC_SHOW_INSERT_PLACEHOLDER', 'SYNC_CLEAR_INSERT_PLACEHOLDER']);
  });

  it('gives up when no scan ever brings the component', async () => {
    const settle = beginInsertPlaceholder('Hero2', null, componentPage, PAGE);
    settle(true);
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(posted.map((m) => m.type)).toEqual(['SYNC_SHOW_INSERT_PLACEHOLDER', 'SYNC_CLEAR_INSERT_PLACEHOLDER']);
  });

  it('a timer that fires after the window is gone (a test file torn down) does nothing', async () => {
    const settle = beginInsertPlaceholder('Hero2', null, componentPage, PAGE);
    settle(true);
    vi.stubGlobal('window', undefined);
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(posted).toEqual([]);
  });

  it('no target: nothing', async () => {
    const settle = beginInsertPlaceholder('Hero2', null, [], null);
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    settle(true);
    expect(posted).toEqual([]);
  });
});
