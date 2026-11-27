import { useEffect, useState } from 'react';
import { fetchRoutePosts } from '@/core/collections/content-ops';
import type { ListedPost } from '@/utils/groupPosts';

export interface RoutePosts { collection: string; posts: ListedPost[]; /** Not read yet. */ loading: boolean }

// What was read last, per project and route: the Pages panel unmounts on every switch of tabs, and a big blog's list
// is a second's read. Forgotten when the content changes — also while no list is mounted to hear of it.
const last = new Map<string, RoutePosts>();
if (typeof window !== 'undefined') window.addEventListener('sq:content-changed', () => last.clear());

/** The posts that unfold under a dynamic route's row: the entries of the collection it reads (growth ledger, T) — read
 *  again when the content changes. null: any other page (nothing is asked), or a route whose posts don't unfold. */
export function useRoutePosts(route: string, projectId: string | null): RoutePosts | null {
  const dynamic = route.includes('[');
  const key = `${projectId}\n${route}`;
  const [state, setState] = useState<RoutePosts | null>(() => (dynamic ? last.get(key) ?? { collection: '', posts: [], loading: true } : null));
  useEffect(() => {
    if (!dynamic) return;
    let latest = 0;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      const mine = ++latest; // an answer that arrives after a newer one is dropped
      void fetchRoutePosts(route).then((found) => found && { ...found, loading: false }, () => null).then((next) => {
        if (mine !== latest) return;
        if (next) last.set(key, next);
        setState(next);
      });
    };
    if (!last.has(key)) read();
    const again = () => { clearTimeout(wait); wait = setTimeout(read, 300); }; // a post's creation announces itself several times
    window.addEventListener('sq:content-changed', again);
    return () => { latest = Infinity; clearTimeout(wait); window.removeEventListener('sq:content-changed', again); };
  }, [route, dynamic, key]);
  return state;
}
