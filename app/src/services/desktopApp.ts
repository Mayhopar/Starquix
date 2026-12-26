// The web demo's pointers to the desktop app (where to download it) and its Plausible events.
// No imports from webDesktop.ts: sessionGate.ts (which webDesktop.ts imports) uses these too.
import { track } from '@plausible-analytics/tracker';

/** Where "Download Starquix" goes. Switch to the landing's download page once it has one. */
export const DOWNLOAD_URL = 'https://github.com/Mayhopar/Starquix/releases/latest';

/** Where a desktop-app pointer sits: a locked feature, a session gate, or the sample guide's last card. */
export type DesktopCtaFrom = 'terminal' | 'publish' | 'mcp' | 'gate-first' | 'gate-ended' | 'guide';

/** The web demo's Plausible custom events (add each as a goal in Plausible to see it). */
export type DemoEvent =
  | 'Desktop CTA shown' | 'Download clicked' // { from: DesktopCtaFrom }
  | 'Session started'                         // passed the gate: { reason: 'first' | 'ended' }
  | 'Session refused'                         // the Worker said no: { code } (full, budget, turnstile, ...)
  | 'Project created'                         // { how: 'new' | 'import' }
  | 'Tour opened'                             // { how: 'first-visit' | 'button' | 'reopen' } (webTour.ts)
  | 'Sample opened'                           // ?sample=1: { how: 'link' | 'reopen' } (webTour.ts)
  | 'Guide heading clicked' | 'Guide text changed' | 'Guide source seen'; // the sample's guide, once each (sampleGuide.ts)

/** Sends a demo event, in the demo build only. Analytics never breaks the editor (not initialised in tests, blocked). */
export function trackDemo(event: DemoEvent, props?: Record<string, string>): void {
  if (import.meta.env.VITE_SQ_WEB !== '1' || import.meta.env.VITE_SQ_REPO === '1') return; // webDesktop.ts isWebDemo; not imported (it imports this, via the gate)
  try { track(event, props ? { props } : {}); } catch { /* not initialised (tests) or blocked */ }
}
