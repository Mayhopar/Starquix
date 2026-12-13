import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { db } from '@/db';

vi.mock('@/services/ThemeProcessor', () => ({
  processThemeZip: vi.fn(),
  ThemeZipError: class extends Error {},
}));

import { ThemesLibraryProvider, useThemesLibrary } from '../ThemesLibraryContext';

let api: ReturnType<typeof useThemesLibrary>;
function Probe() {
  api = useThemesLibrary();
  return (
    <>
      <div data-testid="active">{api.activeTheme}</div>
      <div data-testid="themes">{api.themes.map((t) => t.name).join(',')}</div>
      <div data-testid="uploads">{api.enabledUploads.join(',')}</div>
      <div data-testid="hidden">{api.hiddenBuiltIns.join(',')}</div>
    </>
  );
}
const mount = (projectId: string) =>
  render(<ThemesLibraryProvider projectId={projectId}><Probe /></ThemesLibraryProvider>);
const row = (projectId: string) => db.projectThemes.get(`${projectId}:@active`);
const putTheme = (id: string, name: string) => {
  const now = new Date();
  return db.themes.put({ id, name, slug: name, componentCount: 2, createdAt: now, updatedAt: now });
};

describe('ThemesLibraryProvider — the project theme (⌘K)', () => {
  beforeEach(async () => {
    await Promise.all([db.themes.clear(), db.projectThemes.clear()]);
  });

  it('a project with no saved theme (from before themes) opens on Classic, without writing', async () => {
    mount('p1');
    await waitFor(() => expect(screen.getByTestId('active').textContent).toBe('classic'));
    expect(await row('p1')).toBeUndefined();
  });

  it('an upload picked before uploads had their own switch: that upload on, no built-in, saved that way', async () => {
    await putTheme('t1', 'import-basic');
    await db.projectThemes.put({ id: 'p1:@active', projectId: 'p1', themeId: 'upload:t1', enabled: true });
    mount('p1');
    await waitFor(() => expect(screen.getByTestId('active').textContent).toBe('none'));
    expect(screen.getByTestId('uploads').textContent).toBe('t1');
    expect(screen.getByTestId('themes').textContent).toBe('import-basic');
    await waitFor(async () => expect((await row('p1'))?.themeId).toBe('none'));
    expect(await db.projectThemes.get('p1:t1')).toMatchObject({ themeId: 't1', enabled: true });
  });

  it('upload switches are per project; both built-ins can be off', async () => {
    await putTheme('t1', 'kit');
    mount('p1');
    await waitFor(() => expect(screen.getByTestId('active').textContent).toBe('classic'));
    await act(() => api.setUploadEnabled('t1', true));
    await act(() => api.setActiveTheme('none'));
    expect(screen.getByTestId('uploads').textContent).toBe('t1');
    expect((await row('p1'))?.themeId).toBe('none');
    await act(() => api.setUploadEnabled('t1', false));
    expect(screen.getByTestId('uploads').textContent).toBe('');
    expect(await db.projectThemes.get('p1:t1')).toMatchObject({ enabled: false });
    await act(() => api.setUploadEnabled('t1', true));
    const other = await db.projectThemes.where('projectId').equals('p2').toArray();
    expect(other).toEqual([]);
  });

  it('a saved upload that no longer exists falls back to Starquix and is repaired', async () => {
    await db.projectThemes.put({ id: 'p1:@active', projectId: 'p1', themeId: 'upload:gone', enabled: true });
    mount('p1');
    await waitFor(() => expect(screen.getByTestId('active').textContent).toBe('starquix'));
    await waitFor(async () => expect((await row('p1'))?.themeId).toBe('starquix'));
  });

  it('built-ins deleted in Assets stay hidden for this project only, and are never read as uploads', async () => {
    mount('p1');
    await waitFor(() => expect(screen.getByTestId('active').textContent).toBe('classic'));
    await act(() => api.setBuiltInsHidden(['library/Hero2.astro', 'library/Hero3.astro'], true));
    expect(screen.getByTestId('hidden').textContent).toBe('library/Hero2.astro,library/Hero3.astro');
    await act(() => api.setBuiltInsHidden(['library/Hero3.astro'], false));
    expect(screen.getByTestId('hidden').textContent).toBe('library/Hero2.astro');
    cleanup();
    mount('p1'); // reopened: read back from the database
    await waitFor(() => expect(screen.getByTestId('hidden').textContent).toBe('library/Hero2.astro'));
    expect(screen.getByTestId('uploads').textContent).toBe('');
    cleanup();
    mount('p2');
    await waitFor(() => expect(screen.getByTestId('active').textContent).toBe('classic'));
    expect(screen.getByTestId('hidden').textContent).toBe('');
  });

  it('deleting an upload that is on removes it from the project; the built-in choice stays', async () => {
    await putTheme('t1', 'kit');
    mount('p1');
    await waitFor(() => expect(screen.getByTestId('active').textContent).toBe('classic'));
    await act(() => api.setUploadEnabled('t1', true));
    await act(() => api.deleteTheme('t1'));
    expect(screen.getByTestId('uploads').textContent).toBe('');
    expect(screen.getByTestId('active').textContent).toBe('classic');
    expect(await db.projectThemes.get('p1:t1')).toBeUndefined();
  });

  // Owner 2026-11-10: delete anything AND undo — the ⌘Z deleteTheme hands back restores every row it removed or moved.
  it('the delete returns its ⌘Z: the upload, its components and files, and every project using it come back', async () => {
    await putTheme('t1', 'kit');
    await db.themeComponents.put({ id: 't1:Hero', themeId: 't1', name: 'Hero', path: 'Hero.astro', html: '<h1/>', source: '', dependencies: [] } as never);
    await db.themeFiles.put({ id: 't1:a.css', themeId: 't1', path: 'a.css', content: 'a', isText: true } as never);
    mount('p1');
    await waitFor(() => expect(screen.getByTestId('active').textContent).toBe('classic'));
    await act(() => api.setUploadEnabled('t1', true));
    let undo!: () => Promise<void>;
    await act(async () => { undo = await api.deleteTheme('t1'); });
    expect(await db.themes.get('t1')).toBeUndefined();
    await act(() => undo());
    expect(screen.getByTestId('themes').textContent).toBe('kit');
    expect(screen.getByTestId('uploads').textContent).toBe('t1');
    expect(await db.projectThemes.get('p1:t1')).toMatchObject({ enabled: true });
    expect(await db.themeComponents.get('t1:Hero')).toBeTruthy();
    expect(await db.themeFiles.get('t1:a.css')).toBeTruthy();
  });
});
