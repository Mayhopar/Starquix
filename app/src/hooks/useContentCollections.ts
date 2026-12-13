import { useState, useEffect, useCallback } from 'react';
import { contentOps } from '@/core/collections/content-ops';
import type { PostMeta, DiscoveredCollection } from '@/core/collections/types';

export type { PostMeta as DiscoveredPost, DiscoveredCollection };

/** A run of outside writes (an agent adding 50 posts) waits for this much quiet: one re-read. */
const QUIET_MS = 250;

export function useContentCollections() {
  const [collections, setCollections] = useState<DiscoveredCollection[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchCollections = useCallback(async () => {
    try {
      setIsLoading(true);
      const data = await contentOps.fetchCollections();
      setCollections(data);
      setError(null);
    } catch (err) {
      setError(String(err));
      setCollections([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCollections();

    const hmrHandler = () => fetchCollections();
    // ?. — vitest's SSR shim has import.meta.hot without on/off
    import.meta.hot?.on?.('sq:content-changed', hmrHandler);

    const handler = () => fetchCollections();
    window.addEventListener('sq:content-changed', handler);

    // Outside writes (an agent, git, another app) arrive only as sq:files-changed (desktopDriver.applyDiskChange).
    // src/content covers the posts and src/content.config.ts.
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const onFiles = (e: Event) => {
      const { files = [], gone = [] } = (e as CustomEvent<{ files?: string[]; gone?: string[] }>).detail ?? {};
      if (![...files, ...gone].some(p => p.startsWith('src/content'))) return;
      clearTimeout(quiet);
      quiet = setTimeout(fetchCollections, QUIET_MS);
    };
    window.addEventListener('sq:files-changed', onFiles);

    return () => {
      window.removeEventListener('sq:content-changed', handler);
      window.removeEventListener('sq:files-changed', onFiles);
      clearTimeout(quiet);
      import.meta.hot?.off?.('sq:content-changed', hmrHandler);
    };
  }, [fetchCollections]);

  return { collections, isLoading, error, refresh: fetchCollections };
}
