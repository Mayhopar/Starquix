// src/components/ImportProjectModal.tsx
// "Import project": copy an Astro folder in as a files-truth project.
// The Window recipe (culture.md): a folder + a name, Import in the footer, ✕ closes. A folder pick needs a
// webkitdirectory input, which ui/Dropzone does not expose.
import React, { useCallback, useRef, useState } from 'react';
import { Button, Field, Labeled, OperationNotice } from '@/components/ui';
import { Form, Pane, Prop, Spacer, Window } from '@/components/DeployModal/publishParts';
import { entriesFromFileList } from '@/services/projectImport/processFolder';
import { isSkippedDir, stripPickedFolderPaths } from '@/services/projectImport/importValidation';
import { importFilesTruthProject } from '@/services/projectImport/createFilesTruthProject';
import { importFeedback } from '@/services/projectImport/importFeedback';
import type { IssueCopy } from '@/utils/operationIssue';
import headerImage from '@/assets/images/windows/import.webp';

interface ImportProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported: (projectId: string) => void;
}

type State = 'idle' | 'reading' | 'importing' | 'error';

export const ImportProjectModal: React.FC<ImportProjectModalProps> = ({ isOpen, onClose, onImported }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [name, setName] = useState('');
  const [state, setState] = useState<State>('idle');
  const [error, setError] = useState<IssueCopy | null>(null);

  const reset = useCallback(() => { setFiles([]); setName(''); setState('idle'); setError(null); }, []);
  const busy = state === 'reading' || state === 'importing';
  // A running import can't be stopped (#29): the window stays until it lands or fails.
  const handleClose = useCallback(() => { if (!busy) { reset(); onClose(); } }, [busy, reset, onClose]);

  const handlePick = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? []);
    if (list.length === 0) return;
    setFiles(list);
    const rel = (list[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    setName(rel.split('/')[0] || 'Imported project');
    setError(null);
  }, []);

  const handleImport = useCallback(async () => {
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
  }, [files, name, reset, onImported]);

  // The import's own rule (prepareImportMetadata), so node_modules and the like don't count (#47).
  const importable = stripPickedFolderPaths(files.map((file) => (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name))
    .filter((path) => !isSkippedDir(path)).length;

  return (
    <Window isOpen={isOpen} onClose={handleClose} title="Import project" closeButton closeDisabled={busy} image={headerImage} imagePosition="center 47%">
      <Pane footer={<><Spacer /><Button variant="primary" size="lg" onClick={handleImport} disabled={files.length === 0 || !name.trim()} loading={busy}
        label={state === 'reading' ? 'Reading…' : state === 'importing' ? 'Importing…' : 'Import'} /></>}>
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
            caption="Skips node_modules, .git and build output. Up to 2,000 files / 500 MB."
            actions={<Button variant="outline" size="md" label="Choose folder…" disabled={busy} onClick={() => inputRef.current?.click()} />} />
          <Labeled label="Project name">
            <Field size="lg" type="text" value={name} onChange={setName} aria-label="Project name" disabled={busy} placeholder="My site" />
          </Labeled>
          {error && <OperationNotice title={error.title} detail={error.detail} />}
        </Form>
      </Pane>
    </Window>
  );
};
