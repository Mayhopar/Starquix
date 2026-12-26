/**
 * Repo mode (VITE_SQ_REPO=1, packages/starquix, docs/plans/2026-12-21-npm-package-design.md): `npx starquix` in a
 * user's Astro repo serves this build. It is the web demo build (webDesktop.ts over HTTP) with one project, the repo:
 * no project list, no session gate (the host is always active), no analytics.
 *
 * The repo is already on disk: desktopDriver's open finds `exists` true (no seed) and mirrors the disk snapshot in, as
 * for any desktop project. That mirror runs after the editor mounted from the Dexie rows, so the first run in a browser
 * fills them first: an editor mounted on no files invents a Home page the repo does not have.
 */
import { db } from '@/db';
import { listProjectFilePaths, putProjectFiles } from '@/db/projectFiles';
import { decode } from './webDesktop';
import { markFilesTruth } from '@/utils/localMode';

export { isRepoMode } from './repoFlag';

interface RepoInfo { id: string; name: string }

/** The repo's project id, its row created on the first run in this browser. */
export async function openRepoProject(base = import.meta.env.VITE_SQ_WEB_API || '/api'): Promise<string> {
  const r = await fetch(`${base}/repo`, { credentials: 'same-origin' });
  if (!r.ok) throw new Error(`starquix host answered ${r.status}`);
  const { id, name } = await r.json() as RepoInfo;
  if (!await db.projects.get(id)) {
    const now = new Date();
    // A second tab may add it first: its row is as good as ours.
    await db.projects.add({ id, name, pagesTree: [], filesTruth: true, createdAt: now, updatedAt: now }).catch(() => {});
  }
  if (!(await listProjectFilePaths(id)).length) {
    const files = await fetch(`${base}/repo/files`, { credentials: 'same-origin' });
    if (!files.ok) throw new Error(`starquix host answered ${files.status}: ${await files.text().catch(() => '')}`);
    const tree = decode(await files.json()) as Record<string, Uint8Array>;
    await putProjectFiles(id, Object.entries(tree).map(([path, content]) => ({ path, content })));
  }
  markFilesTruth(id);
  return id;
}
