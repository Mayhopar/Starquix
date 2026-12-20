import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { db } from '@/db';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { setActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { validateAgentFiles } from '@/services/editability/validateAgentFiles';
import { acceptProjectEdit } from '@/services/durableEdits/acceptance';
import { acceptFileChanges } from '@/services/durableEdits/fileAcceptance';
import { getDurableProjectState } from '@/services/durableEdits/store';
import { rewriteLocalFile } from '@/utils/localElementSource';
import { checkEditableFiles } from '../../../../../preview-template/src/plugins/sq-editable-capabilities.js';

const file = 'src/pages/index.astro';
const before = '<main><div class={runtime()} /><img src={lookup()} /><p>Old</p></main>';
let projectId: string;
let runtime: ReturnType<typeof projectFsRuntime>;
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto); await db.delete(); await db.open();
  projectId = `browser_validate_${crypto.randomUUID()}`; setActiveSaveProjectId(projectId);
  runtime = projectFsRuntime(projectId, { [file]: before });
});
afterEach(() => { runtime.close(); setActiveSaveProjectId(null); vi.unstubAllGlobals(); });

it('collects every offending file and location', async () => {
  const diagnostics = await checkEditableFiles([
    { file: 'A.astro', source: '<div class={runtime()} />' },
    { file: 'B.astro', source: '<img src={lookup()} alt="OK" />' },
  ]);
  expect(new Set(diagnostics.map(d => d.file))).toEqual(new Set(['A.astro', 'B.astro']));
  expect(diagnostics.every(d => d.line === 1 && d.column > 0 && d.reason.length > 0)).toBe(true);
});
it('rejects prepared whole-file edit with every old diagnostic and no undo/journal/disk changes', async () => {
  const commit = vi.fn(), attachFiles = vi.fn();
  await expect(rewriteLocalFile(file, source => source!.replace('Old', 'New'), { commit, attachFiles }, validateAgentFiles))
    .rejects.toThrow(/dynamic-expression:[\s\S]*dynamic-expression:/);
  expect(commit).not.toHaveBeenCalled();
  expect(runtime.read(file)).toBe(before);
  expect((await getDurableProjectState(projectId)).acceptedRevision).toBe(0);
});
it('validates component and page as one batch before either is accepted', async () => {
  await expect(acceptFileChanges(`wc://${projectId}`, [
    { file, beforeSource: before, afterSource: `---\nimport Card from '../components/Card.astro';\n---\n${before}<Card />` },
    { file: 'src/components/Card.astro', beforeSource: null, afterSource: '<div class={unknown()} />' },
  ], undefined, undefined, undefined, { validateFiles: validateAgentFiles })).rejects.toThrow(/index.astro:[\s\S]*Card.astro:/);
  expect(runtime.read(file)).toBe(before);
  expect((await getDurableProjectState(projectId)).acceptedRevision).toBe(0);
});
it('late validator observes staged commands and refuses before the live document changes', async () => {
  const doc = new Y.Doc(); doc.getMap('meta').set('projectId', projectId);
  const commands: import('@/services/durableEdits/types').MaterializationCommand[] = [];
  await expect(acceptProjectEdit(doc, { projectId, operationId: crypto.randomUUID(), commands,
    mutate: staged => {
      staged.getMap('meta').set('name', 'Changed');
      commands.push({ kind: 'file-batch', payload: { files: [{ file, beforeSource: before, afterSource: before.replace('Old', 'New') }] } });
    }, validateFiles: validateAgentFiles,
  })).rejects.toThrow(/dynamic-expression/);
  expect(doc.getMap('meta').get('name')).toBeUndefined();
  expect((await getDurableProjectState(projectId)).acceptedRevision).toBe(0);
  doc.destroy();
});
it('generic Source seam retains opt-in behavior and non-Astro agent writes remain supported', async () => {
  await expect(validateAgentFiles([{ file: 'src/site.ts', beforeSource: null, afterSource: 'runtime()' }])).resolves.toBeUndefined();
  await rewriteLocalFile(file, source => source!.replace('Old', 'New'));
  expect(runtime.read(file)).toBe(before.replace('Old', 'New'));
});

import { generateCommandTools } from '../commandTools';
import { makeCtx } from './testCtx';
import { buildCatalogue } from '@/mcp/catalogue';
import { markFilesTruth, unmarkFilesTruth } from '@/utils/localMode';
import { setLocalPageFile, setLocalExpectedRoute, setLocalScannedRoute, _resetLocalPageSyncForTests } from '@/utils/localPageSync';
import { _resetStructuralWriteInFlightForTests } from '@/components/Editor/localStructuralOps';

it.each(['chat', 'mcp'])('all five named %s agent tools reject atomically at the real preparation boundary', async channel => {
  markFilesTruth(projectId);
  setLocalPageFile(file); setLocalExpectedRoute('/'); setLocalScannedRoute('/');
  const key = `${file}:1:${before.indexOf('<p>') + 1}`;
  const ctx = makeCtx({ currentPageId: 'index', getCurrentPageFile: () => file,
    getScannedElements: () => [{ key, tagName: 'p', classes: '', textContent: 'Old',
      sourceLocation: { file, line: 1, column: before.indexOf('<p>') + 1 } }] as never });
  ctx.doc.getMap('meta').set('projectId', projectId);
  const page = new Y.Map(); page.set('id', 'index'); page.set('rootElementIds', new Y.Array()); ctx.doc.getMap('pages').set('index', page);
  const tools = generateCommandTools(ctx) as unknown as Record<string, { execute(args: unknown): Promise<any> }>;
  const catalogue = buildCatalogue(ctx, { projectId });
  const cases: [string, object][] = [
    ['write_file', { path: file, content: before.replace('Old', 'New') }],
    ['edit_file', { path: file, oldString: 'Old', newString: 'New' }],
    ['add_page_content', { pageId: 'index', type: 'text', tag: 'p', textContent: 'New' }],
    ['create_component', { name: 'BadCard', staticMarkup: '<section class={dynamic()}>New</section>' }],
    ['update_element_by_key', { sourceKey: key, classes: 'p-4', textContent: 'New' }],
  ];
  try {
    for (const [name, params] of cases) {
      const result = await (channel === 'chat' ? tools[name] : catalogue.callables.get(name)!).execute(params);
      expect(result.success, `${name}: ${result.message}`).toBe(false);
      expect(result.message, name).toMatch(/dynamic-expression/);
      expect(result.message, name).toContain(file);
      expect(runtime.read(file), name).toBe(before);
      expect((await getDurableProjectState(projectId)).acceptedRevision, name).toBe(0);
      expect(ctx.pushStructuralUndo, name).not.toHaveBeenCalled();
    }
  } finally { unmarkFilesTruth(projectId); _resetLocalPageSyncForTests(); _resetStructuralWriteInFlightForTests(); ctx.doc.destroy(); }
});

it('checks authored media, text, props and recovered syntax without rejecting conditional icons', async () => {
  const diagnostics = await checkEditableFiles([
    { file: 'media.astro', source: '<a href={link()}><img src={lookup()} alt={label()} /></a>' },
    { file: 'text.astro', source: '<p>Hello {name}<strong>there</strong></p>' },
    { file: 'prop.astro', source: '<Card count={count()} />' },
    { file: 'broken.astro', source: '<div class={' },
  ]);
  expect(new Set(diagnostics.map(d => d.field))).toEqual(new Set(['href', 'src', 'alt', 'text', 'prop:count', 'source']));
  expect(await checkEditableFiles([{ file: 'icon.astro', source: '---\nconst show = true;\n---\n<button class="p-2">{show && <svg class="w-4" />}</button>' }])).toEqual([]);
});

it.each([
  '{runtime()}', '<Layout>{runtime()}</Layout>', '<p>{show ? <span>Hi</span> : runtime()}</p>',
  '{show ? runtime() : <span/>}', '{show && (ready ? <svg/> : runtime())}',
  '{() => show ? <span/> : <b/>}', '{runtime() || <span/>}', '{show ? <span/> : other ? <b/> : runtime()}',
])('checks expression output independently of tag ownership: %s', async source => {
  expect(await checkEditableFiles([{ file, source }])).toEqual(expect.arrayContaining([
    expect.objectContaining({ file, field: 'text', code: 'dynamic-expression' }),
  ]));
  markFilesTruth(projectId);
  const ctx = makeCtx(); ctx.doc.getMap('meta').set('projectId', projectId);
  try {
    const result = await (generateCommandTools(ctx).write_file as any).execute({ path: file, content: source });
    expect(result.success).toBe(false); expect(result.message).toMatch(/dynamic-expression/);
    expect(runtime.read(file)).toBe(before);
    expect((await getDurableProjectState(projectId)).acceptedRevision).toBe(0);
    expect(ctx.pushStructuralUndo).not.toHaveBeenCalled();
  } finally { unmarkFilesTruth(projectId); ctx.doc.destroy(); }
});
it.each([
  '{/* authored comment */}', '{show && /* icon */ <svg/>}', '{/a?:b/.test(name) && <svg/>}',
  '{show && <svg class="w-4"/>}', '{show && (<svg/>)}', '{show ? <span>Hi</span> : null}',
  '{show ? <span/> : other ? <b/> : false}', '<Layout>{show && <svg/>}</Layout>',
  '{Astro.props.label ?? "Button"}', '{Astro.props.label ? <Fragment set:html={Astro.props.label} /> : <><b>Hello</b></>}',
])('preserves supported conditional markup and prop fallback output: %s', async source => {
  expect(await checkEditableFiles([{ file, source }])).toEqual([]);
});
