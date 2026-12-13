import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeZipError } from '@/services/ThemeProcessor';

const undoDelete = vi.fn(async () => {});
const undo = vi.hoisted(() => ({ commit: vi.fn(), take: vi.fn() }));
vi.mock('@/context/UndoContext', () => ({ useOptionalUndoContext: () => ({ takeSnapshot: undo.take }) }));
const lib = {
  themes: [{ _id: 't1', name: 'Agency kit', slug: 'agency-kit', componentCount: 3, createdAt: '' }],
  activeTheme: 'starquix',
  setActiveTheme: vi.fn(async () => {}),
  enabledUploads: [] as string[],
  setUploadEnabled: vi.fn(async () => {}),
  hiddenBuiltIns: [] as string[],
  setBuiltInsHidden: vi.fn(async () => {}),
  deleteTheme: vi.fn(async () => undoDelete),
  uploadNewTheme: vi.fn(async () => 'new-id'),
};
vi.mock('@/context/ThemesLibraryContext', () => ({ useThemesLibrary: () => lib }));

import { ThemePicker, useThemeUpload } from '../ThemePicker';

function Harness() {
  const upload = useThemeUpload();
  return (
    <>
      <ThemePicker onUpload={upload.choose} uploading={upload.busy} />
      {upload.input}
      {upload.issue && <div role="alert">{upload.issue.title} {upload.issue.detail}</div>}
    </>
  );
}
const open = () => fireEvent.click(screen.getByRole('button', { name: /^Libraries: / }));
const row = (name: string) => screen.getByRole('menuitemcheckbox', { name: new RegExp(name) });
const pickZip = (file: File) => act(async () => {
  fireEvent.change(screen.getByTestId('theme-upload-input'), { target: { files: [file] } });
});

describe('ThemePicker (⌘K tab row)', () => {
  beforeEach(() => { vi.clearAllMocks(); lib.activeTheme = 'starquix'; lib.enabledUploads = []; lib.hiddenBuiltIns = []; });

  it('lists every library with its on/off checkbox; the button names the ones that are on', () => {
    lib.enabledUploads = ['t1'];
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Libraries: Starquix, Agency kit' })).toBeInTheDocument();
    open();
    expect(screen.getAllByRole('menuitemcheckbox').map((m) => [m.textContent?.trim(), m.getAttribute('aria-checked')]))
      .toEqual([['Starquix', 'true'], ['Classic', 'false'], ['Agency kit', 'true']]);
    expect(screen.getByRole('menuitem', { name: /Upload library…/ })).toBeInTheDocument();
  });

  it('Starquix and Classic: checking one switches to it, unchecking the one that is on leaves none; the menu stays open', () => {
    render(<Harness />);
    open();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show Classic' }));
    expect(lib.setActiveTheme).toHaveBeenLastCalledWith('classic');
    fireEvent.click(row('Starquix'));
    expect(lib.setActiveTheme).toHaveBeenLastCalledWith('none');
    expect(screen.getAllByRole('menuitemcheckbox')).toHaveLength(3);
  });

  it('an upload switches on and off for this project only', () => {
    render(<Harness />);
    open();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show Agency kit' }));
    expect(lib.setUploadEnabled).toHaveBeenLastCalledWith('t1', true);
    expect(lib.deleteTheme).not.toHaveBeenCalled();
  });

  it('components deleted in Assets come back from the menu; with none deleted there is no such item', () => {
    render(<Harness />);
    open();
    expect(screen.queryByRole('menuitem', { name: /deleted component/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Libraries: / })); // close
    lib.hiddenBuiltIns = ['library/Hero2.astro', 'library/Hero3.astro'];
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show 2 deleted components' }));
    expect(lib.setBuiltInsHidden).toHaveBeenCalledWith(['library/Hero2.astro', 'library/Hero3.astro'], false);
  });

  it('the trash on a built-in that is on removes it from this project; one that is off has no trash', () => {
    render(<Harness />);
    open();
    expect(screen.queryByRole('button', { name: 'Remove from this project: Classic' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove from this project: Starquix' }));
    expect(lib.setActiveTheme).toHaveBeenCalledWith('none');
  });

  // Owner 2026-11-10: delete anything AND undo — the upload goes at once and ⌘Z brings it back (rows outside the doc).
  it('deleting an upload acts at once — no question — and ⌘Z / ⇧⌘Z replay it', async () => {
    undo.take.mockReturnValue(undo.commit);
    render(<Harness />);
    open();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete library: Agency kit' })); });
    expect(lib.deleteTheme).toHaveBeenCalledWith('t1');
    expect(screen.queryByText('Delete Agency kit?')).toBeNull();
    expect(undo.commit).toHaveBeenCalledTimes(1);
    const [effect, , deferred] = undo.take.mock.calls[0] as [{ reverse: () => void; forward: () => void }, unknown, boolean];
    expect(deferred).toBe(true);
    effect.reverse(); expect(undoDelete).toHaveBeenCalledTimes(1);
    effect.forward(); expect(lib.deleteTheme).toHaveBeenCalledTimes(2);
  });

  it('a ZIP upload is switched on in this project; a non-ZIP gets an inline notice, nothing stored', async () => {
    render(<Harness />);
    await pickZip(new File(['x'], 'kit.txt', { type: 'text/plain' }));
    expect(screen.getByRole('alert')).toHaveTextContent('kit.txt was not added. Choose a ZIP file.');
    expect(lib.uploadNewTheme).not.toHaveBeenCalled();

    const zip = new File(['PK'], 'Agency kit 2.zip', { type: 'application/zip' });
    await pickZip(zip);
    expect(lib.uploadNewTheme).toHaveBeenCalledWith('Agency kit 2', zip);
    expect(lib.setUploadEnabled).toHaveBeenCalledWith('new-id', true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a ZIP check\'s own reason, and never a raw storage/library error', async () => {
    lib.uploadNewTheme.mockRejectedValueOnce(new ThemeZipError('Too many files (501). Maximum is 500.'));
    render(<Harness />);
    await pickZip(new File(['PK'], 'big.zip'));
    expect(screen.getByRole('alert')).toHaveTextContent('big.zip was not added. Too many files (501). Maximum is 500.');

    lib.uploadNewTheme.mockRejectedValueOnce(new Error('QuotaExceededError: IDBDatabase 0x1f'));
    await pickZip(new File(['PK'], 'kit.zip'));
    expect(screen.getByRole('alert')).toHaveTextContent('kit.zip was not added. Check the ZIP and try again.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('IDBDatabase');
    expect(lib.setUploadEnabled).not.toHaveBeenCalled();
  });
});
