import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from '@/db';
import { projectFileId } from '@/db/projectFiles';
import { compareWithLive, pagesToCompare } from '@/services/wpImport/compare';
import { itemId, parseReport, REPORT_FILE, serializeReport, type ImportReport, type ReportItem } from '@/services/wpImport/report';
import { filesTruthPath } from '@/utils/localMode';
import { localFetch } from '@/utils/sqLocalBase';

export type ReportState =
  | { status: 'loading' }
  | { status: 'none' } // not a WordPress import
  | { status: 'unreadable' }
  | { status: 'ready'; report: ImportReport };

/** The project's import report (.starquix/import-report.json): its checklist ticks and its "Compare with live site"
 *  run. Lives as long as the editor's sidebar: switching panels keeps a run going; closing the project stops it after
 *  the page in progress, and what was compared is saved. Every change is saved to the project's folder (its truth once
 *  open; the agent reads it there) through the instance's /__sq/local/import-report, like the folders manifest. */
export function useImportReport(projectId: string | null) {
  const [state, setState] = useState<ReportState>({ status: 'loading' });
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const latest = useRef<ImportReport | null>(null); // the report as last shown: a compare run keeps the ticks made meanwhile
  latest.current = state.status === 'ready' ? state.report : null;

  const save = useCallback(async (report: ImportReport) => {
    const saved = await localFetch('/__sq/local/import-report', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: filesTruthPath(projectId!), text: serializeReport(report) }) });
    if (!saved.ok) throw new Error('The report couldn’t be saved in the project.');
  }, [projectId]);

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
      const compared = await compareWithLive(state.report, previewUrl, { onProgress: (done, total) => setProgress([done, total]), signal: run.signal });
      const ticked = new Set((latest.current?.items ?? []).filter((i) => i.done).map(itemId));
      const next = { ...compared, items: compared.items.map((i) => (ticked.has(itemId(i)) ? { ...i, done: true } : i)) };
      await save(next);
      if (!run.signal.aborted) setState({ status: 'ready', report: next });
    } catch (error) {
      if (!run.signal.aborted) setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      stop.current = null;
      if (!run.signal.aborted) setProgress(null);
    }
  }, [projectId, state, save]);

  /** Ticks an item off the checklist (or back on); saved at once. A failed save puts it back and says so. */
  const setDone = useCallback(async (item: ReportItem, done: boolean) => {
    const before = latest.current;
    if (!before || !projectId) return;
    const next = { ...before, items: before.items.map((i) => (itemId(i) === itemId(item) ? { ...i, done } : i)) };
    setState({ status: 'ready', report: next });
    setFailure(null);
    try { await save(next); } catch (error) {
      setState({ status: 'ready', report: before });
      setFailure(error instanceof Error ? error.message : String(error));
    }
  }, [projectId, save]);

  return { state, compare, progress, failure, setDone };
}
