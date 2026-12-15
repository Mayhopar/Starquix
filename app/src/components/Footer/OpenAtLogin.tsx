// Open at login (desktop: macOS, Windows): the app starts with the computer, in the menu bar, so a Cloudflare site's
// scheduled posts go up on their date (desktop/src/schedule-loop.mjs). Hidden where the preload offers no `login`.
import React, { useEffect, useState } from 'react';
import { Row } from '@/components/ui';

interface DesktopLogin { get: () => Promise<boolean>; set: (on: boolean) => Promise<boolean> }
const desktopLogin = (): DesktopLogin | null => (globalThis as { sqDesktop?: { login?: DesktopLogin | null } }).sqDesktop?.login ?? null;

export function OpenAtLogin(): React.ReactElement | null {
  const login = desktopLogin();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { login?.get().then(setOn, () => {}); }, [login]);
  if (!login || on === null) return null;
  return (
    <Row title="Open at login" caption="Scheduled posts on Cloudflare publish on time." size="sm" className="px-0" hover={false}
      right={[{ type: 'toggle', value: on, 'aria-label': 'Open at login', onChange: (v: boolean) => { login.set(v).then(setOn, () => {}); } }]} />
  );
}
