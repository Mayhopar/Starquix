/** Delete on a component page: what holds a main deletes that component too, in one step (2026-12-26 design, part 1). */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

import toast from 'react-hot-toast';
import * as Y from 'yjs';
import { db } from '@/db';
import { withDeletedMark } from '@/services/durableEdits/deletedMark';
import { acceptStructuralReplay } from '@/services/durableEdits/structuralReplayAcceptance';
import type { StructuralUndoRecord } from '@/store/structuralUndo';
import { setLocalExpectedRoute, setLocalPageFile, setLocalScannedRoute } from '@/utils/localPageSync';
import { getLocalTransport, setLocalTransport } from '@/utils/sqLocalBase';
import { flushAccepted, freshLocalProjectId, startLocalDeleteRuntime, stopLocalDeleteRuntime } from '@/hooks/__tests__/localDeleteRuntime';
import { deleteLocalElementGroup } from '@/hooks/useKeyboardShortcuts';
import { deleteLocalElement } from '../localStructuralOps';

const LAB = 'src/component-pages/Lab.astro', INDEX = 'src/pages/index.astro';
const CARD = 'src/components/Card.astro', TAG = 'src/components/Tag.astro', ICON = 'src/components/Icon.astro';
const card = '---\nconst { class: className } = Astro.props;\n---\n<p class:list={["p-1", className]}><slot /></p>\n';
const tag = '---\n---\n<i>Tag</i>\n', icon = '---\n---\n<b>Icon</b>\n';
const MAIN = '<Card class="absolute left-[80px] top-[60px]" />', COPY = '<Card class="absolute left-[80px] top-[260px]" />';
const importOf = (...names: string[]) => names.map(name => `import ${name} from '../components/${name}.astro';\n`).join('');
const mains = (...names: string[]) => names.map(name => `// @sq-main ${name}\n`).join('');
const board = (frontmatter: string, ...layers: string[]) =>
  `---\n${frontmatter}---\n<div class="relative w-full min-h-screen">\n${layers.map(l => `  ${l}\n`).join('')}</div>\n`;
const site = (...names: string[]) => `---\n${importOf(...names)}---\n<main>${names.map(n => `<${n} />`).join('')}</main>\n`;
const marked = (source: string, markup: string) => withDeletedMark(source, { page: LAB, markup });
const crlf = (text: string) => text.replace(/\n/g, '\r\n');

type Files = Record<string, string>;
let files: Files, projectId: string;
let runtime: Awaited<ReturnType<typeof startLocalDeleteRuntime>>;
const pushUndo = vi.fn<(r: StructuralUndoRecord) => void>();

async function start(given: Files, pageFile = LAB) {
  files = given;
  projectId = freshLocalProjectId('delete_main');
  runtime = await startLocalDeleteRuntime(projectId, files);
  setLocalPageFile(pageFile); setLocalExpectedRoute('/lab'); setLocalScannedRoute('/lab');
}
/** The key of the layer whose text starts at `text`. */
const keyOf = (text: string, file = LAB) => {
  const before = files[file].replace(/\r\n/g, '\n').split(text)[0].split('\n');
  return `${file}:${before.length}:${before.at(-1)!.length + 1}`;
};
const press = (text: string, opts: { keepComponents?: boolean } = {}, file = LAB) =>
  deleteLocalElement({ key: keyOf(text, file), clearSelection: vi.fn(), pushUndo, ...opts });
/** The project on disk; a file that is gone is null. */
const disk = async () => {
  await flushAccepted(projectId);
  return Object.fromEntries(Object.keys(files).map(file => { try { return [file, runtime.read(file)]; } catch { return [file, null]; } }));
};
const replay = async (dir: 'before' | 'after') => {
  const doc = new Y.Doc(); doc.getMap('meta').set('projectId', projectId);
  const { origin, structuralOp } = pushUndo.mock.calls[0][0];
  await acceptStructuralReplay(doc, [], structuralOp.sourceFiles, dir, undefined, structuralOp.masterWrite, origin);
};
/** One accepted batch, one undo record, and that record gives every byte back and takes it again. */
async function expectOneStep(changes: Record<string, string | null>) {
  const after = { ...files, ...changes };
  expect(await disk()).toEqual(after);
  expect(await db.durableEdits.count()).toBe(1);
  expect(pushUndo).toHaveBeenCalledTimes(1);
  await replay('before');
  expect(await disk()).toEqual(files);
  await replay('after');
  expect(await disk()).toEqual(after);
  expect(toast.error).not.toHaveBeenCalled();
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(async () => { await stopLocalDeleteRuntime(runtime, projectId); });

const FRAME = `<div class="absolute">\n    ${MAIN}\n    <Tag />\n  </div>`;
const SET = '<div data-sq-set="Card" class="absolute w-[100px]">\n    <Card variant="Version1" />\n    <Card variant="Version2" />\n  </div>';

describe('Delete on a main', () => {
  it('T4.1 T4.6 a component used elsewhere is marked; its tag, mark line and unused import leave the page', async () => {
    await start({ [CARD]: card, [LAB]: board(`${importOf('Card')}// @sq-page-name Lab\n${mains('Card')}`, MAIN, '<p>Text</p>'), [INDEX]: site('Card') });
    expect(await press(MAIN)).toBe(true);
    await expectOneStep({ [CARD]: marked(card, MAIN), [LAB]: board('// @sq-page-name Lab\n', '<p>Text</p>') });
  });

  it('T4.1 a copy that stays keeps the import and does not become the main', async () => {
    await start({ [CARD]: card, [LAB]: board(importOf('Card') + mains('Card'), MAIN, COPY) });
    expect(await press(MAIN)).toBe(true);
    await expectOneStep({ [CARD]: marked(card, MAIN), [LAB]: board(importOf('Card'), COPY) });
  });

  it('T4.1 a component nothing else uses goes', async () => {
    await start({ [CARD]: card, [LAB]: board(importOf('Card') + mains('Card'), MAIN) });
    expect(await press(MAIN)).toBe(true);
    await expectOneStep({ [CARD]: null, [LAB]: board('') });
  });

  it('T4.2 a frame holding two mains deletes both components', async () => {
    await start({ [CARD]: card, [TAG]: tag, [LAB]: board(importOf('Card', 'Tag') + mains('Card', 'Tag'), FRAME, '<p>Text</p>'), [INDEX]: site('Card') });
    expect(await press(FRAME)).toBe(true);
    await expectOneStep({ [CARD]: marked(card, MAIN), [TAG]: null, [LAB]: board('', '<p>Text</p>') });
  });

  it('T4.4 the frame of a set deletes the component and stores the whole frame', async () => {
    await start({ [CARD]: card, [LAB]: board(importOf('Card') + mains('Card'), SET, '<p>Text</p>'), [INDEX]: site('Card') });
    expect(await press(SET)).toBe(true);
    await expectOneStep({ [CARD]: marked(card, SET), [LAB]: board('', '<p>Text</p>') });
  });

  it('T4.8 imports the stored markup needs stay on the page', async () => {
    const main = '<Card class="absolute"><Icon /><Tag /></Card>';
    // Icon is only inside the main; Tag is a main of its own in it.
    await start({ [CARD]: card, [TAG]: tag, [ICON]: icon, [INDEX]: site('Card', 'Tag'),
      [LAB]: board(importOf('Card', 'Icon', 'Tag') + mains('Card', 'Tag'), main) });
    expect(await press(main)).toBe(true);
    await expectOneStep({ [CARD]: marked(card, main), [TAG]: marked(tag, '<Tag />'), [LAB]: board(importOf('Icon', 'Tag')) });
  });

  it('T4.8 nothing is kept for a component that goes', async () => {
    const main = '<Card class="absolute"><Icon /></Card>';
    await start({ [CARD]: card, [ICON]: icon, [LAB]: board(importOf('Card', 'Icon') + mains('Card'), main) });
    expect(await press(main)).toBe(true);
    await expectOneStep({ [CARD]: null, [LAB]: board('') });
  });

  it('T4.10 Windows line endings stay', async () => {
    await start({ [CARD]: crlf(card), [LAB]: crlf(board(importOf('Card') + mains('Card'), SET, '<p>Text</p>')), [INDEX]: crlf(site('Card')) });
    expect(await press(SET)).toBe(true);
    await expectOneStep({ [CARD]: marked(crlf(card), crlf(SET)), [LAB]: crlf(board('', '<p>Text</p>')) });
  });

  it('when the use of the component cannot be checked nothing changes, and the message names no files', async () => {
    await start({ [CARD]: card, [LAB]: board(importOf('Card') + mains('Card'), MAIN) });
    const transport = getLocalTransport()!, log = vi.spyOn(console, 'error').mockImplementation(() => {});
    setLocalTransport({ ...transport, fetch: async (url, init) => url.startsWith('/__sq/local/component-usages')
      ? new Response('{}', { status: 500 }) : transport.fetch(url, init) });
    expect(await press(MAIN)).toBe(false);
    expect(await disk()).toEqual(files);
    expect(pushUndo).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Not saved. Couldn't delete the element");
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('Delete on what is not a main', () => {
  it('T4.3 an instance: no component changes and the main stays the main', async () => {
    await start({ [CARD]: card, [LAB]: board(importOf('Card') + mains('Card'), MAIN, COPY) });
    expect(await press(COPY)).toBe(true);
    await expectOneStep({ [LAB]: board(importOf('Card') + mains('Card'), MAIN) });
  });

  it('T4.4 one variant in the frame of a set', async () => {
    await start({ [CARD]: card, [LAB]: board(importOf('Card') + mains('Card'), SET) });
    expect(await press('<Card variant="Version1" />')).toBe(true);
    await expectOneStep({ [LAB]: files[LAB].replace('    <Card variant="Version1" />\n', '') });
  });

  it.each(['<img src="/a.png" class="absolute">', '<hr class="x">', '<input type="text">', '<br>'])('a layer without a closing tag: %s', async (layer) => {
    await start({ [CARD]: card, [LAB]: board(importOf('Card') + mains('Card'), MAIN, layer) });
    expect(await press(layer)).toBe(true);
    await expectOneStep({ [LAB]: board(importOf('Card') + mains('Card'), MAIN) });
  });

  it('T4.5 keepComponents changes only the page: the tag goes, the rest stays', async () => {
    await start({ [CARD]: card, [LAB]: board(importOf('Card') + mains('Card'), MAIN, '<p>Text</p>') });
    expect(await press(MAIN, { keepComponents: true })).toBe(true);
    await expectOneStep({ [LAB]: board(importOf('Card') + mains('Card'), '<p>Text</p>') });
  });

  it('T4.9 a site page never plans a component delete', async () => {
    await start({ [CARD]: card, [INDEX]: `---\n${importOf('Card')}---\n<main>\n  <Card />\n</main>\n` }, INDEX);
    const transport = getLocalTransport()!, asked: string[] = [];
    setLocalTransport({ ...transport, fetch: (url, init) => { asked.push(url); return transport.fetch(url, init); } });
    expect(await press('<Card />', {}, INDEX)).toBe(true);
    await expectOneStep({ [INDEX]: '---\n---\n<main>\n</main>\n' });
    expect(asked.filter(url => url.includes('component-usages'))).toEqual([]);
  });
});

describe('Delete on a component of its own view: the outermost layer is the component', () => {
  const ROOT = '<p class:list={["p-1", className]}><slot /></p>';

  it('used on a page: the component is marked and its copies keep drawing, one step', async () => {
    await start({ [LAB]: board(importOf('Card') + mains('Card'), MAIN, COPY), [INDEX]: site('Card'), [CARD]: card }, CARD);
    expect(await press(ROOT, {}, CARD)).toBe(true);
    await expectOneStep({ [LAB]: board(importOf('Card'), COPY), [CARD]: marked(card, MAIN) });
  });

  it('used nowhere: its file goes', async () => {
    await start({ [INDEX]: site(), [CARD]: card }, CARD);
    expect(await press(ROOT, {}, CARD)).toBe(true);
    await expectOneStep({ [CARD]: null });
  });

  it('with Windows line endings, and a style of its own', async () => {
    const styled = crlf(`${card}<style>\n  p { color: red }\n</style>\n`);
    await start({ [INDEX]: site('Card'), [CARD]: styled }, CARD);
    expect(await press(ROOT, {}, CARD)).toBe(true);
    await expectOneStep({ [CARD]: withDeletedMark(styled, null) });
  });

  it('imports only its main needs, or it does not need itself, stay: the same bytes as a delete in Assets', async () => {
    const main = '<Card class="absolute left-[80px] top-[60px]"><Icon /></Card>';
    const own = card.replace('---\n', "---\nimport Tag from './Tag.astro';\n");
    const given = { [LAB]: board(importOf('Card', 'Icon') + mains('Card'), main, COPY), [INDEX]: site('Card'), [CARD]: own, [TAG]: tag, [ICON]: icon };
    await start(given, CARD);
    expect(await press(ROOT, {}, CARD)).toBe(true);
    await expectOneStep({ [LAB]: board(importOf('Card', 'Icon'), COPY), [CARD]: marked(own, main) });
  });

  it('one of two outer layers, or an inner one, is an ordinary layer', async () => {
    const two = '---\n---\n<i>One</i>\n<b>Two</b>\n';
    await start({ [INDEX]: site('Tag'), [TAG]: two }, TAG);
    expect(await press('<i>One</i>', {}, TAG)).toBe(true);
    await expectOneStep({ [TAG]: '---\n---\n<b>Two</b>\n' });
  });

  describe.each([
    ['a comment', (layer: string) => `{/* The card's <b>home</b> page */}\n${layer}{\n  // kept\n}\n`],
    ['an HTML comment, a script and a self-closing style', (layer: string) => `<!-- {Card} -->\n${layer}<script>if (a) { b(); }</script>\n<style set:html={css} />\n`],
    ['a fragment around it', (layer: string) => `<>\n${layer}</>\n`],
  ])('beside what draws nothing: %s', (_, around) => {
    const source = card.replace(`${ROOT}\n`, () => around(`${ROOT}\n`));

    it('Delete marks the component', async () => {
      await start({ [INDEX]: site('Card'), [CARD]: source }, CARD);
      expect(await press(ROOT, {}, CARD)).toBe(true);
      await expectOneStep({ [CARD]: withDeletedMark(source, null) });
    });

    it('Cut changes nothing', async () => {
      await start({ [INDEX]: site('Card'), [CARD]: source }, CARD);
      await press(ROOT, { keepComponents: true }, CARD);
      expect(await disk()).toEqual(files);
      expect(pushUndo).not.toHaveBeenCalled();
    });
  });

  it.each(['src/components/sq/Media.astro', 'src/components/BlogCard.astro'])('%s has no Delete in Assets: it stays as it is', async file => {
    const media = readFileSync(resolve(__dirname, '../../../../../preview-template/src/components/Media.astro'), 'utf8');
    await start({ [INDEX]: site('Card'), [CARD]: card, [file]: media }, file);
    expect(await press('<div {...rest}', {}, file)).toBe(false);
    expect(await disk()).toEqual(files);
    expect(pushUndo).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('a layer beside text or a value is an ordinary layer', async () => {
    const source = '---\n---\n<i>One</i>\n{Astro.props.label}\n';
    await start({ [INDEX]: site('Tag'), [TAG]: source }, TAG);
    expect(await press('<i>One</i>', {}, TAG)).toBe(true);
    await expectOneStep({ [TAG]: '---\n---\n{Astro.props.label}\n' });
  });

  it('Cut keeps the component as it is', async () => {
    await start({ [INDEX]: site('Card'), [CARD]: card }, CARD);
    await press(ROOT, { keepComponents: true }, CARD);
    // ⌘X itself takes the group path.
    const doc = new Y.Doc(); doc.getMap('meta').set('projectId', projectId);
    await deleteLocalElementGroup([{ key: keyOf(ROOT, CARD), elementId: null }], { docDeps: { doc } as never, scannedByKey: new Map(), clearSelection: vi.fn(), pushUndo, keepComponents: true });
    expect(await disk()).toEqual(files);
    expect(pushUndo).not.toHaveBeenCalled(); // a step that changed nothing would put the layer in twice
    expect(toast.error).not.toHaveBeenCalled();
  });
});
