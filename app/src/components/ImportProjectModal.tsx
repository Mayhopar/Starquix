// src/components/ImportProjectModal.tsx
// "Import project": copy an Astro folder in as a files-truth project.
// The Window recipe (culture.md): a folder + a name, Import in the footer, ✕ closes. A folder pick needs a
// webkitdirectory input, which ui/Dropzone does not expose.
// Desktop only (experiment): a website URL instead of a folder — captured by the desktop app (services/wpImport).
import React, { useCallback, useRef, useState } from 'react';
import { Button, Field, Labeled, OperationNotice, Row } from '@/components/ui';
import { Block, Form, Pane, Prop, Status, Window } from '@/components/DeployModal/publishParts';
import { entriesFromFileList } from '@/services/projectImport/processFolder';
import { isSkippedDir, stripPickedFolderPaths } from '@/services/projectImport/importValidation';
import { importFilesTruthProject } from '@/services/projectImport/createFilesTruthProject';
import { importFeedback } from '@/services/projectImport/importFeedback';
import { capturedOf, desktopWpImport, importFailure, importFromUrl, importMinutes, normalizeSiteUrl, pagesTaken, progressLabel, type ImportProgress, type PageGroup } from '@/services/wpImport/importFromUrl';
import { plural } from '@/utils/plural';
import type { IssueCopy } from '@/utils/operationIssue';
import headerImage from '@/assets/images/windows/import.webp';

interface ImportProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported: (projectId: string) => void;
}

type State = 'idle' | 'reading' | 'importing' | 'capturing' | 'choosing' | 'error';

export const ImportProjectModal: React.FC<ImportProjectModalProps> = ({ isOpen, onClose, onImported }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [progress, setProgress] = useState<ImportProgress>({ phase: 'finding' });
  const stop = useRef<AbortController | null>(null); // the website import under way
  // A big site: the groups of pages it found, the ones still ticked, and the import waiting for the answer.
  const [groups, setGroups] = useState<PageGroup[]>([]);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const answer = useRef<((keys: string[]) => void) | null>(null);
  const autoName = useRef('');
  const [state, setState] = useState<State>('idle');
  const [error, setError] = useState<IssueCopy | null>(null);
  const canImportUrl = desktopWpImport() !== null;

  const reset = useCallback(() => {
    setFiles([]); setName(''); setUrl(''); setProgress({ phase: 'finding' }); autoName.current = ''; setState('idle'); setError(null);
    setGroups([]); answer.current = null;
  }, []);
  // A folder import can't be stopped (#29): the window stays until it lands or fails. A website import can: closing the
  // window cancels it (it used to go on and open the project).
  const folderBusy = state === 'reading' || state === 'importing';
  const busy = folderBusy || state === 'capturing';
  const handleClose = useCallback(() => { if (folderBusy) return; stop.current?.abort(); reset(); onClose(); }, [folderBusy, reset, onClose]);

  const handlePick = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? []);
    if (list.length === 0) return;
    setFiles(list);
    const rel = (list[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    setName(rel.split('/')[0] || 'Imported project');
    setError(null);
  }, []);

  // The project is named after the site's host until the user types a name of their own.
  const handleUrl = useCallback((value: string) => {
    setUrl(value);
    setError(null);
    try {
      const host = new URL(normalizeSiteUrl(value)).hostname;
      setName((prev) => { if (prev && prev !== autoName.current) return prev; autoName.current = host; return host; });
    } catch { /* still typing */ }
  }, []);

  const handleImport = useCallback(async () => {
    if (answer.current) { // the choice is made: the import goes on
      answer.current([...ticked]);
      answer.current = null;
      setState('capturing');
      return;
    }
    if (url.trim()) {
      if (!name.trim()) return;
      setState('capturing');
      setError(null);
      const { signal } = (stop.current = new AbortController());
      try {
        const choose = (found: PageGroup[]) => new Promise<string[]>((resolve) => {
          setGroups(found); setTicked(new Set(found.map((g) => g.key))); answer.current = resolve; setState('choosing');
        });
        const r = await importFromUrl(normalizeSiteUrl(url), name.trim(), { onProgress: setProgress, signal, choose });
        if (signal.aborted) return; // cancelled during the last write: the project is in the list, not opened
        reset();
        onImported(r.projectId);
      } catch (err) {
        if (signal.aborted) return;
        console.error('[Import] Website failed', err);
        setError(importFailure(err));
        setState('error');
      }
      return;
    }
    if (files.length === 0 || !name.trim()) return;
    setState('reading');
    setError(null);
    let phase: 'read' | 'import' = 'read';
    try {
      const entries = await entriesFromFileList(files);
      phase = 'import';
      setState('importing');
      // Files-truth (Phase 6): the folder is copied in AS-IS and boots in
      // the desktop instance — no conversion.
      const r = await importFilesTruthProject(entries, name.trim());
      console.info('[import] done', r);
      const projectId = r.projectId;
      reset();
      onImported(projectId);
    } catch (err) {
      console.error('[Import] Failed', err);
      setError(importFeedback(err, phase));
      setState('error');
    }
  }, [files, name, url, ticked, reset, onImported]);

  const taking = pagesTaken(groups, ticked);
  // The import's own rule (prepareImportMetadata), so node_modules and the like don't count (#47).
  const importable = stripPickedFolderPaths(files.map((file) => (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name))
    .filter((path) => !isSkippedDir(path)).length;

  return (
    <Window isOpen={isOpen} onClose={handleClose} title="Import project" closeButton closeDisabled={folderBusy} image={headerImage} imagePosition="center 47%">
      <Pane footer={<>
        <Status>{state === 'choosing' && `About ${importMinutes(capturedOf(groups, ticked))} min`}</Status>
        <Button
          variant="primary"
          size="lg"
          onClick={handleImport}
          disabled={(files.length === 0 && !url.trim()) || !name.trim()}
          loading={busy}
          label={state === 'reading' ? 'Reading…' : state === 'importing' ? 'Importing…'
            : state === 'capturing' ? progressLabel(progress)
              : state === 'choosing' ? `Import ${plural(taking, 'page')}` : 'Import'}
        />
      </>}>
        {state === 'choosing' ? (
          <Block>{/* a dense list inside a window stays panel-style (culture.md) */}
            {groups.map((g) => (
              <Row key={g.key} title={g.name} size="sm" className="px-2" hover={false} rightText={String(g.pages)}
                left={[{ type: 'checkbox', checked: ticked.has(g.key), 'aria-label': g.name,
                  onChange: (on) => setTicked((prev) => { const next = new Set(prev); if (on) next.add(g.key); else next.delete(g.key); return next; }) }]} />
            ))}
          </Block>
        ) : (
          <Form>
            <input
              ref={inputRef}
              type="file"
              data-testid="import-folder-input"
              className="hidden"
              multiple
              onChange={handlePick}
              {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            />
            <Prop label="Folder" value={files.length > 0 ? `${importable} files selected` : null} placeholder="No folder chosen"
              caption={url.trim() ? null : 'Skips node_modules, .git and build output. Up to 2,000 files / 500 MB.'}
              actions={<Button variant="outline" size="md" label="Choose folder…" disabled={busy} onClick={() => inputRef.current?.click()} />} />
            {canImportUrl && (
              <Labeled label="Website URL" caption={url.trim() ? 'Copies what a browser shows: pages, images and fonts — not the site’s scripts. Up to 500 pages.' : null}>
                <Field size="lg" type="text" value={url} onChange={handleUrl} aria-label="Website URL" disabled={busy} placeholder="https://example.com" />
              </Labeled>
            )}
            <Labeled label="Project name">
              <Field size="lg" type="text" value={name} onChange={setName} aria-label="Project name" disabled={busy} placeholder="My site" />
            </Labeled>
            {error && <OperationNotice title={error.title} detail={error.detail} />}
          </Form>
        )}
      </Pane>
    </Window>
  );
};
