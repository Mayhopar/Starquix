/**
 * Files-truth export (Phase 2 Task 2.5): the project IS its files — zip the
 * Dexie rows as-is. No generator, no theme bundling: what boots is what ships.
 */
import JSZip from 'jszip';
import { db } from '@/db';
import type * as Y from 'yjs';
import { inspectAcceptedProject } from '@/services/durableEdits/acceptance';
import { selectProjectId } from '@/store/selectors';
import { parseKey } from '@/store/types';
import { assertNoUnpushedInstanceOverlays, InstanceOverlayExportError } from './instanceOverlayGuard';
import { isComponentPageFile } from '@/utils/componentPages';

/** The copy ids the site's pages render (hooks/useLocalInstance renderedCopyIds), armed by the Editor while its
 *  instance runs. */
let renderedCopies: (() => Promise<Set<string>>) | null = null;
export const armRenderedCopies = (read: typeof renderedCopies) => { renderedCopies = read; };

async function readExportRows(projectId: string, doc: Y.Doc) {
  const { rows, refused } = await inspectAcceptedProject(projectId, async () => {
    if (!doc || selectProjectId(doc) !== projectId) throw new Error('The project document is not available for export.');
    const rows = await db.projectFiles.where('projectId').equals(projectId).toArray();
    const text = new TextDecoder();
    try {
      assertNoUnpushedInstanceOverlays(doc, new Map(rows.filter(r => r.isText && r.path.endsWith('.astro')).map(r => [r.path, text.decode(r.content)])));
      return { rows, refused: null };
    } catch (e) { if (e instanceof InstanceOverlayExportError) return { rows, refused: e }; throw e; }
  });
  if (refused) { // pages are read outside the write lane: edits keep saving meanwhile
    const shown = await renderedCopies?.().catch(() => null);
    if (!shown) throw refused; // unarmed, or a page unread: a removed copy is unproven
    // A copy no page renders was removed (its tag deleted, its page gone): its edit shows nowhere and can't be selected
    // to Push/Reset (owner 2026-12-13). Skipped, never deleted: Undo brings the copy and the edit back.
    const [first, ...rest] = refused.edits.filter(e => { const p = parseKey(e.key); return p?.type !== 'source' || !p.placement || shown.has(p.placement); });
    if (first) throw new InstanceOverlayExportError([first, ...rest]);
  }
  return rows;
}

/** Publish to Cloudflare builds the folder on disk in main: the same Export guard, no zip (docs/plans/2026-10-16-cloudflare-one-click-design.md, ledger 38). */
export async function assertPublishable(projectId: string, doc: Y.Doc): Promise<void> {
  await readExportRows(projectId, doc);
}

export async function buildFilesTruthZip(projectId: string, doc: Y.Doc): Promise<Blob> {
  const rows = await readExportRows(projectId, doc);
  if (rows.length === 0) throw new Error('Project has no files');
  const zip = new JSZip();
  for (const r of rows) {
    const safe = r.path.replace(/\\/g, '/').split('/').filter((p) => p && p !== '..' && p !== '.').join('/');
    // A component page is editor workspace: it never ships (2026-12-18). The
    // components made on it are ordinary files and ship as they are.
    if (!safe || safe.startsWith('node_modules/') || safe.startsWith('.sq/') || isComponentPageFile(safe)) continue;
    zip.file(safe, r.content);
  }
  return zip.generateAsync({ type: 'blob' });
}

export async function downloadFilesTruthZip(projectId: string, projectName: string, doc: Y.Doc): Promise<void> {
  const blob = await buildFilesTruthZip(projectId, doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${projectName.replace(/[/\\:*?"<>|]/g, '-').replace(/^\.+/, '') || 'project'}.zip`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The deploy input over the rows: every file as its exact bytes (decoding
 *  "text" rows dropped a BOM and turned non-UTF-8 bytes into U+FFFD). */
export async function projectFilesAsArtifacts(projectId: string, projectName: string, doc: Y.Doc): Promise<{
  projectName: string;
  files: Array<{ path: string; content: string }>;
  binaries: Array<{ path: string; data: Uint8Array }>;
}> {
  const rows = await readExportRows(projectId, doc);
  if (rows.length === 0) throw new Error('Project has no files');
  const binaries = rows.filter((r) => !r.path.startsWith('node_modules/') && !r.path.startsWith('.sq/') && !isComponentPageFile(r.path))
    .map((r) => ({ path: r.path, data: r.content }));
  return { projectName, files: [], binaries };
}
