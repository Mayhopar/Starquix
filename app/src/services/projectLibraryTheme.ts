import { db } from '@/db';

/** The project's ⌘K theme lives in the per-project theme table under a reserved row (no schema change). */
const rowId = (projectId: string) => `${projectId}:@active`;

export async function readProjectLibraryTheme(projectId: string): Promise<string | undefined> {
  return (await db.projectThemes.get(rowId(projectId)))?.themeId;
}

export async function saveProjectLibraryTheme(projectId: string, theme: string): Promise<void> {
  await db.projectThemes.put({ id: rowId(projectId), projectId, themeId: theme, enabled: true });
}

/** Uploads switched on in ⌘K for this project: one row per upload, `${projectId}:${themeId}` (deleteTheme removes
 *  them with the upload, and its ⌘Z puts them back). */
export async function readEnabledUploads(projectId: string): Promise<string[]> {
  return (await db.projectThemes.where('projectId').equals(projectId).toArray())
    .filter((r) => !r.id.startsWith(`${projectId}:@`) && r.enabled).map((r) => r.themeId); // `:@…` rows are reserved
}

/** Built-in library components deleted in Assets: hidden in this project, `${projectId}:@hidden:<path>` rows. */
const hiddenPrefix = (projectId: string) => `${projectId}:@hidden:`;

export async function readHiddenBuiltIns(projectId: string): Promise<string[]> {
  return (await db.projectThemes.where('projectId').equals(projectId).toArray())
    .filter((r) => r.id.startsWith(hiddenPrefix(projectId)) && r.enabled).map((r) => r.id.slice(hiddenPrefix(projectId).length));
}

export async function saveBuiltInsHidden(projectId: string, paths: string[], hidden: boolean): Promise<void> {
  await db.projectThemes.bulkPut(paths.map((path) => ({ id: hiddenPrefix(projectId) + path, projectId, themeId: '@hidden', enabled: hidden })));
}

export async function saveUploadEnabled(projectId: string, themeId: string, enabled: boolean): Promise<void> {
  await db.projectThemes.put({ id: `${projectId}:${themeId}`, projectId, themeId, enabled });
}
