import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const fetchRoutePosts = vi.hoisted(() => vi.fn());
vi.mock('@/core/collections/content-ops', () => ({ fetchRoutePosts }));
import { useRoutePosts } from '../useRoutePosts';

const found = { collection: 'posts', posts: [{ id: 'a', title: 'A', date: null, tags: [], categories: [] }] };
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => {
  vi.useFakeTimers();
  window.dispatchEvent(new Event('sq:content-changed')); // forgets what earlier tests read
  fetchRoutePosts.mockReset().mockResolvedValue(found);
});
afterEach(() => vi.useRealTimers());

describe('useRoutePosts (growth ledger, T)', () => {
  it('a page that is no dynamic route asks nothing', () => {
    expect(renderHook(() => useRoutePosts('/about', 'p1')).result.current).toBeNull();
    expect(fetchRoutePosts).not.toHaveBeenCalled();
  });

  it('a dynamic route: loading, then its posts — or nothing, when it reads no collection', async () => {
    const { result } = renderHook(() => useRoutePosts('/[...slug]', 'p1'));
    expect(result.current).toEqual({ collection: '', posts: [], loading: true });
    await settle();
    expect(result.current).toEqual({ ...found, loading: false });
    fetchRoutePosts.mockResolvedValue(null);
    const none = renderHook(() => useRoutePosts('/docs/[slug]', 'p1'));
    await settle();
    expect(none.result.current).toBeNull();
  });

  it('the panel coming back (a switch of tabs unmounts it) has them at once, without reading again — in that project only', async () => {
    const first = renderHook(() => useRoutePosts('/[...slug]', 'p1'));
    await settle();
    first.unmount();
    expect(renderHook(() => useRoutePosts('/[...slug]', 'p1')).result.current).toEqual({ ...found, loading: false });
    expect(fetchRoutePosts).toHaveBeenCalledTimes(1);
    expect(renderHook(() => useRoutePosts('/[...slug]', 'p2')).result.current).toMatchObject({ loading: true });
  });

  it('the content changing reads them again, once for a burst of announcements — also when it changed while the panel was away', async () => {
    const first = renderHook(() => useRoutePosts('/[...slug]', 'p1'));
    await settle();
    window.dispatchEvent(new Event('sq:content-changed'));
    window.dispatchEvent(new Event('sq:content-changed'));
    expect(fetchRoutePosts).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(fetchRoutePosts).toHaveBeenCalledTimes(2);
    await settle();
    first.unmount();
    window.dispatchEvent(new Event('sq:content-changed'));
    renderHook(() => useRoutePosts('/[...slug]', 'p1'));
    expect(fetchRoutePosts).toHaveBeenCalledTimes(3);
  });
});
