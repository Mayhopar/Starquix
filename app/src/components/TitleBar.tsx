/**
 * The window's top bar, on the window's frame (no fill of its own). In the macOS app it is the title bar itself (main.mjs hides the native one): the red, yellow and
 * green buttons sit in its first 80px and dragging it moves the window; its buttons stay clickable (no-drag).
 */
import type { ReactNode } from 'react';
import { cx } from '@/components/ui/cx';
import { isDesktop } from '@/services/desktopDriver';
import { isMac } from '@/utils/platform';

/** The macOS app draws no title bar of its own: the page gives the window its drag strip and room for the buttons. */
export const ownTitleBar = () => isDesktop() && isMac();

export function TitleBar({ className, children }: { className?: string; children?: ReactNode }) {
  return (
    <header data-testid="title-bar" className={cx('relative z-30 h-10 shrink-0 flex items-center gap-1 pr-2',
      '[-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]', ownTitleBar() ? 'pl-20' : 'pl-2', className)}>
      {children}
    </header>
  );
}
