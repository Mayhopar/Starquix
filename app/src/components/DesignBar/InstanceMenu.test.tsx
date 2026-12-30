import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { InstanceMenu } from './InstanceMenu';

/**
 * CONTRACT (owner 2026-11-10: "Good ux is when you can delete anything AND UNDO!", culture.md Law 6) — supersedes the
 * 2026-08-03 confirmation gate: Push and Reset run on the click and ⌘Z takes either back (the local Push is one undo
 * step via store/localPushUndo.ts; Reset always was). No dialog of any kind, never `window.confirm`; a disabled item
 * or an in-flight push still does nothing at all.
 */
describe('InstanceMenu — Push / Reset act at once (⌘Z undoes), never a dialog', () => {
  let confirmSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { confirmSpy = vi.spyOn(window, 'confirm'); });
  afterEach(() => { confirmSpy.mockRestore(); vi.restoreAllMocks(); });

  const renderMenu = (over: Partial<React.ComponentProps<typeof InstanceMenu>> = {}) => {
    const onPush = vi.fn();
    const onReset = vi.fn();
    const onGoToSource = vi.fn();
    render(<InstanceMenu canPush isPushing={false} onPush={onPush} canReset onReset={onReset} onGoToSource={onGoToSource} {...over} />);
    fireEvent.click(screen.getByTitle('Component options'));
    return { onPush, onReset, onGoToSource };
  };

  it('push runs once on the click — no dialog, never window.confirm', () => {
    const { onPush } = renderMenu();
    fireEvent.click(screen.getByText('Push changes to main component'));
    expect(onPush).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('reset runs once on the click — no dialog; Go to main component too', () => {
    const { onReset, onGoToSource } = renderMenu();
    fireEvent.click(screen.getByText('Reset all changes'));
    expect(onReset).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByTitle('Component options')); // re-open (menu closes on click)
    fireEvent.click(screen.getByText('Go to main component'));
    expect(onGoToSource).toHaveBeenCalledOnce();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('disabled push item (canPush=false): no push', () => {
    const { onPush } = renderMenu({ canPush: false });
    fireEvent.click(screen.getByText('Push changes to main component'));
    expect(onPush).not.toHaveBeenCalled();
  });

  it('in-flight push (isPushing): no double push', () => {
    const { onPush } = renderMenu({ isPushing: true });
    fireEvent.click(screen.getByText('Pushing...'));
    expect(onPush).not.toHaveBeenCalled();
  });

  it('a deleted component: Restore component in the place of the go-to item', () => {
    const onRestore = vi.fn();
    const { onGoToSource } = renderMenu({ onRestore });
    expect(screen.queryByText('Go to main component')).toBeNull();
    fireEvent.click(screen.getByText('Restore component'));
    expect(onRestore).toHaveBeenCalledOnce();
    expect(onGoToSource).not.toHaveBeenCalled();
  });

  const labels = () => screen.getAllByRole('menuitem').map(item => item.textContent);

  it('T11a.1 a component: its words, in this order', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    renderMenu({ onDetach: vi.fn() });
    expect(labels()).toEqual(['Go to main component', 'Push changes to main component', 'Reset all changes', 'Detach instance⌥⌘B']);
  });

  it('T11a.1 off a Mac the shortcut is Ctrl+Alt+B', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    renderMenu({ onDetach: vi.fn() });
    expect(labels()[3]).toBe('Detach instanceCtrl+Alt+B');
  });

  it('T11a.1 a deleted component: Restore component stands first', () => {
    renderMenu({ onRestore: vi.fn(), onDetach: vi.fn() });
    expect(labels()[0]).toBe('Restore component');
    expect(labels()).toHaveLength(4);
  });

  it('T11a.1 a layout keeps its words and order, and has no Detach', () => {
    renderMenu({ layout: true, onDetach: vi.fn(), extraItems: [{ label: 'Replace layout…', onClick: vi.fn() }] });
    expect(labels()).toEqual(['Push changes to source', 'Reset to master', 'Go to source', 'Replace layout…']);
  });

  it('T11a.2 without push and reset: only the go-to item and Detach', () => {
    renderMenu({ onPush: undefined, onReset: undefined, onDetach: vi.fn() });
    expect(labels()).toEqual(['Go to main component', expect.stringMatching(/^Detach instance/)]);
  });

  it('T11a.3 Detach instance runs once and closes the menu', () => {
    const onDetach = vi.fn();
    renderMenu({ onDetach });
    fireEvent.click(screen.getByText('Detach instance'));
    expect(onDetach).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menuitem')).toBeNull();
  });

  const resets = () => [{ label: 'Reset text', onClick: vi.fn() }, { label: 'Reset image', onClick: vi.fn() }];
  it('T15b.2 the resets of the layer stand right before Reset all changes', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const layerResets = resets();
    renderMenu({ onDetach: vi.fn(), layerResets });
    expect(labels()).toEqual(['Go to main component', 'Push changes to main component', 'Reset text', 'Reset image', 'Reset all changes', 'Detach instance⌥⌘B']);
    fireEvent.click(screen.getByText('Reset text'));
    expect(layerResets[0].onClick).toHaveBeenCalledOnce();
  });

  it('T15b.2 in a layout they stand before Reset to master', () => {
    renderMenu({ layout: true, layerResets: resets() });
    expect(labels()).toEqual(['Push changes to source', 'Reset text', 'Reset image', 'Reset to master', 'Go to source']);
  });
});
