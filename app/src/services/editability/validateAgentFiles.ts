import type { DurableFileChange } from '../durableEdits/types';
import { checkEditableFiles } from '../../../../preview-template/src/plugins/sq-editable-capabilities.js';
export async function validateAgentFiles(files: readonly DurableFileChange[]): Promise<void> {
  const diagnostics = await checkEditableFiles(files.filter(f => f.file.endsWith('.astro') && typeof f.afterSource === 'string')
    .map(f => ({ file: f.file, source: f.afterSource as string })));
  if (diagnostics.length) throw new Error(diagnostics.map(d => `${d.file}:${d.line}:${d.column} ${d.code}: ${d.reason}`).join('\n'));
}
