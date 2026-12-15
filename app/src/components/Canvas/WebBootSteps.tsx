import { useSyncExternalStore } from 'react';
import { getWebBootStep, subscribeWebBootStep, WEB_BOOT_STEPS, type WebBootStep } from '@/services/webBoot';

export const WEB_BOOT_LABELS: Record<WebBootStep, string> = {
  session: 'Browser check',
  server: 'Starting a private server, just for you',
  project: 'Copying your project in and starting Astro',
  page: 'Building the first page (up to half a minute the first time)',
};

/**
 * Web demo: what the visitor is waiting for while the canvas boots (services/webBoot.ts), and why it is worth it.
 * Shown inside BootCoverOverlay, which goes away once the canvas is ready.
 */
export function WebBootSteps() {
  const current = useSyncExternalStore(subscribeWebBootStep, getWebBootStep);
  const at = WEB_BOOT_STEPS.indexOf(current);
  return (
    <div data-testid="web-boot-steps" className="relative w-[22rem] max-w-[90vw] rounded-xl border border-stroke bg-bg p-5 text-sm text-text shadow-flyout">
      <h2 className="text-lg font-medium">Starting your own Starquix server</h2>
      <ol className="mt-3 flex flex-col gap-2">
        {WEB_BOOT_STEPS.map((step, i) => (
          <li key={step} data-state={i < at ? 'done' : i === at ? 'current' : 'next'}
            className={`flex items-start gap-2 ${i > at ? 'text-text-muted' : ''}`}>
            <span aria-hidden className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
              {i < at ? '✓' : i === at
                ? <span className="size-3 rounded-full border-2 border-text-secondary border-t-transparent animate-spin" />
                : <span className="size-1.5 rounded-full bg-current opacity-50" />}
            </span>
            <span>{WEB_BOOT_LABELS[step]}</span>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-xs leading-relaxed text-text-muted">
        Starquix isn't a mockup tool. This is a real Astro and Tailwind site, run by the same dev server the Mac app runs
        on your computer, and every change you make is written to its files.
      </p>
    </div>
  );
}
