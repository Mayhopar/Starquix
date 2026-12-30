/**
 * "Create component" (⌥⌘K): the one gesture behind every trigger, through the
 * real durable acceptance and a temp disk.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

import toast from 'react-hot-toast';
import * as Y from 'yjs';
import { acceptStructuralReplay } from '@/services/durableEdits/structuralReplayAcceptance';
import { clearLocalPendingSelection, peekLocalPendingSelection } from '@/utils/localPendingSelection';
import { setLocalPageFile, setLocalExpectedRoute, setLocalScannedRoute } from '@/utils/localPageSync';
import { LOCAL_CROSS_FILE_WRITE_EVENT } from '@/utils/localWriteScope';
import type { StructuralUndoRecord } from '@/store/structuralUndo';
import { freshLocalProjectId, startLocalDeleteRuntime, stopLocalDeleteRuntime, flushAccepted, PAGE_FILE } from '@/hooks/__tests__/localDeleteRuntime';
import { canCreateComponent, createLocalComponent, deleteLocalElement, WRAP_DIFFERENT_PARENTS } from '../localStructuralOps';

type Loc = { file: string; line: number; column: number };
type Node = { parentKey: string | null; tagName: string; classes?: string; setName?: string; rect?: { left: number; top: number; width: number; height: number }; sourceLocation?: Loc; usageLocation?: Loc };

const LAB = 'src/component-pages/Lab.astro';
const LAB_SOURCE = `---
import Icon from '../components/Icon.astro';
// @sq-page-name Lab
// @sq-main Icon
---
<div class="relative w-full min-h-screen">
  <Icon class="absolute left-[10px] top-[10px]" />
  <p class="absolute left-[80px] top-[260px]">One</p>
  <p class="absolute left-[300px] top-[320px]">Two</p>
  <div class="w-[300px] bg-red-200 absolute left-[80px] top-[60px]">
    <span>Inner</span>
  </div>
</div>
`;
const ICON = '---\nconst { class: className } = Astro.props;\n---\n<a class:list={["p-1", className]}>\n  <b>i</b>\n</a>\n';
const loc = (file: string, line: number, column: number): Loc => ({ file, line, column });
const key = (l: Loc) => `${l.file}:${l.line}:${l.column}`;
const node = (l: Loc, parent: Loc | null, tagName: string, extra: Partial<Node> = {}): [string, Node] =>
  [key(l), { parentKey: parent && key(parent), tagName, sourceLocation: l, ...extra }];

const ARTBOARD = loc(LAB, 6, 1), ONE = loc(LAB, 8, 3), TWO = loc(LAB, 9, 3), FRAME = loc(LAB, 10, 3), INNER = loc(LAB, 11, 5);
const ICON_ROOT = loc('src/components/Icon.astro', 4, 1), ICON_LAYER = loc('src/components/Icon.astro', 5, 3), ICON_USE = loc(LAB, 7, 3);
const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });
const labScan = () => new Map<string, Node>([
  node(ARTBOARD, null, 'div', { classes: 'relative w-full min-h-screen', rect: rect(0, 0, 1280, 900) }),
  node(ICON_ROOT, ARTBOARD, 'a', { usageLocation: ICON_USE, classes: 'p-1 absolute left-[10px] top-[10px]', rect: rect(10, 10, 20, 20) }),
  node(ICON_LAYER, ICON_ROOT, 'b', { usageLocation: ICON_USE }),
  node(ONE, ARTBOARD, 'p', { classes: 'absolute left-[80px] top-[260px]', rect: rect(80, 260, 60, 20) }),
  node(TWO, ARTBOARD, 'p', { classes: 'absolute left-[300px] top-[320px]', rect: rect(300, 320, 40, 20) }),
  node(FRAME, ARTBOARD, 'div', { classes: 'w-[300px] bg-red-200 absolute left-[80px] top-[60px]', rect: rect(80, 60, 300, 20) }),
  node(INNER, FRAME, 'span'),
]);

let projectId: string;
let runtime: Awaited<ReturnType<typeof startLocalDeleteRuntime>>;
const deselect = vi.fn();
const pushUndo = vi.fn<(r: StructuralUndoRecord) => void>();

async function start(files: Record<string, string>, pageFile: string) {
  projectId = freshLocalProjectId('create');
  runtime = await startLocalDeleteRuntime(projectId, files);
  setLocalPageFile(pageFile);
}
const read = async (file: string) => { await flushAccepted(projectId); try { return runtime.read(file); } catch { return null; } };
const create = (at: Loc[], scan = labScan()) =>
  createLocalComponent({ keys: at.map(key), scannedByKey: scan, pushUndo, deselect });
const replay = async (dir: 'before' | 'after') => {
  const doc = new Y.Doc(); doc.getMap('meta').set('projectId', projectId);
  const { origin, structuralOp: { sourceFiles } } = pushUndo.mock.calls.at(-1)![0];
  await acceptStructuralReplay(doc, [], sourceFiles, dir, undefined, false, origin);
};

beforeEach(async () => {
  vi.clearAllMocks(); clearLocalPendingSelection();
  await start({ [LAB]: LAB_SOURCE, 'src/components/Icon.astro': ICON }, LAB);
});
afterEach(async () => { await stopLocalDeleteRuntime(runtime, projectId); clearLocalPendingSelection(); });

describe('createLocalComponent', () => {
  it('one layer: a component file, the page places it where it stood, one write, one undo step both ways', async () => {
    expect(await create([ONE])).toBe(true);
    expect(await read('src/components/P.astro')).toContain('class:list={["", className]}>One</p>');
    const page = (await read(LAB))!;
    expect(page).toContain('  <P class="absolute left-[80px] top-[260px]" />\n  <p class="absolute left-[300px] top-[320px]">Two</p>');
    expect(page).toContain('// @sq-main P\n');
    expect(await flushAccepted(projectId)).toBe(1);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Component 'P' created");
    expect(peekLocalPendingSelection()).toMatchObject({ file: LAB, predicted: `${LAB}:10:` });
    expect(deselect).not.toHaveBeenCalled(); // still the selected layer: no empty panel in between

    await replay('before');
    expect(await read(LAB)).toBe(LAB_SOURCE);
    expect(await read('src/components/P.astro')).toBeNull();
    await replay('after');
    expect(await read(LAB)).toBe(page);
  });

  it('two in a row from the same scan: the second lands on its own layer under its own name', async () => {
    const scan = labScan(); // the canvas has not refreshed in between
    expect(await create([ONE], scan)).toBe(true);
    expect(await create([TWO], scan)).toBe(true);
    expect(await read('src/components/P.astro')).toContain('One');
    expect(await read('src/components/P2.astro')).toContain('Two');
    expect(await read(LAB)).toContain('  <P class="absolute left-[80px] top-[260px]" />\n  <P2 class="absolute left-[300px] top-[320px]" />');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('the same layer pressed twice before the canvas refreshed makes one component', async () => {
    const scan = labScan();
    await Promise.all([create([ONE], scan), create([ONE], scan)]);
    expect(await read('src/components/P2.astro')).toBeNull();
    expect((await read(LAB))!.match(/<P /g)).toHaveLength(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('several placed layers become one component that keeps each where it stood', async () => {
    expect(await create([TWO, ONE])).toBe(true);
    expect(await read(LAB)).toContain('  <Div class="absolute left-[80px] top-[260px]" />\n');
    expect(await read('src/components/Div.astro')).toBe(`---
const { class: className } = Astro.props;
---
<div class:list={["w-[260px] h-[80px]", className ?? 'relative']}>
    <p class="absolute left-[0px] top-[0px]">One</p>
    <p class="absolute left-[220px] top-[60px]">Two</p>
  </div>
`);
    await replay('before');
    expect(await read(LAB)).toBe(LAB_SOURCE);
  });

  it('a component among them stays a component inside the new one', async () => {
    expect(await create([ICON_ROOT, ONE])).toBe(true);
    const made = (await read('src/components/Div.astro'))!;
    expect(made).toContain("import Icon from './Icon.astro';");
    expect(made).toContain('<Icon class="absolute left-[0px] top-[0px]" />');
    expect(await read(LAB)).not.toContain('Icon');
  });

  it('a layer inside a component on its page becomes a component used by it', async () => {
    expect(await create([ICON_LAYER])).toBe(true);
    expect(await read('src/components/Icon.astro')).toContain("import B from './B.astro';");
    expect(await read('src/components/Icon.astro')).toContain('\n  <B />\n');
    expect(await read('src/components/B.astro')).toContain('>i</b>');
    expect(await read(LAB)).toBe(LAB_SOURCE);
    await replay('before');
    expect(await read('src/components/Icon.astro')).toBe(ICON);
    expect(await read('src/components/B.astro')).toBeNull();
  });

  it('what already is a component, the artboard: nothing happens, nothing is said', async () => {
    for (const at of [ICON_ROOT, ARTBOARD]) expect(await create([at])).toBe(false);
    expect(await flushAccepted(projectId)).toBe(0);
    expect(toast).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('layers with different parents are refused with the reason', async () => {
    expect(await create([ONE, INNER])).toBe(false);
    expect(toast).toHaveBeenCalledWith(WRAP_DIFFERENT_PARENTS);
  });

  it('a file with the name on disk is never overwritten', async () => {
    await stopLocalDeleteRuntime(runtime, projectId);
    await start({ [LAB]: LAB_SOURCE, 'src/components/Icon.astro': ICON, 'src/components/P.astro': '<p>Mine</p>\n' }, LAB);
    expect(await create([ONE])).toBe(true);
    expect(await read('src/components/P.astro')).toBe('<p>Mine</p>\n');
    expect(await read('src/components/P2.astro')).toContain('One');
  });
});

describe('on a site page', () => {
  const SOURCE = "---\nimport Layout from '../layouts/Layout.astro';\nconst posts = [{ t: 'a' }, { t: 'b' }];\n---\n<Layout>\n  <main>\n    {posts.map((post) => <article class=\"p-2\">{post.t}</article>)}\n    <h1>Hi</h1>\n  </main>\n</Layout>\n";
  const MAIN = loc(PAGE_FILE, 6, 3), CARD = loc(PAGE_FILE, 7, 26), H1 = loc(PAGE_FILE, 8, 5);
  const HEAD = loc('src/components/Header.astro', 1, 1), LOGO = loc('src/components/Header.astro', 2, 3);
  const scan = () => new Map<string, Node>([
    node(MAIN, null, 'main'), node(CARD, MAIN, 'article'), [`${key(CARD)}#1`, { parentKey: key(MAIN), tagName: 'article', sourceLocation: CARD }], node(H1, MAIN, 'h1'),
    node(HEAD, MAIN, 'header', { usageLocation: loc(PAGE_FILE, 99, 1) }), node(LOGO, HEAD, 'b', { usageLocation: loc(PAGE_FILE, 99, 1) }),
  ]);
  beforeEach(async () => {
    await stopLocalDeleteRuntime(runtime, projectId);
    await start({ [PAGE_FILE]: SOURCE, 'src/components/Header.astro': '<header>\n  <b>L</b>\n</header>\n' }, PAGE_FILE);
  });

  it('any copy of a loop: every copy becomes the component, with its data', async () => {
    expect(await createLocalComponent({ keys: [`${key(CARD)}#1`], scannedByKey: scan(), pushUndo, deselect })).toBe(true);
    expect(await read(PAGE_FILE)).toContain('{posts.map((post) => <Article post={post} />)}');
    expect(await read('src/components/Article.astro')).toBe('---\nconst { class: className } = Astro.props;\nconst { post } = Astro.props;\n---\n<article class:list={["p-2", className]}>{post.t}</article>\n');
  });

  it('a layer inside a component the page only places is offered to open instead', async () => {
    const refused = vi.fn();
    window.addEventListener(LOCAL_CROSS_FILE_WRITE_EVENT, refused);
    expect(await create([LOGO], scan())).toBe(false);
    window.removeEventListener(LOCAL_CROSS_FILE_WRITE_EVENT, refused);
    expect(refused).toHaveBeenCalledTimes(1);
    expect(await flushAccepted(projectId)).toBe(0);
  });

  it('canCreateComponent: layers yes, components, their insides and the page body no', () => {
    const map = scan().set('b', { parentKey: null, tagName: 'body', sourceLocation: loc(PAGE_FILE, 1, 1) });
    const can = (k: string) => canCreateComponent(k, map, PAGE_FILE);
    expect([key(MAIN), key(H1), `${key(CARD)}#1`].map(can)).toEqual([true, true, true]);
    expect([key(HEAD), key(LOGO), 'b', 'missing'].map(can)).toEqual([false, false, false, false]);
  });
});

it('a CRLF page keeps its line endings, several layers too', async () => {
  await stopLocalDeleteRuntime(runtime, projectId);
  await start({ [LAB]: LAB_SOURCE.replace(/\n/g, '\r\n'), 'src/components/Icon.astro': ICON }, LAB);
  expect(await create([TWO, ONE])).toBe(true);
  expect((await read(LAB))!.replace(/\r\n/g, '')).not.toContain('\n');
});

it('Delete and its undo work on a layer inside a component on its page', async () => {
  setLocalExpectedRoute('/lab'); setLocalScannedRoute('/lab');
  expect(await deleteLocalElement({ key: key(ICON_LAYER), clearSelection: vi.fn(), pushUndo, scannedByKey: labScan() })).toBe(true);
  expect(await read('src/components/Icon.astro')).not.toContain('<b>');
  await replay('before');
  expect(await read('src/components/Icon.astro')).toBe(ICON);
});
