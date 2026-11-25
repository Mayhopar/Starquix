import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from '@/db';
import { desktopDriver, isDesktop } from '@/services/desktopDriver';
import { projectFileId } from '@/db/projectFiles';
import { compareWithLive, pagesToCompare } from '@/services/wpImport/compare';
import { parseReport, REPORT_FILE, serializeReport, type ImportReport } from '@/services/wpImport/report';
import { filesTruthPath } from '@/utils/localMode';
import { localFetch } from '@/utils/sqLocalBase';

export type ReportState =
  | { status: 'loading' }
  | { status: 'none' } // not a WordPress import
  | { status: 'unreadable' }
  | { status: 'ready'; report: ImportReport };

/** The project's import report (.starquix/import-report.json) and its "Compare with live site" run. Lives as long as
 *  the editor's sidebar: switching panels keeps a run going; closing the project stops it after the page in progress,
 *  and what was compared is saved — to the project's folder (its truth once open; the agent reads it there) through the
 *  instance's /__sq/local/import-report, like the folders manifest. */
export function useImportReport(projectId: string | null) {
  const [state, setState] = useState<ReportState>({ status: 'loading' });
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const [agents, setAgents] = useState({ claude: false, codex: false });
  const ready = state.status === 'ready';
  // The coding agents a task can be sent to (signed in, asked of each CLI); none outside the desktop app.
  useEffect(() => {
    if (!ready || !isDesktop()) return undefined;
    let live = true;
    desktopDriver.agentsSignedIn().then((a) => { if (live) setAgents(a); }).catch(() => {});
    return () => { live = false; };
  }, [ready]);

  useEffect(() => {
    let live = true;
    const done = () => { live = false; stop.current?.abort(); };
    if (!projectId) { setState({ status: 'none' }); return done; }
    setState({ status: 'loading' });
    db.projectFiles.get(projectFileId(projectId, REPORT_FILE)).then((row) => {
      if (!live) return;
      if (!row) { setState({ status: 'none' }); return; }
      const report = parseReport(new TextDecoder().decode(row.content));
      setState(report ? { status: 'ready', report } : { status: 'unreadable' });
    }).catch(() => { if (live) setState({ status: 'unreadable' }); });
    return done;
  }, [projectId]);

  const compare = useCallback(async (previewUrl: string) => {
    if (!projectId || state.status !== 'ready' || stop.current) return;
    const run = new AbortController();
    stop.current = run;
    setFailure(null);
    setProgress([0, pagesToCompare(state.report).length]);
    try {
      const next = await compareWithLive(state.report, previewUrl, { onProgress: (done, total) => setProgress([done, total]), signal: run.signal });
      const saved = await localFetch('/__sq/local/import-report', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: filesTruthPath(projectId), text: serializeReport(next) }) });
      if (!saved.ok) throw new Error('The comparison couldn’t be saved in the project.');
      if (!run.signal.aborted) setState({ status: 'ready', report: next });
    } catch (error) {
      if (!run.signal.aborted) setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      stop.current = null;
      if (!run.signal.aborted) setProgress(null);
    }
  }, [projectId, state]);

  return { state, compare, progress, failure, agents };
}
