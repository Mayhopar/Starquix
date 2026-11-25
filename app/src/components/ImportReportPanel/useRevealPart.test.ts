import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReportItem } from '@/services/wpImport/report';

const { pagesState, select, scanned, scan } = vi.hoisted(() => ({
  pagesState: { pages: [{ id: 'index' }, { id: 'about' }], activePageId: 'index', setActivePage: vi.fn() },
  select: vi.fn(),
  scanned: { current: new Map<string, { key: string; tagName: string; rect: { top: number; left: number; width: number; height: number } }>() },
  scan: { route: '/' as string | null, listeners: new Set<() => void>() },
}));
vi.mock('@/context/PagesContext', () => ({ usePages: () => pagesState }));
vi.mock('@/context/SelectionContext', () => ({ useSelectionContext: () => ({ select }), useScannedElementsRef: () => ({ scannedByKeyRef: scanned }) }));
vi.mock('@/utils/selectOptions', () => ({ selectOptionsFor: (el: { tagName: string }) => ({ tagName: el.tagName }) }));
vi.mock('@/utils/localPageSync', () => ({
  getLocalScannedRoute: () => scan.route,
  subscribeLocalScan: (cb: () => void) => { scan.listeners.add(cb); return () => scan.listeners.delete(cb); },
}));
import { useRevealPart } from './useRevealPart';

const item = (route: string, part?: ReportItem['part'], what = 'x', kind: ReportItem['kind'] = 'click'): ReportItem =>
  ({ kind, what, ...(part ? { part } : {}), detail: {}, pages: [route] });
const asked: unknown[] = [];
const reveals: number[] = [];
let answer: string | null = 'k1';
const canvas = (e: Event) => {
  const { requestId, ...part } = (e as CustomEvent).detail;
  asked.push(part);
  window.dispatchEvent(new CustomEvent('sq:find-element-result', { detail: { requestId, key: answer } }));
};
const onReveal = (e: Event) => reveals.push((e as CustomEvent).detail.top);

beforeEach(() => {
  vi.clearAllMocks(); reveals.length = 0; asked.length = 0; answer = 'k1'; scan.route = '/';
  pagesState.activePageId = 'index';
  scanned.current = new Map([['k1', { key: 'k1', tagName: 'button', rect: { top: 640, left: 0, width: 10, height: 10 } }]]);
  window.addEventListener('sq:find-element', canvas);
  window.addEventListener('sq:canvas-reveal', onReveal);
});
afterEach(() => { window.removeEventListener('sq:find-element', canvas); window.removeEventListener('sq:canvas-reveal', onReveal); });

describe('useRevealPart', () => {
  it('on its page: finds the part, selects it as Layers does, brings it into view', async () => {
    const { result } = renderHook(() => useRevealPart());
    await expect(result.current(item('/', { tag: 'button', name: 'Menu' }))).resolves.toBe('shown');
    expect(pagesState.setActivePage).not.toHaveBeenCalled();
    expect(select).toHaveBeenCalledWith('k1', { tagName: 'button' });
    expect(reveals).toEqual([640]);
  });

  it('on another page: opens it, waits for the canvas to show it, then finds the part', async () => {
    const { result } = renderHook(() => useRevealPart());
    let done!: Promise<string>;
    act(() => { done = result.current(item('/about/', { tag: 'button', name: 'Menu' })); });
    expect(pagesState.setActivePage).toHaveBeenCalledWith('about');
    expect(select).not.toHaveBeenCalled(); // not before the page is there
    scan.route = '/about';
    act(() => { scan.listeners.forEach((cb) => cb()); });
    await expect(done).resolves.toBe('shown');
    expect(select).toHaveBeenCalledWith('k1', { tagName: 'button' });
  });

  it('a report from before parts were recorded: the part is read from its label', async () => {
    const { result } = renderHook(() => useRevealPart());
    await expect(result.current(item('/', undefined, 'button#menu-toggle-938'))).resolves.toBe('shown');
    expect(asked).toEqual([{ tag: 'button', id: 'menu-toggle-938' }]);
  });

  it('a part the page doesn’t have any more: missing, nothing selected', async () => {
    answer = null;
    const { result } = renderHook(() => useRevealPart());
    await expect(result.current(item('/', { tag: 'div', name: 'Gone' }))).resolves.toBe('missing');
    expect(select).not.toHaveBeenCalled();
    expect(reveals).toEqual([]);
  });

  it('a popup the copy left out: its page opens, nothing to select', async () => {
    scan.route = '/about';
    const { result } = renderHook(() => useRevealPart());
    await expect(result.current(item('/about/', undefined, 'Subscribe now', 'popup'))).resolves.toBe('page');
    expect(pagesState.setActivePage).toHaveBeenCalledWith('about');
    expect(asked).toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });
});
