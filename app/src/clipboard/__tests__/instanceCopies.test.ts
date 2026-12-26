/** ⌘D and ⌘C / ⌘V of a component make an instance (Figma), through the real files. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { ScannedElement } from '@/context/SelectionContext';
import { freshLocalProjectId, startLocalDeleteRuntime, stopLocalDeleteRuntime, flushAccepted } from '@/hooks/__tests__/localDeleteRuntime';
import { setLocalExpectedRoute, setLocalPageFile, setLocalScannedRoute } from '@/utils/localPageSync';

const { board } = vi.hoisted(() => ({ board: { html: '' as string | null, canvas: true } }));
vi.mock('../systemClipboard', () => ({
  writeClipboardHtml: async (html: string) => { board.html = `<meta charset='utf-8'>${html}`; return true; },
  readClipboardHtml: async () => board.html,
}));
vi.mock('../fetchElementCopyHtml', () => ({ fetchElementCopyHtml: async () => board.canvas ? '<p class="frozen">Frozen</p>' : null }));

import { copySelection, duplicateSelection, pasteClipboard, type ClipboardActionDeps } from '../clipboardActions';

const LAB = 'src/component-pages/Lab.astro', SITE = 'src/pages/blog/index.astro', P = 'src/components/P.astro';
const LAB_SOURCE = `---
import P from '../components/P.astro';
// @sq-main P
---
<div class="relative w-full min-h-screen">
  <P class="absolute left-[80px] top-[60px]" />
  <div class="absolute left-[10px] top-[400px]">
    <P />
  </div>
</div>
`;
const SITE_SOURCE = "---\nimport P from '../../sections/P.astro';\nconst list = [1, 2];\n---\n<main>\n  <P />\n  {list.map((n) => <Card n={n} />)}\n</main>\n";
const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });
const el = (key: string, parentKey: string | null, tagName: string, more: Partial<ScannedElement>): ScannedElement =>
  ({ key, parentKey, tagName, classes: '', hasSourceTracking: true, rect: rect(0, 0, 10, 10), ...more }) as ScannedElement;
const labScan = [
  el(`${LAB}:5:1`, null, 'div', { classes: 'relative w-full min-h-screen', sourceLocation: { file: LAB, line: 5, column: 1 }, rect: rect(0, 0, 500, 900) }),
  el(`${P}:1:1~s1111111111111111`, `${LAB}:5:1`, 'p', { sourceLocation: { file: P, line: 1, column: 1 }, usageLocation: { file: LAB, line: 6, column: 3 }, rect: rect(80, 60, 100, 40) }),
  el(`${LAB}:7:3`, `${LAB}:5:1`, 'div', { sourceLocation: { file: LAB, line: 7, column: 3 }, rect: rect(10, 400, 100, 40) }),
  el(`${P}:1:1~s2222222222222222`, `${LAB}:7:3`, 'p', { sourceLocation: { file: P, line: 1, column: 1 }, usageLocation: { file: LAB, line: 8, column: 5 } }),
];
const siteScan = [
  el(`${SITE}:5:1`, null, 'main', { sourceLocation: { file: SITE, line: 5, column: 1 } }),
  el(`src/components/Card.astro:1:1~s3333333333333333`, `${SITE}:5:1`, 'p', { sourceLocation: { file: 'src/components/Card.astro', line: 1, column: 1 }, usageLocation: { file: SITE, line: 7, column: 20 } }),
];

let projectId: string;
let runtime: Awaited<ReturnType<typeof startLocalDeleteRuntime>>;
const toast = vi.fn();
function on(pageFile: string, scan: ScannedElement[], selected: string | null): ClipboardActionDeps {
  setLocalPageFile(pageFile); setLocalExpectedRoute(pageFile); setLocalScannedRoute(pageFile);
  const doc = new Y.Doc(); doc.getMap('meta').set('projectId', projectId);
  return { doc, projectId, pageId: 'p', pageFile, entries: selected ? [{ key: selected, elementId: null }] : [], scannedElements: scan,
    scannedByKey: new Map(scan.map(e => [e.key, e])), selectedKey: selected, selectedElementId: null, dispatch: vi.fn(() => true), takeSnapshot: vi.fn(),
    clearSelection: vi.fn(), pushStructuralUndo: vi.fn(), deleteLocalGroup: vi.fn(), toast } as unknown as ClipboardActionDeps;
}
const read = async (file: string) => { await flushAccepted(projectId); return runtime.read(file); };

beforeEach(async () => {
  vi.clearAllMocks(); board.html = null; board.canvas = true;
  projectId = freshLocalProjectId('copies');
  runtime = await startLocalDeleteRuntime(projectId, { [LAB]: LAB_SOURCE, [SITE]: SITE_SOURCE, [P]: '<p>Hi</p>\n', 'src/components/Card.astro': '<p>c</p>\n' });
});
afterEach(async () => { await stopLocalDeleteRuntime(runtime, projectId); });

describe('copies of a component', () => {
  const main = labScan[1].key;

  it('⌘D: an instance beside it, the next one beside that, then the next row', async () => {
    await duplicateSelection(on(LAB, labScan, main));
    expect(await read(LAB)).toContain('  <P class="absolute left-[80px] top-[60px]" />\n  <P class="absolute left-[196px] top-[60px]" />\n');
    await duplicateSelection(on(LAB, labScan, main)); // the canvas has not refreshed: same scan
    expect(await read(LAB)).toContain('<P class="absolute left-[312px] top-[60px]" />');
    await duplicateSelection(on(LAB, labScan, main));
    expect(await read(LAB)).toContain('<P class="absolute left-[80px] top-[116px]" />'); // 428 + 100 is off the 500px artboard
    expect(await read(LAB)).not.toContain('Frozen');
  });

  // Its tag has no offset to compare: the copy landed exactly on it, as if nothing had happened (2026-12-26).
  it('⌘D of one pinned to the right: the copies stand below it, never on top', async () => {
    await stopLocalDeleteRuntime(runtime, projectId);
    projectId = freshLocalProjectId('copies-pinned');
    runtime = await startLocalDeleteRuntime(projectId, { [LAB]: LAB_SOURCE.replace('absolute left-[80px] top-[60px]', 'absolute right-4 top-4'), [P]: '<p>Hi</p>\n' });
    const scan = labScan.map(e => e.key === main ? { ...e, rect: rect(384, 16, 100, 40) } : e);
    await duplicateSelection(on(LAB, scan, main));
    expect(await read(LAB)).toContain('  <P class="absolute right-4 top-4" />\n  <P class="absolute left-[384px] top-[72px]" />\n');
    await duplicateSelection(on(LAB, scan, main)); // the canvas has not refreshed: same scan
    expect(await read(LAB)).toContain('<P class="absolute left-[384px] top-[128px]" />');
  });

  it('⌘D while the canvas is refreshing is not lost', async () => {
    board.canvas = false; // the layer is not drawn at this moment
    await duplicateSelection(on(LAB, labScan, main));
    expect(await read(LAB)).toContain('<P class="absolute left-[196px] top-[60px]" />');
  });

  it('⌘D of a frame that holds one keeps it a component', async () => {
    await duplicateSelection(on(LAB, labScan, labScan[2].key));
    expect((await read(LAB)).match(/<P \/>/g)).toHaveLength(2);
    expect(await read(LAB)).not.toContain('Frozen');
  });

  it('⌘C, another page, ⌘V: an instance there, under a free name, with its import', async () => {
    await copySelection(on(LAB, labScan, main));
    expect(atob(/data-sq-clipboard="([^"]+)"/.exec(board.html!)![1])).not.toContain('import');
    await pasteClipboard(on(SITE, siteScan, siteScan[0].key));
    const page = await read(SITE);
    expect(page).toContain("import P2 from '../../components/P.astro';");
    expect(page).toContain('  <P2 />\n</main>'); // the page lays it out: the artboard's place stays behind
  });

  it('from a page to an artboard: a free spot below everything', async () => {
    const own = [...siteScan.slice(0, 1), el(`${P}:1:1~s4444444444444444`, `${SITE}:5:1`, 'p', { sourceLocation: { file: P, line: 1, column: 1 }, usageLocation: { file: SITE, line: 6, column: 3 } })];
    await copySelection(on(SITE, own, own[1].key));
    await pasteClipboard(on(LAB, labScan, null));
    expect(await read(LAB)).toContain('<P2 class="absolute left-[40px] top-[480px]" />'); // the lowest layer ends at 440
  });

  it('a clipboard that is not our last copy pastes only what it shows', async () => {
    await copySelection(on(LAB, labScan, main));
    board.html = board.html!.replace(/data-sq-clipboard="[^"]+"/, `data-sq-clipboard="${btoa(JSON.stringify({ v: 1, sourceProjectId: projectId, masters: [], assets: [],
      roots: [{ label: 'x', html: '<b>shown</b>', source: { file: LAB, markup: '<script>{evil()}</script>', imports: [], rect: {} } }] }))}"`);
    await pasteClipboard(on(SITE, siteScan, siteScan[0].key));
    expect(await read(SITE)).toContain('<b>shown</b>');
    expect(await read(SITE)).not.toContain('evil');
  });

  it("a loop's copy reads the loop's variable, so its copy is what it shows", async () => {
    await duplicateSelection(on(SITE, siteScan, siteScan[1].key));
    const page = await read(SITE);
    expect(page.match(/<Card/g)).toHaveLength(1);
    expect(page).toContain('Frozen');
  });

  it('one undo step takes the copy and its import back', async () => {
    await copySelection(on(LAB, labScan, main));
    const deps = on(SITE, siteScan, siteScan[0].key);
    await pasteClipboard(deps);
    expect(deps.pushStructuralUndo).toHaveBeenCalledTimes(1);
    const { sourceFiles } = vi.mocked(deps.pushStructuralUndo).mock.calls[0][0].structuralOp;
    expect(sourceFiles?.map(f => [f.file, f.beforeSource])).toEqual([[SITE, SITE_SOURCE]]);
  });
});
