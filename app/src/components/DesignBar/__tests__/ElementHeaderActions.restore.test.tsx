/** An instance of a deleted component offers Restore component where the others go to their main (2026-12-26 design, part 1). */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ElementHeaderActions } from '../ElementHeaderActions';

function renderActions(over: Partial<React.ComponentProps<typeof ElementHeaderActions>> = {}) {
  render(<ElementHeaderActions
    goToPostTarget={null} onOpenPost={vi.fn()} slotKey={null} isComponentEditor={false} canResetInstance={false} showReload={false}
    onReset={vi.fn()} isInstanceRoot={false} isBlogSlot={false} isPostRoot={false} astroSource={null} isDiverged={false}
    isPushingToSource={false} onPush={vi.fn()} canResetFromMenu={false} isDrawnElement={false} onMakeComponent={vi.fn()} isMakingComponent={false}
    localComponentSource="src/components/Card.astro" localMasterDiverged onLocalPush={vi.fn()} onLocalReset={vi.fn()} {...over} />);
}
const openMenu = () => fireEvent.click(screen.getByTitle('Component options'));
const noGoTo = () => {
  for (const words of ['Go to source', 'Go to main component']) {
    expect(screen.queryByTitle(words)).toBeNull();
    expect(screen.queryByText(words)).toBeNull();
  }
};

describe('T5.9 Restore component', () => {
  it('a deleted component on a site page: the button and the menu item, no way to a main', () => {
    const onRestoreComponent = vi.fn();
    renderActions({ onRestoreComponent });
    fireEvent.click(screen.getByTitle('Restore component'));
    expect(onRestoreComponent).toHaveBeenCalledTimes(1);
    openMenu();
    noGoTo();
    fireEvent.click(screen.getByText('Restore component'));
    expect(onRestoreComponent).toHaveBeenCalledTimes(2);
  });

  it('a component that is not deleted keeps its header and menu', () => {
    renderActions();
    expect(screen.getByTitle('Go to main component')).toBeTruthy();
    expect(screen.queryByTitle('Restore component')).toBeNull();
    openMenu();
    expect(screen.getByText('Go to main component')).toBeTruthy();
    expect(screen.queryByText('Restore component')).toBeNull();
  });

  it('on a component page: the button only', () => {
    renderActions({ isComponentEditor: true, localComponentSource: null, onLocalPush: undefined, onLocalReset: undefined, onRestoreComponent: vi.fn() });
    expect(screen.getByTitle('Restore component')).toBeTruthy();
    expect(screen.queryByTitle('Component options')).toBeNull();
    noGoTo();
  });

  it('a deleted Media: the button in the place of the arrow', () => {
    renderActions({ systemMaster: { path: 'src/components/sq/Media.astro', name: 'Media' }, onRestoreComponent: vi.fn() });
    expect(screen.getByTitle('Restore component')).toBeTruthy();
    noGoTo();
  });
});

describe('Detach instance', () => {
  it('T11a.2 on a component page: the go-to item and Detach', () => {
    const onDetachInstance = vi.fn();
    renderActions({ isComponentEditor: true, localComponentSource: null, onLocalPush: undefined, onLocalReset: undefined,
      instanceSource: 'src/components/Card.astro', onDetachInstance });
    expect(screen.queryByTitle('Go to main component')).toBeNull(); // no ↗ there, as before
    openMenu();
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Go to main component', expect.stringMatching(/^Detach instance/)]);
    fireEvent.click(screen.getByText('Detach instance'));
    expect(onDetachInstance).toHaveBeenCalledTimes(1);
  });

  it('T11a.2 a deleted component there: Restore component and Detach', () => {
    renderActions({ isComponentEditor: true, localComponentSource: null, onLocalPush: undefined, onLocalReset: undefined,
      instanceSource: 'src/components/Card.astro', onRestoreComponent: vi.fn(), onDetachInstance: vi.fn() });
    expect(screen.getByTitle('Restore component')).toBeTruthy();
    openMenu();
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Restore component', expect.stringMatching(/^Detach instance/)]);
  });

  it('a layout keeps its words, in the menu and on the arrow', () => {
    renderActions({ localComponentSource: 'src/layouts/Base.astro' });
    expect(screen.getByTitle('Go to source')).toBeTruthy();
    openMenu();
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Push changes to source', 'Reset to master', 'Go to source']);
  });
});
