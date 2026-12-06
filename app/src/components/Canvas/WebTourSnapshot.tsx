import { useEffect, useSyncExternalStore, type CSSProperties } from 'react';
import { getWebBootStep, subscribeWebBootStep, WEB_BOOT_STEPS } from '@/services/webBoot';
import { endTourSnapshot, useTourSnapshotUrl } from '@/services/webTourSnapshot';
import { WEB_BOOT_LABELS, WebBootSteps } from './WebBootSteps';

let mounted = 0;

/** Where the live canvas frame will be, so the snapshot sits exactly there: same width, same zoom, no jump. */
export interface SnapshotFrame { left: number | string; top: number; width: number | string; height: number | string; scale: number }

/**
 * Web demo: the fresh tour's static snapshot (services/webTourSnapshot.ts), shown instead of the boot checklist while
 * the visitor's server starts (WebBootCover below, and BootCoverOverlay while the first page renders). A sandboxed
 * frame (no scripts, links do nothing) at the live frame's place and width, which the visitor can scroll and read, and
 * a status card above the bottom bar that says it is a preview and how far the server is. Once it goes away (the
 * canvas is live) it is not shown again.
 *
 * `cardFixed`: inside the canvas frame (BootCoverOverlay) the card is positioned `fixed`, which resolves to the canvas
 * area there, so it stays in the same place as before the server answered.
 */
export function WebTourSnapshot({ projectId, url, frame, cardFixed = false }: { projectId: string; url: string; frame: SnapshotFrame; cardFixed?: boolean }) {
  const step = useSyncExternalStore(subscribeWebBootStep, getWebBootStep);
  const at = Math.max(WEB_BOOT_STEPS.indexOf(step), 0);

  useEffect(() => {
    mounted++;
    return () => {
      mounted--;
      // Deferred: StrictMode unmounts and mounts again at once; only a real unmount (the canvas is ready) ends it.
      setTimeout(() => { if (mounted === 0) endTourSnapshot(projectId); }, 0);
    };
  }, [projectId]);

  const frameStyle: CSSProperties = {
    left: frame.left, top: frame.top, width: frame.width, height: frame.height,
    transform: frame.scale === 1 ? undefined : `scale(${frame.scale})`, transformOrigin: '0 0',
  };
  return (
    <div data-testid="web-tour-snapshot" className="contents">
      <iframe src={url} title="Preview of this page" sandbox="" style={frameStyle}
        className="absolute z-20 border-0 bg-white shadow-flyout pointer-events-auto" />
      <div className={`${cardFixed ? 'fixed' : 'absolute'} inset-0 z-20 flex items-end justify-center pb-28 pointer-events-none`}>
        <div role="status" data-testid="web-tour-snapshot-status"
          className="w-[26rem] max-w-[calc(100%-2rem)] rounded-xl border border-stroke bg-bg p-4 text-text shadow-flyout pointer-events-auto">
          <div className="flex items-center gap-3">
            <span aria-hidden className="size-5 shrink-0 rounded-full border-2 border-text-secondary border-t-transparent animate-spin" />
            <div className="min-w-0">
              <p className="text-sm font-medium">Starting your private server…</p>
              <p className="text-xs text-text-muted">Step {at + 1} of {WEB_BOOT_STEPS.length}: {WEB_BOOT_LABELS[step]}</p>
            </div>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-bg-hover">
            <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${((at + 1) / (WEB_BOOT_STEPS.length + 1)) * 100}%` }} />
          </div>
          <p className="mt-3 text-xs leading-relaxed text-text-muted">
            This is a preview of the page, so you can start reading. Editing starts as soon as the server is ready.
          </p>
        </div>
      </div>
    </div>
  );
}

/** Web demo, Canvas before the project's server answers: the fresh tour's snapshot, else the boot checklist. */
export function WebBootCover({ projectId, pagePath, frame }: { projectId: string; pagePath?: string | null; frame: SnapshotFrame }) {
  const url = useTourSnapshotUrl(projectId, pagePath);
  return url ? <WebTourSnapshot projectId={projectId} url={url} frame={frame} /> : <WebBootSteps />;
}
