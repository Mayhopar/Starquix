// The project's section libraries, in the ⌘K tab row (docs/plans/2026-11-08-theme-selector-design.md): each library has
// an on/off checkbox for this project (Starquix and Classic share section names, so at most one of them is on), upload
// a ZIP (system file chooser — no window on top of ⌘K), and a trash: an upload is deleted everywhere (⌘Z brings it
// back), a built-in is switched off in this project.
import React, { useCallback, useRef, useState } from 'react';
import { ChevronDownIcon, TrashIcon, UploadIcon } from '@/assets/icons';
import { Button, Menu, MenuItem, Row } from '@/components/ui';
import { useThemesLibrary } from '@/context/ThemesLibraryContext';
import { useOptionalUndoContext } from '@/context/UndoContext';
import { ThemeZipError } from '@/services/ThemeProcessor';
import type { IssueCopy } from '@/utils/operationIssue';
import { BUILT_IN_THEMES, NO_LIBRARY_THEME } from '@/utils/libraryThemes';

const MAX_ZIP_BYTES = 10 * 1024 * 1024;

/** Upload through the system file chooser; the new library is switched on in this project. */
export function useThemeUpload() {
  const { uploadNewTheme, setUploadEnabled } = useThemesLibrary();
  const inputRef = useRef<HTMLInputElement>(null);
  const [issue, setIssue] = useState<IssueCopy | null>(null);
  const [busy, setBusy] = useState(false);
  const choose = useCallback(() => inputRef.current?.click(), []);
  const onChange = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same ZIP can be picked again after a fix
    if (!file) return;
    const title = `${file.name} was not added.`;
    if (!file.name.toLowerCase().endsWith('.zip')) return setIssue({ title, detail: 'Choose a ZIP file.' });
    if (file.size > MAX_ZIP_BYTES) return setIssue({ title, detail: 'Choose a ZIP file smaller than 10 MB.' });
    setIssue(null);
    setBusy(true);
    try {
      await setUploadEnabled(await uploadNewTheme(file.name.replace(/\.zip$/i, ''), file), true);
    } catch (err) {
      console.error('Theme upload failed:', err);
      // Only the ZIP checks' own messages are shown; anything else (storage, a broken archive) stays generic.
      setIssue({ title, detail: err instanceof ThemeZipError ? err.message : 'Check the ZIP and try again.' });
    } finally {
      setBusy(false);
    }
  }, [setUploadEnabled, uploadNewTheme]);
  const input = (
    <input ref={inputRef} type="file" accept=".zip,application/zip" hidden onChange={onChange}
      data-testid="theme-upload-input" />
  );
  return { input, choose, issue, busy };
}

export const ThemePicker: React.FC<{ onUpload: () => void; uploading: boolean }> = ({ onUpload, uploading }) => {
  const { themes, activeTheme, setActiveTheme, enabledUploads, setUploadEnabled, deleteTheme, hiddenBuiltIns, setBuiltInsHidden } = useThemesLibrary();
  const [isOpen, setIsOpen] = useState(false);
  const undo = useOptionalUndoContext();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => { setIsOpen(false); }, []);
  const failed = (what: string) => (err: unknown) => console.error(`Failed to ${what} library:`, err);

  const label = [...BUILT_IN_THEMES.filter((t) => t.id === activeTheme), ...themes.filter((t) => enabledUploads.includes(t._id))]
    .map((t) => t.name).join(', ') || 'No libraries';
  const setBuiltIn = (id: string, on: boolean) => { setActiveTheme(on ? id : NO_LIBRARY_THEME).catch(failed('switch')); };
  // At once — ⌘Z brings the upload back (owner 2026-11-10: delete anything AND undo). Its rows live outside the doc,
  // so the undo entry replays them as a side effect, committed right away (no doc transaction will).
  const remove = (themeId: string) => {
    const forward = () => deleteTheme(themeId);
    forward().then((restore) => undo?.takeSnapshot({
      reverse: () => { restore().catch(failed('restore')); },
      forward: () => { forward().catch(failed('delete')); },
    }, undefined, true)?.()).catch(failed('delete'));
  };

  // One row per library: the checkbox (or a click on the row) switches it, the hover trash removes it. The menu stays
  // open, so several libraries can be switched in one go.
  const libraryRow = (key: string, name: string, on: boolean, toggle: (on: boolean) => void, trash: { title: string; act: () => void } | null) => (
    <Row
      key={key}
      size="sm"
      className="px-3 py-2 text-xs"
      title={name}
      onClick={() => toggle(!on)}
      left={[{ type: 'checkbox', checked: on, onChange: toggle, 'aria-label': `Show ${name}` }]}
      rowProps={{ role: 'menuitemcheckbox', 'aria-checked': on, tabIndex: 0,
        onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(!on); } } }}
      right={trash ? [{ type: 'custom', unboxed: true, showOnHover: true, node: (
        <Button variant="ghost" size="sm" iconOnly title={trash.title} aria-label={`${trash.title}: ${name}`}
          icon={<TrashIcon className="w-4 h-4" />}
          onClick={(e) => { e.stopPropagation(); trash.act(); }} />
      ) }] : undefined}
    />
  );

  return (
    <>
      <Button
        ref={triggerRef}
        variant="ghost"
        size="sm"
        label={label}
        iconRight={<ChevronDownIcon className="w-4 h-4" />}
        loading={uploading}
        aria-label={`Libraries: ${label}`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        title="Libraries shown in ⌘K and Assets"
        onClick={() => (isOpen ? close() : setIsOpen(true))}
      />
      <Menu isOpen={isOpen} onClose={close} triggerRef={triggerRef} placement="bottom-end" width={240}>
        {BUILT_IN_THEMES.map((t) => {
          const on = activeTheme === t.id;
          return libraryRow(t.id, t.name, on, (next) => setBuiltIn(t.id, next),
            on ? { title: 'Remove from this project', act: () => setBuiltIn(t.id, false) } : null);
        })}
        {themes.length > 0 && <div className="border-t border-stroke my-1" />}
        {themes.map((t) => libraryRow(t._id, t.name, enabledUploads.includes(t._id),
          (next) => { setUploadEnabled(t._id, next).catch(failed('switch')); },
          { title: 'Delete library', act: () => remove(t._id) }))}
        <div className="border-t border-stroke mt-1 pt-1">
          {hiddenBuiltIns.length > 0 && (
            // Components deleted in Assets come back here (also ⌘Z right after the delete).
            <MenuItem label={`Show ${hiddenBuiltIns.length} deleted component${hiddenBuiltIns.length === 1 ? '' : 's'}`}
              onSelect={() => { setBuiltInsHidden(hiddenBuiltIns, false).catch(failed('restore')); }} />
          )}
          <MenuItem onSelect={() => { close(); onUpload(); }} label="Upload library…" icon={<UploadIcon className="w-4 h-4" />} />
        </div>
      </Menu>
    </>
  );
};
