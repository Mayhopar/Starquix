import { useEffect, useSyncExternalStore } from 'react';
import { getWebBootStep, subscribeWebBootStep, WEB_BOOT_STEPS } from '@/services/webBoot';
import { endTourSnapshot, useTourSnapshotUrl } from '@/services/webTourSnapshot';
import { WebBootSteps } from './WebBootSteps';

let mounted = 0;

/**
 * Web demo: the fresh tour's static snapshot (services/webTourSnapshot.ts), shown instead of the boot checklist while
 * the visitor's server starts (WebBootCover below, and BootCoverOverlay while the first page renders). A sandboxed frame (no scripts, links do nothing) the visitor can
 * scroll and read, with a slim progress line. Once it goes away (the canvas is live) it is not shown again.
 */
export function WebTourSnapshot({ projectId, url }: { projectId: string; url: string }) {
  const at = WEB_BOOT_STEPS.indexOf(useSyncExternalStore(subscribeWebBootStep, getWebBootStep));

  useEffect(() => {
    mounted++;
    return () => {
      mounted--;
      // Deferred: StrictMode unmounts and mounts again at once; only a real unmount (the canvas is ready) ends it.
      setTimeout(() => { if (mounted === 0) endTourSnapshot(projectId); }, 0);
    };
  }, [projectId]);

  return (
    <div className="absolute inset-0 pointer-events-none" data-testid="web-tour-snapshot">
      <iframe src={url} title="Preview of this page" sandbox="" className="absolute inset-0 size-full border-0 bg-white pointer-events-auto" />
      <div className="absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-stroke bg-bg px-3 py-1.5 text-xs text-text shadow-flyout">
        <span aria-hidden className="size-3 shrink-0 rounded-full border-2 border-text-secondary border-t-transparent animate-spin" />
        <span>Preview. Your server is starting ({Math.max(at, 0) + 1} of {WEB_BOOT_STEPS.length}), then you can edit</span>
      </div>
    </div>
  );
}

/** Web demo, Canvas before the project's server answers: the fresh tour's snapshot, else the boot checklist. */
export function WebBootCover({ projectId, pagePath }: { projectId: string; pagePath?: string | null }) {
  const url = useTourSnapshotUrl(projectId, pagePath);
  return url ? <WebTourSnapshot projectId={projectId} url={url} /> : <WebBootSteps />;
}
