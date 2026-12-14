// src/components/ImportProjectModal.tsx
// "Import project": copy an Astro folder in as a files-truth project.
// The Window recipe (culture.md): a folder + a name, Import in the footer, ✕ closes. A folder pick needs a
// webkitdirectory input, which ui/Dropzone does not expose.
// Desktop only (experiment): a WordPress tab next to "Astro website" — a site's URL, captured by the desktop app
// (services/wpImport). Each tab keeps its own source and name; the tabs wait while an import runs.
import React, { useCallback, useRef, useState } from 'react';
import { Button, Field, Labeled, OperationNotice, Row, Tabs } from '@/components/ui';
import { Block, Form, Pane, Prop, Status, Window } from '@/components/DeployModal/publishParts';
import { entriesFromFileList } from '@/services/projectImport/processFolder';
import { isSkippedDir, stripPickedFolderPaths } from '@/services/projectImport/importValidation';
import { importFilesTruthProject } from '@/services/projectImport/createFilesTruthProject';
import { importFeedback } from '@/services/projectImport/importFeedback';
import { capturedOf, desktopWpImport, importFailure, importFromUrl, importMinutes, normalizeSiteUrl, pagesTaken, progressLabel, type ImportProgress, type PageGroup } from '@/services/wpImport/importFromUrl';
import { plural } from '@/utils/plural';
import { count, countOnce } from '@/services/numbers';
import type { IssueCopy } from '@/utils/operationIssue';
import headerImage from '@/assets/images/windows/import.webp';

interface ImportProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported: (projectId: string) => void;
}

type State = 'idle' | 'reading' | 'importing' | 'capturing' | 'choosing' | 'error';
type Source = 'astro' | 'wordpress';
// 'wordpress' and the 'WordPress Import …' counts keep their old names so the numbers stay comparable; the tab takes any site.
const SOURCES = [{ value: 'astro', label: 'Astro website' }, { value: 'wordpress', label: 'Website address' }];
const NO_NAMES: Record<Source, string> = { astro: '', wordpress: '' };

export const ImportProjectModal: React.FC<ImportProjectModalProps> = ({ isOpen, onClose, onImported }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<Source>('astro');
  const [files, setFiles] = useState<File[]>([]);
  const [names, setNames] = useState(NO_NAMES); // the project's name, one per tab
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
  const wp = source === 'wordpress';
  const name = names[source];
  const setName = (value: string) => setNames((prev) => ({ ...prev, [source]: value }));

  const reset = useCallback(() => {
    setFiles([]); setNames(NO_NAMES); setUrl(''); setProgress({ phase: 'finding' }); autoName.current = ''; setState('idle'); setError(null);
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
    setNames((prev) => ({ ...prev, astro: rel.split('/')[0] || 'Imported project' }));
    setError(null);
  }, []);

  // The project is named after the site's host until the user types a name of their own.
  const handleUrl = useCallback((value: string) => {
    setUrl(value);
    setError(null);
    try {
      const host = new URL(normalizeSiteUrl(value)).hostname;
      setNames((prev) => {
        if (prev.wordpress && prev.wordpress !== autoName.current) return prev;
        autoName.current = host;
        return { ...prev, wordpress: host };
      });
    } catch { /* still typing */ }
  }, []);

  const handleImport = useCallback(async () => {
    if (answer.current) { // the choice is made: the import goes on
      answer.current([...ticked]);
      answer.current = null;
      setState('capturing');
      return;
    }
    if (wp) {
      if (!url.trim() || !name.trim()) return;
      setState('capturing');
      setError(null);
      const { signal } = (stop.current = new AbortController());
      try {
        const choose = (found: PageGroup[]) => new Promise<string[]>((resolve) => {
          setGroups(found); setTicked(new Set(found.map((g) => g.key))); answer.current = resolve; setState('choosing');
        });
        count('WordPress Import Started');
        const r = await importFromUrl(normalizeSiteUrl(url), name.trim(), { onProgress: setProgress, signal, choose });
        if (signal.aborted) return; // cancelled during the last write: the project is in the list, not opened
        reset();
        count('WordPress Import Finished'); countOnce('First Project');
        onImported(r.projectId);
      } catch (err) {
        if (signal.aborted) return;
        count('WordPress Import Failed');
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
      countOnce('First Project');
      onImported(projectId);
    } catch (err) {
      console.error('[Import] Failed', err);
      setError(importFeedback(err, phase));
      setState('error');
    }
  }, [wp, files, name, url, ticked, reset, onImported]);

  const taking = pagesTaken(groups, ticked);
  // The import's own rule (prepareImportMetadata), so node_modules and the like don't count (#47).
  const importable = stripPickedFolderPaths(files.map((file) => (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name))
    .filter((path) => !isSkippedDir(path)).length;

  return (
    <Window isOpen={isOpen} onClose={handleClose} title="Import project" closeButton closeDisabled={folderBusy} image={headerImage} imagePosition="center 47%">
      {canImportUrl && (
        <Tabs options={SOURCES} value={source} disabled={busy || state === 'choosing'} className="shrink-0 px-4 border-b border-stroke"
          onChange={(value) => { setSource(value as Source); setError(null); }} />
      )}
      <Pane footer={<>
        <Status>{state === 'choosing' && `About ${importMinutes(capturedOf(groups, ticked))} min`}</Status>
        <Button
          variant="primary"
          size="lg"
          onClick={handleImport}
          disabled={(wp ? !url.trim() : files.length === 0) || !name.trim()}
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
            {wp ? (
              <Labeled label="Website URL" caption="Any public website. Up to 500 pages.">
                <Field size="lg" type="text" value={url} onChange={handleUrl} aria-label="Website URL" disabled={busy} placeholder="https://example.com" />
              </Labeled>
            ) : (<>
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
                caption="Up to 2,000 files, 500 MB."
                actions={<Button variant="outline" size="md" label="Choose folder…" disabled={busy} onClick={() => inputRef.current?.click()} />} />
            </>)}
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
