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

/** drag=false: a bar under another page (Home under a project tab). macOS merges every page's drag areas, so a hidden
 *  bar that drags would swallow the clicks on the visible page's title-bar buttons. */
export function TitleBar({ className, children, drag = true }: { className?: string; children?: ReactNode; drag?: boolean }) {
  return (
    <header data-testid="title-bar" className={cx('relative z-30 h-10 shrink-0 flex items-center gap-1 pr-2',
      drag ? '[-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]' : '[-webkit-app-region:no-drag]',
      ownTitleBar() ? 'pl-20' : 'pl-2', className)}>
      {children}
    </header>
  );
}
