/**
 * Web demo boot progress: what a visitor waits for between opening a project and seeing it (starquix-cloud
 * web-demo/README.md "How it works"). The bridge (webDesktop.ts) marks each step as it learns of it; the canvas's boot
 * overlay (WebBootSteps) shows them, and the last step ends when the canvas frame is ready (the overlay goes away).
 */
export type WebBootStep = 'session' | 'server' | 'project' | 'page';
export const WEB_BOOT_STEPS: WebBootStep[] = ['session', 'server', 'project', 'page'];

interface Done { session: boolean; server: boolean; project: boolean }
let done: Done = { session: false, server: false, project: false };
const listeners = new Set<() => void>();

/** The step in progress: the first one not done. 'page' (the first render) is done only when the overlay goes. */
let current: WebBootStep = 'session';
function update(next: Partial<Done>): void {
  done = { ...done, ...next };
  const step = !done.session ? 'session' : !done.server ? 'server' : !done.project ? 'project' : 'page';
  if (step === current) return;
  current = step;
  for (const l of listeners) l();
}

export const webBoot = {
  /** A session is active (passed the gate, or one was already running) / needed again (the gate is up). */
  session: (active: boolean) => update(active ? { session: true } : { session: false, server: false, project: false }),
  /** The visitor's container answered. */
  serverUp: () => update({ server: true }),
  /** The container is gone (slept, time cap, crash): it starts again on the next call, and the project with it. */
  serverLost: () => update({ server: false, project: false }),
  /** A project's start was asked (false: its files are copied in and its Astro is starting) / answered (true). */
  project: (running: boolean) => update({ project: running }),
};

export const getWebBootStep = (): WebBootStep => current;
export function subscribeWebBootStep(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
