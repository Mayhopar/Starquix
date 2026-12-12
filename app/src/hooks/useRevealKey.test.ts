import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const { dispatch, pageView, select, scanned, scan, usages } = vi.hoisted(() => ({
  dispatch: vi.fn(),
  pageView: vi.fn(),
  select: vi.fn(),
  scanned: { current: new Map<string, { key: string; tagName: string; rect: { top: number; left: number; width: number; height: number } }>() },
  scan: { route: '/' as string | null, listeners: new Set<() => void>() },
  usages: vi.fn(),
}));
vi.mock('@/store/hooks', () => ({ useEditorDoc: () => null, useSessionDispatch: () => dispatch }));
vi.mock('@/store/selectors', () => ({ selectAllPages: () => [{ id: 'index', name: '/' }, { id: 'about', name: '/about' }, { id: 'works-inito', name: '/works/inito' }] }));
vi.mock('@/services/localComponentView', () => ({ requestPageView: pageView }));
vi.mock('@/context/SelectionContext', () => ({ useSelectionContext: () => ({ select }), useScannedElementsRef: () => ({ scannedByKeyRef: scanned }) }));
vi.mock('@/utils/selectOptions', () => ({ selectOptionsFor: (el: { tagName: string }) => ({ tagName: el.tagName }) }));
vi.mock('@/hooks/useLocalProjectPath', () => ({ useLocalProjectPath: () => '/site' }));
vi.mock('@/utils/imageUpload', () => ({ fetchComponentUsages: usages }));
vi.mock('@/utils/localPageSync', () => ({
  getLocalScannedRoute: () => scan.route,
  subscribeLocalScan: (cb: () => void) => { scan.listeners.add(cb); return () => scan.listeners.delete(cb); },
}));
import { useRevealKey } from './useRevealKey';

const key = 'src/components/Hero.astro:3:1~s1111111111111111';
const hero = { key, tagName: 'h1', rect: { top: 420, left: 0, width: 10, height: 10 } };

beforeEach(() => {
  vi.clearAllMocks(); scan.route = '/'; scanned.current = new Map();
  usages.mockResolvedValue({ usages: [{ route: '/about', file: 'src/pages/about.astro', editable: true }], contentUsages: [] });
});

describe('useRevealKey — Publish\'s "Show me"', () => {
  it('on the open page: selects it at once, no page lookup', async () => {
    scanned.current.set(key, hero);
    const { result } = renderHook(() => useRevealKey());
    await expect(result.current(key, 'src/components/Hero.astro')).resolves.toBe(true);
    expect(usages).not.toHaveBeenCalled();
    expect(select).toHaveBeenCalledWith(key, { tagName: 'h1' });
  });

  it('on another page: opens the page that renders the component, waits for it, selects', async () => {
    const { result } = renderHook(() => useRevealKey());
    let done!: Promise<boolean>;
    act(() => { done = result.current(key, 'src/components/Hero.astro'); });
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CURRENT_PAGE', pageId: 'about' }));
    expect(usages).toHaveBeenCalledWith('/site', 'src/components/Hero.astro');
    expect(pageView).toHaveBeenCalledOnce(); // leaves a component view first, even for the page it came from
    expect(select).not.toHaveBeenCalled(); // not before the page is there
    scan.route = '/about'; scanned.current.set(key, hero);
    act(() => { scan.listeners.forEach((cb) => cb()); });
    await expect(done).resolves.toBe(true);
    expect(select).toHaveBeenCalledWith(key, { tagName: 'h1' });
  });

  it('a dynamic route: tries its concrete pages', async () => {
    usages.mockResolvedValue({ usages: [{ route: '/works/[slug]', file: 'src/pages/works/[slug].astro', editable: true, dynamic: true }], contentUsages: [] });
    const { result } = renderHook(() => useRevealKey());
    const done = result.current(key, 'src/components/Hero.astro');
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CURRENT_PAGE', pageId: 'works-inito' }));
    scan.route = '/works/inito'; scanned.current.set(key, hero);
    act(() => { scan.listeners.forEach((cb) => cb()); });
    await expect(done).resolves.toBe(true);
  });

  it('no page shows it: false, nothing selected; the open page is not reopened', async () => {
    scan.route = '/about';
    const { result } = renderHook(() => useRevealKey());
    await expect(result.current(key, 'src/components/Hero.astro')).resolves.toBe(false);
    expect(select).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });
});
