/**
 * Project tabs in the top bar (owner 2026-12-13, docs/plans/2026-12-13-project-tabs-ledger.md): Home, then one pill per
 * open project over the canvas. Every page (Home and each tab) draws the same strip from main's tab list, so switching
 * only swaps the page under it. Hovering a pill shows its X over a gradient of the pill's own fill that covers the end of
 * the name. A pill's name shimmers like the chat's "Working" line while an agent works in that project. Desktop app only.
 */
import { CloseIcon, HomeFilledIcon } from '@/assets/icons';
import { Button } from '@/components/ui';
import { cx } from '@/components/ui/cx';
import { desktopTabs, useTabs, type ProjectTab } from '@/services/desktopTabs';

/** Home has no panels: its pills start where the editor's left panel ends (LeftSidebar's saved width), so a switch doesn't move them. */
const savedLeftPanel = () => Number(localStorage.getItem('starquix:left-sidebar-width')) || 256;

export function TabStrip({ onHome }: { onHome?: () => void }) {
  const { tabs, active } = useTabs();
  const api = desktopTabs();
  if (!api) return null;
  return (
    <>
      <Button variant="ghost" size="md" iconOnly active={active === null} aria-label="Projects" title="Projects"
        icon={<HomeFilledIcon className="w-4 h-4" />} onClick={() => (onHome ? onHome() : void api.home())} />
      {/* The pills span the canvas, between the panels' edges (the editor writes their widths as --sq-panel-left/right; 0.25rem
          is the editor's inset margin). With the panels hidden they keep clear of Home and the bar's buttons on the right. */}
      <div data-testid="tab-strip" className="absolute inset-y-0 flex items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        style={{ left: `max(8rem, calc(var(--sq-panel-left, ${savedLeftPanel()}px) + 0.25rem))`,
          right: 'max(9rem, calc(var(--sq-panel-right, 0px) + 0.25rem))' }}>
        {tabs.map(tab => <TabPill key={tab.id} tab={tab} active={tab.id === active} />)}
      </div>
    </>
  );
}

function TabPill({ tab, active }: { tab: ProjectTab; active: boolean }) {
  const api = desktopTabs()!;
  return (
    // --pill: the pill's fill, which the X's gradient ends on so it covers the name's end. Others have none until hovered:
    // then half of the open tab's fill over the bar. no-drag: app-region inherits, so the X's gradient strip (not a button)
    // was a window-drag area over the pill, where macOS gives the page no hover and the X blinked out on the way to it.
    <div data-testid="project-tab" data-active={active || undefined} data-working={tab.working || undefined}
      className={cx('group relative flex min-w-16 max-w-48 shrink [-webkit-app-region:no-drag]',
        active ? '[--pill:var(--color-tab-active)]' : '[--pill:color-mix(in_oklab,var(--color-tab-active)_50%,var(--color-bg))]')}>
      <Button variant="ghost" size="md" active={active} title={tab.name} onClick={() => void api.activate(tab.id)}
        className={cx('w-full h-7 px-3 justify-start',
          active ? 'bg-[var(--pill)]' : 'hover:bg-[var(--pill)] group-hover:bg-[var(--pill)] group-focus-within:bg-[var(--pill)]')}>
        <span className={cx('truncate', tab.working && 'sq-text-shimmer')}>{tab.name}</span>
      </Button>
      <span className={cx('pointer-events-none absolute inset-y-0 right-0 flex items-center pl-5 pr-1 rounded-r-inner',
        'bg-[linear-gradient(to_right,transparent,var(--pill)_45%)]',
        'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity')}>
        <Button variant="ghost" size="sm" iconOnly aria-label={`Close ${tab.name}`} title="Close tab" className="pointer-events-auto size-5 p-0.5"
          icon={<CloseIcon className="w-3 h-3" />} onClick={() => void api.close(tab.id)} />
      </span>
    </div>
  );
}
