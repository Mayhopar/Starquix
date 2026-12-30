/** Detach on real files: one gesture, one accepted edit, one ⌘Z (2026-12-26 design, part 2). */
import 'fake-indexeddb/auto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactNode } from 'react';
import * as Y from 'yjs';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
import { db } from '@/db';
import { applyCommand } from '@/store/commands';
import { hasLocalMasterOverrides, localOverridesForPlacement } from '@/store/localMasterOverrides';
import { UndoProvider, useUndoContext } from '@/context/UndoContext';
import { flushAccepted, freshLocalProjectId, startLocalDeleteRuntime, stopLocalDeleteRuntime } from '@/hooks/__tests__/localDeleteRuntime';
import { trackClassEdit } from '@/services/inFlightClassEdits';
import { clearLocalPendingSelection, getSelectedKey, noteSelectionChanged, peekLocalPendingSelection } from '@/utils/localPendingSelection';
import { setLocalPageFile } from '@/utils/localPageSync';
import { useCanDetach } from '@/hooks/useCanDetach';
import { handleElementsScanned } from '@/components/Canvas/viewportMessages/scanning';
import { makeFakeCtx } from '@/components/Canvas/viewportMessages/__tests__/fakeContext';
import { settleOverrides } from '@/utils/propOverrides';
import { createSourceIdentityMap, sourceVersion } from '@/vite-plugin/source-transform-identity';
import { acceptFileChanges } from '../fileAcceptance';
import { planMakeComponentFromSource } from '../componentPage';
import { canDetachInstance, detachInstances } from '../detachInstance';

const h = vi.hoisted(() => ({ doc: null as unknown as Y.Doc }));
vi.mock('@/store/EditorContext', () => ({ useEditorDoc: () => h.doc }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

type Loc = { file: string; line: number; column: number };
type Node = { parentKey: string | null; tagName: string; classes?: string; setName?: string; sourceLocation?: Loc; usageLocation?: Loc };
const INDEX = 'src/pages/index.astro', LAB = 'src/component-pages/Lab.astro';
const file = (name: string) => `src/components/${name}.astro`;
const BUTTON = '---\nconst { label = \'Buy\', class: className } = Astro.props;\n---\n<button class:list={["p-2", className]}>{label}</button>\n';
const POSTS = '---\nconst posts = [1, 2];\n---\n<ul>{posts.map(p => <li>{p}</li>)}</ul>\n';
const page = (head: string, body: string) => `---\n${head}\n---\n${body}\n`;
const importOf = (name: string, from = name) => `import ${name} from '../components/${from}.astro';`;

/** The place of the nth `needle`. */
function at(source: string, needle: string, nth = 0, inFile = INDEX): Loc {
  const text = source.replace(/\r\n/g, '\n');
  let i = -1;
  for (let n = 0; n <= nth; n++) i = text.indexOf(needle, i + 1);
  expect(i, needle).toBeGreaterThanOrEqual(0);
  const before = text.slice(0, i);
  return { file: inFile, line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') };
}
/** A placed component's outermost layer, as the canvas reports it. */
const placed = (component: string, usage: Loc, placement: string, extra: Partial<Node> & { copy?: number; line?: number } = {}): [string, Node] => {
  const { copy, line = 4, ...rest } = extra;
  return [`${component}:${line}:1~${placement}${copy ? `#${copy}` : ''}`,
    { parentKey: null, tagName: 'div', sourceLocation: { file: component, line, column: 1 }, usageLocation: usage, ...rest }];
};
const [P1, P2, P3, P4] = ['1', '2', '3', '4'].map(n => `p${n.repeat(16)}`);

let projectId: string;
let runtime: Awaited<ReturnType<typeof startLocalDeleteRuntime>>;
let original: Record<string, string>;
const deselect = vi.fn();
async function start(files: Record<string, string>, pageFile = INDEX) {
  original = files;
  projectId = freshLocalProjectId('detach');
  h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', projectId);
  runtime = await startLocalDeleteRuntime(projectId, files);
  setLocalPageFile(pageFile);
}
beforeEach(() => { vi.clearAllMocks(); clearLocalPendingSelection(); });
afterEach(async () => { cleanup(); await stopLocalDeleteRuntime(runtime, projectId); clearLocalPendingSelection(); vi.restoreAllMocks(); h.doc?.destroy(); });

const read = (f: string) => runtime.read(f);
const run = (scan: Map<string, Node>, keys = [...scan.keys()]) => detachInstances({ doc: h.doc, keys, scannedByKey: scan, deselect });
const edits = () => db.durableEdits.count();
/** The gesture with a claimed snapshot, as the hook runs it. */
async function undoable(action: (snapshot: ReturnType<ReturnType<typeof useUndoContext>['claimSnapshot']>) => Promise<boolean>) {
  const { result } = renderHook(() => useUndoContext(), { wrapper: ({ children }: { children: ReactNode }) => createElement(UndoProvider, null, children) });
  await act(async () => { result.current.takeSnapshot(); expect(await action(result.current.claimSnapshot())).toBe(true); });
  await flushAccepted(projectId);
  const press = async (dir: 'undo' | 'redo') => { await act(async () => { await result.current[dir](); }); await flushAccepted(projectId); };
  return { result, press };
}

describe('T10.1 canDetachInstance', () => {
  const usage = { file: INDEX, line: 5, column: 1 };
  const offered = (entries: Array<[string, Node]>, key = entries[entries.length - 1][0], pageFile: string | null = INDEX) =>
    canDetachInstance(key, new Map(entries), pageFile);
  const body: [string, Node] = [`${INDEX}:4:1`, { parentKey: null, tagName: 'main', sourceLocation: { file: INDEX, line: 4, column: 1 } }];

  it('is offered where the tag stands in the open file', () => {
    expect(offered([body, placed(file('Card'), usage, P1, { parentKey: body[0] })])).toBe(true);
    expect(offered([placed(file('Card'), { ...usage, file: LAB }, P1)], undefined, LAB)).toBe(true);
    expect(offered([body, placed(file('Card'), usage, P1, { parentKey: body[0], copy: 1 })])).toBe(true);
    const card = placed(file('Card'), usage, P1);
    expect(offered([card, placed(file('Icon'), { ...usage, line: 6 }, P2, { parentKey: card[0] })])).toBe(true); // in its slot
    expect(offered([placed(file('Media'), usage, P1)])).toBe(true); // the user's own
    expect(offered([placed('src/ui/Card.astro', usage, P1)])).toBe(true);
  });

  it('is absent for anything else', () => {
    const card = placed(file('Card'), usage, P1);
    expect(offered([body])).toBe(false);
    expect(offered([card, placed(file('Card'), usage, P1, { parentKey: card[0], line: 5 })])).toBe(false);
    expect(offered([card, placed(file('Icon'), { file: file('Card'), line: 5, column: 3 }, P2, { parentKey: card[0] })])).toBe(false);
    expect(offered([placed(file('Nav'), { file: 'src/layouts/Layout.astro', line: 5, column: 3 }, P1)])).toBe(false);
    for (const f of ['src/layouts/Layout.astro', file('sq/Media'), file('sq/Hero'), file('BlogSlot'), file('BlogPaginationNumbered'),
      file('BlogPaginationLoadMore'), 'src/components/Card.tsx', 'node_modules/kit/Card.astro']) expect(offered([placed(f, usage, P1)]), f).toBe(false);
    const frame: [string, Node] = [`${LAB}:6:1`, { parentKey: null, tagName: 'div', setName: 'Card', sourceLocation: { file: LAB, line: 6, column: 1 } }];
    expect(offered([frame, placed(file('Card'), { file: LAB, line: 7, column: 3 }, P1, { parentKey: frame[0] })], undefined, LAB)).toBe(false);
    expect(offered([card], card[0], null)).toBe(false);
    expect(canDetachInstance(null, new Map([card]), INDEX)).toBe(false);
    expect(canDetachInstance('gone', new Map([card]), INDEX)).toBe(false);
  });
});

describe('several instances', () => {
  const SITE = page(`${importOf('Button')}\n${importOf('Posts')}`, '<main>\n  <Button label="One" />\n  <p>x</p>\n  <Button label="Two" />\n</main>').replace(/\n/g, '\r\n');
  const two = () => new Map([placed(file('Button'), at(SITE, '<Button', 1), P2), placed(file('Button'), at(SITE, '<Button'), P1)]);

  it('T10.2 are one accepted edit and one undo step; both places wait to be selected', async () => {
    await start({ [INDEX]: SITE, [file('Button')]: BUTTON, [file('Posts')]: POSTS });
    const scan = two();
    const { result, press } = await undoable(snapshot => detachInstances({ doc: h.doc, keys: [...scan.keys()], scannedByKey: scan, snapshot, deselect }));
    const after = read(INDEX);
    expect(after).toBe(page(importOf('Posts'), '<main>\n  <button class="p-2">One</button>\n  <p>x</p>\n  <button class="p-2">Two</button>\n</main>').replace(/\n/g, '\r\n'));
    expect(await edits()).toBe(1);
    expect(deselect).toHaveBeenCalledTimes(1);
    // The primary selection first, each where it stands after both.
    expect(peekLocalPendingSelection()?.also).toMatchObject([at(after, '<button', 1), at(after, '<button')]);
    expect(toast.success).not.toHaveBeenCalled();
    await press('undo');
    for (const [f, source] of Object.entries(original)) expect(read(f), f).toBe(source);
    expect(result.current.canUndo).toBe(false);
    await press('redo');
    expect(read(INDEX)).toBe(after);
  });

  it('T10.3 two keys of one tag count once, and a copy in a list stands for its tag', async () => {
    const source = page(importOf('Button'), '<ul>{[1, 2].map(() => <Button />)}</ul>');
    await start({ [INDEX]: source, [file('Button')]: BUTTON });
    const usage = at(source, '<Button');
    expect(await run(new Map([placed(file('Button'), usage, P1, { copy: 1 }), placed(file('Button'), usage, P1)]))).toBe(true);
    await flushAccepted(projectId);
    expect(read(INDEX)).toBe('---\n---\n<ul>{[1, 2].map(() => <button class="p-2">Buy</button>)}</ul>\n');
  });

  it('one that cannot become plain layers is left alone: no change, no toast, no step', async () => {
    const source = page(importOf('Posts'), '<Posts /><Posts />');
    await start({ [INDEX]: source, [file('Posts')]: POSTS });
    const scan = new Map([placed(file('Posts'), at(source, '<Posts'), P1), placed(file('Posts'), at(source, '<Posts', 1), P2)]);
    const snapshot = { stage: vi.fn(), commit: vi.fn() };
    expect(await detachInstances({ doc: h.doc, keys: [...scan.keys()], scannedByKey: scan, snapshot, deselect })).toBe(false);
    expect(snapshot.commit).not.toHaveBeenCalled();
    expect(await edits()).toBe(0);
    expect(read(INDEX)).toBe(source);
    for (const said of [toast, toast.error, toast.success, deselect]) expect(said).not.toHaveBeenCalled();
  });

  it('one of each kind: the one that can goes in one step, the other tag stays', async () => {
    const source = page(`${importOf('Button')}\n${importOf('Posts')}`, '<Posts class="a" />\n<Button />');
    await start({ [INDEX]: source, [file('Button')]: BUTTON, [file('Posts')]: POSTS });
    const scan = new Map([placed(file('Posts'), at(source, '<Posts'), P1), placed(file('Button'), at(source, '<Button'), P2)]);
    const { result, press } = await undoable(snapshot => detachInstances({ doc: h.doc, keys: [...scan.keys()], scannedByKey: scan, snapshot, deselect }));
    expect(read(INDEX)).toBe(page(importOf('Posts'), '<Posts class="a" />\n<button class="p-2">Buy</button>'));
    expect(await edits()).toBe(1);
    await press('undo');
    expect(read(INDEX)).toBe(source);
    expect(result.current.canUndo).toBe(false);
  });

  it('T10.9 an instance and one in its slot are both detached', async () => {
    const source = page(`${importOf('Box')}\n${importOf('Button')}`, '<Box>\n  <Button label="In" />\n</Box>');
    await start({ [INDEX]: source, [file('Button')]: BUTTON, [file('Box')]: '<section class="b"><slot /></section>\n' });
    const box = placed(file('Box'), at(source, '<Box'), P1, { line: 1 });
    expect(await run(new Map([box, placed(file('Button'), at(source, '<Button'), P2, { parentKey: box[0] })]))).toBe(true);
    await flushAccepted(projectId);
    expect(read(INDEX)).toMatch(/^---\n---\n<section class="b">\s*<button class="p-2">In<\/button>\s*<\/section>\n$/);
    expect(peekLocalPendingSelection()?.also?.[0]).toMatchObject(at(read(INDEX), '<section'));
  });

  it('a layer that is no instance is left out; alone it does nothing', async () => {
    await start({ [INDEX]: SITE, [file('Button')]: BUTTON, [file('Posts')]: POSTS });
    const plain: [string, Node] = [`${INDEX}:7:3`, { parentKey: null, tagName: 'p', sourceLocation: at(SITE, '<p') }];
    expect(await run(new Map([plain]))).toBe(false);
    expect(await edits()).toBe(0);
    expect(await run(new Map([plain, ...two()]))).toBe(true);
  });
});

it('a frame with an icon becomes plain layers on a page with a style that does not reach it', async () => {
  const styled = (inner: string) => page(`${importOf('Icon')}\nimport Div from '../components/Div.astro';`, `${inner}\n<style>\n  .post { color: red; }\n</style>`);
  const DIV = "---\nimport Icon from './Icon.astro';\nconst { class: className } = Astro.props;\n---\n<div class:list={[\"p-4\", className]}>\n  <Icon />\n</div>\n";
  await start({ [INDEX]: styled('<Div />'), [file('Div')]: DIV, [file('Icon')]: '<svg class="h-6"></svg>\n' });
  expect(await run(new Map([placed(file('Div'), at(styled('<Div />'), '<Div'), P1, { line: 5 })]))).toBe(true);
  await flushAccepted(projectId);
  expect(read(INDEX)).toBe(page(importOf('Icon'), '<div class="p-4">\n  <Icon />\n</div>\n<style>\n  .post { color: red; }\n</style>'));
  expect(toast.success).not.toHaveBeenCalled();
});

describe('T10.4 a change still being saved', () => {
  const source = page(importOf('Card'), '<Card />');
  const CARD = '<div class={Astro.props.divClass ?? "p-1"}>Hi</div>\n';
  const edited = source.replace('<Card />', '<Card divClass="p-9" />');
  const edit = () => acceptFileChanges(`wc://${projectId}`, [{ file: INDEX, beforeSource: source, afterSource: edited }]);
  const scan = () => new Map([placed(file('Card'), at(source, '<Card'), P1, { line: 1 })]);

  it('is in the result when accepted but not on disk', async () => {
    await start({ [INDEX]: source, [file('Card')]: CARD });
    await edit();
    expect(await run(scan())).toBe(true);
    await flushAccepted(projectId);
    expect(read(INDEX)).toBe('---\n---\n<div class="p-9">Hi</div>\n');
  });

  it('is waited for when it is in flight', async () => {
    await start({ [INDEX]: source, [file('Card')]: CARD });
    let go!: () => void;
    void trackClassEdit(projectId, new Promise<void>(resolve => { go = resolve; }).then(edit));
    const done = run(scan());
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(await edits()).toBe(0);
    go();
    expect(await done).toBe(true);
    await flushAccepted(projectId);
    expect(read(INDEX)).toContain('p-9');
  });
});

describe('T10.5 stored changes', () => {
  const CARD = `---\nimport Icon from './Icon.astro';\n---\n<div class={Astro.props.divClass ?? "p-1"}>\n  <Icon />\n  <slot />\n</div>\n`;
  const ICON = '<i class={Astro.props.iClass ?? "a"}>i</i>\n';
  const source = page(`${importOf('Card')}\n${importOf('Icon')}`, '<Card divClass="p-9">\n  <Icon iClass="s" />\n</Card>\n<Card divClass="p-7" />');
  const root = placed(file('Card'), at(source, '<Card'), P1, { classes: 'p-9' });
  const inner = placed(file('Icon'), { file: file('Card'), line: 5, column: 3 }, P2, { line: 1, parentKey: root[0], classes: 'b' });
  const slotted = placed(file('Icon'), at(source, '<Icon'), P3, { line: 1, parentKey: root[0], classes: 's' });
  const other = placed(file('Card'), at(source, '<Card', 1), P4, { classes: 'p-7' });
  const store = ([key, node]: [string, Node], master: string) => {
    applyCommand(h.doc, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: key, classes: master, sourceLocation: node.sourceLocation! });
    applyCommand(h.doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: key, classes: node.classes! });
  };
  const has = ([key]: [string, Node]) => hasLocalMasterOverrides(h.doc, key.split(':')[0], /~(\w+)/.exec(key)![1]);
  const stored = () => [root, inner, slotted, other].map(has);
  beforeEach(async () => {
    await start({ [INDEX]: source, [file('Card')]: CARD, [file('Icon')]: ICON });
    store(root, 'p-1'); store(inner, 'a'); store(slotted, 'a'); store(other, 'p-1');
    applyCommand(h.doc, { type: 'UPDATE_SOURCE_TEXT', sourceKey: root[0], textContent: 'Mine', originalText: 'Hi' });
  });
  afterEach(() => settleOverrides([root, inner, slotted, other].map(([key]) => ({ key, kind: 'classes' })), false));
  const scan = () => new Map([root, inner, slotted, other]);

  it('go with the instance and the components in it, not with its slot or another instance; ⌘Z brings all back', async () => {
    expect(stored()).toEqual([true, true, true, true]);
    const { press } = await undoable(snapshot => detachInstances({ doc: h.doc, keys: [root[0]], scannedByKey: scan(), snapshot, deselect }));
    expect(stored()).toEqual([false, false, true, true]);
    await press('undo');
    expect(stored()).toEqual([true, true, true, true]);
    expect(localOverridesForPlacement(h.doc, file('Card'), P1).map(o => [o.kind, o.value])).toEqual([['classes', 'p-9'], ['text', 'Mine']]);
    for (const [f, text] of Object.entries(original)) expect(read(f), f).toBe(text);
    await press('redo');
    expect(stored()).toEqual([false, false, true, true]);
  });

  it('R19 a scan of the old canvas does not store them again', async () => {
    expect(await run(scan(), [root[0]])).toBe(true);
    const old = [root, inner].map(([key, node]) => ({ key, ...node, masterClasses: key === root[0] ? 'p-1' : 'a', rect: { top: 0, left: 0, width: 1, height: 1 } }));
    const ctx = makeFakeCtx({ env: { doc: h.doc } });
    handleElementsScanned(ctx, { elements: old, route: '/' });
    expect(stored().slice(0, 2)).toEqual([false, false]);
  });

  it('R19 the next instance counts again once the canvas shows the new page, also under a key the detached one had', async () => {
    expect(await run(scan(), [root[0]])).toBe(true);
    await flushAccepted(projectId);
    const after = read(INDEX), stamp = { sourceVersion: sourceVersion(after) };
    const next = { key: root[0], ...root[1], classes: 'p-7', masterClasses: 'p-1', rect: { top: 0, left: 0, width: 1, height: 1 }, usageLocation: { ...at(after, '<Card'), ...stamp } };
    handleElementsScanned(makeFakeCtx({ env: { doc: h.doc } }), { elements: [next], route: '/' });
    expect(localOverridesForPlacement(h.doc, file('Card'), P1).map(o => o.value)).toEqual(['p-7']);
  });

  it('a stored link goes too', async () => {
    const links = h.doc.getMap<Y.Map<unknown>>('sourceLinkAttributes');
    for (const [key] of [root, other]) links.set(key, new Y.Map([['sqMarkup', '<a href="/">x</a>']]));
    expect(await run(scan(), [root[0]])).toBe(true);
    expect([...links.keys()]).toEqual([other[0]]);
  });

  it('stay when the detach is not accepted, and later scans may store again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = { stage: () => { throw new Error('disk src/x.astro'); }, commit: vi.fn() };
    expect(await detachInstances({ doc: h.doc, keys: [root[0]], scannedByKey: scan(), snapshot: failing, deselect })).toBe(false);
    expect(stored()).toEqual([true, true, true, true]);
    expect(failing.commit).not.toHaveBeenCalled();
    expect(vi.mocked(toast.error).mock.calls).toEqual([["Not saved. Couldn't detach the instance"]]);
    expect(deselect).not.toHaveBeenCalled();
    expect(peekLocalPendingSelection()).toBeNull();
    await flushAccepted(projectId);
    expect(read(INDEX)).toBe(source);
  });
});

describe('mains', () => {
  const lab = (head: string, body: string) => page(`${head}\n// @sq-page-name Lab`, `<div class="relative">\n${body}\n</div>`);
  const labUse = (source: string, needle: string, nth = 0) => at(source, needle, nth, LAB);

  it('T10.7 a main becomes plain, its component goes when unused, and the toast says so', async () => {
    const source = lab(`${importOf('Button')}\n// @sq-main Button`, '  <Button class="absolute left-[8px] top-[8px]" />');
    await start({ [LAB]: source, [file('Button')]: BUTTON }, LAB);
    expect(await run(new Map([placed(file('Button'), labUse(source, '<Button'), P1)]))).toBe(true);
    await flushAccepted(projectId);
    expect(read(LAB)).toContain('  <button class="p-2 absolute left-[8px] top-[8px]">Buy</button>');
    expect(read(LAB)).not.toContain('@sq-main');
    expect(() => read(file('Button'))).toThrow('ENOENT');
    expect(vi.mocked(toast.success).mock.calls).toEqual([['Component detached']]);
  });

  it('keeps the component of a main that another page uses', async () => {
    const source = lab(`${importOf('Button')}\n// @sq-main Button`, '  <Button />');
    await start({ [LAB]: source, [file('Button')]: BUTTON, [INDEX]: page(importOf('Button'), '<Button />') }, LAB);
    expect(await run(new Map([placed(file('Button'), labUse(source, '<Button'), P1)]))).toBe(true);
    await flushAccepted(projectId);
    expect(read(file('Button'))).toBe(BUTTON);
  });

  it('T10.8 a main that cannot be plain is left alone, also under another name; the others are detached', async () => {
    const source = lab(`${importOf('List', 'Posts')}\n${importOf('Button')}\n// @sq-main List`, '  <List />\n  <Button />\n  <List />');
    await start({ [LAB]: source, [file('Button')]: BUTTON, [file('Posts')]: POSTS }, LAB);
    const main = placed(file('Posts'), labUse(source, '<List'), P1);
    expect(await run(new Map([main]))).toBe(false);
    expect(await edits()).toBe(0);
    expect(await run(new Map([main, placed(file('Button'), labUse(source, '<Button'), P2), placed(file('Posts'), labUse(source, '<List', 1), P3)]))).toBe(true);
    await flushAccepted(projectId);
    const after = read(LAB);
    expect(after).toContain('  <List />\n  <button class="p-2">Buy</button>\n  <List />');
    expect(after).toContain('// @sq-main List');
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('a second variant in a set frame belongs to the main', async () => {
    const source = lab(importOf('Posts'), '  <div data-sq-set="Posts">\n    <Posts />\n    <Posts size="L" />\n  </div>');
    await start({ [LAB]: source, [file('Posts')]: POSTS }, LAB);
    expect(await run(new Map([placed(file('Posts'), labUse(source, '<Posts', 1), P1)]))).toBe(false);
    expect(await edits()).toBe(0);
  });

  // Review of DET1 (2026-12-27): the shortcut knew what the component inside does, the button did not.
  it.each([['with', '\n<style>\n  .x { color: red; }\n</style>', false], ['without', '', true]])(
    'a main that holds a component, on a page %s a style: the button in the header and the shortcut agree', async (_, style, offered) => {
      const CARD = "---\nimport Icon from './Icon.astro';\nconst { class: className } = Astro.props;\n---\n<div class:list={[\"p-4\", className]}><Icon /></div>\n";
      const source = page(`${importOf('Card')}\n// @sq-page-name Lab\n// @sq-main Card`, `<div class="relative">\n  <Card />\n</div>${style}`);
      await start({ [LAB]: source, [file('Card')]: CARD, [file('Icon')]: '<svg class="h-6"><circle /></svg>\n' }, LAB);
      const main = placed(file('Card'), labUse(source, '<Card'), P1, { line: 5 }), scan = new Map([main]);
      const { result } = renderHook(() => useCanDetach(projectId, [main[0]], scan, LAB));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
      const button = result.current;
      expect({ button, shortcut: await run(scan) }).toEqual({ button: offered, shortcut: offered });
      await flushAccepted(projectId);
      if (!offered) { expect(read(LAB)).toBe(source); expect(read(file('Card'))).toBe(CARD); }
    });
});

it('T10.6 the old canvas selects nothing; the new one selects the detached of two on one line, also after a later edit', async () => {
  const source = page(importOf('Button'), '<p>a</p>\n<Button /><Button />');
  await start({ [INDEX]: source, [file('Button')]: BUTTON });
  expect(await run(new Map([placed(file('Button'), at(source, '<Button', 1), P2)]))).toBe(true);
  await flushAccepted(projectId);
  const after = read(INDEX), later = after.replace('<p>a</p>\n', '');
  const base = { parentKey: null, tagName: 'button', classes: '', rect: { top: 0, left: 0, width: 1, height: 1 } };
  const usage = (text: string, nth: number) => ({ key: `${file('Button')}:4:1~${[P1, P2][nth]}`, ...base, sourceLocation: { file: file('Button'), line: 4, column: 1 },
    usageLocation: { ...at(text, '<Button', nth), sourceVersion: sourceVersion(text) } });
  const own = (text: string) => { const loc = at(text, '<button'); return { key: `${INDEX}:${loc.line}:${loc.column}`, ...base, sourceLocation: { ...loc, sourceVersion: sourceVersion(text) } }; };
  const show = async (elements: object[]) => {
    const ctx = makeFakeCtx({ env: { doc: h.doc } });
    handleElementsScanned(ctx, { elements: elements as never, route: '/' });
    await new Promise(resolve => setTimeout(resolve, 50));
    return vi.mocked(ctx.refs.selectInContext.current).mock.calls.map(c => c[0]);
  };
  expect(await show([usage(source, 0), usage(source, 1)])).toEqual([]);
  // A layer above goes before the canvas refreshed.
  const cut = after.indexOf('<p>'), keep = after.length - cut - '<p>a</p>\n'.length;
  await acceptFileChanges(`wc://${projectId}`, [{ file: INDEX, beforeSource: after, afterSource: later, identityMaps: [createSourceIdentityMap(after, later,
    [{ beforeStart: 0, afterStart: 0, length: cut }, { beforeStart: after.length - keep, afterStart: cut, length: keep }])] }]);
  expect(await show([usage(later, 0), own(later)])).toEqual([own(later).key]);
});

describe('T10.10 pressed again, or not saved', () => {
  it('a second press before the canvas refreshed does nothing', async () => {
    const source = page(importOf('Button'), '<main>\n  <Button />\n</main>');
    await start({ [INDEX]: source, [file('Button')]: BUTTON });
    const scan = new Map([placed(file('Button'), at(source, '<Button'), P1)]);
    const both = await Promise.all([run(scan), run(scan)]);
    expect(both).toEqual([true, false]);
    await flushAccepted(projectId);
    const after = read(INDEX);
    vi.clearAllMocks();
    const snapshot = { stage: vi.fn(), commit: vi.fn() };
    expect(await detachInstances({ doc: h.doc, keys: [...scan.keys()], scannedByKey: scan, snapshot, deselect })).toBe(false);
    expect(snapshot.commit).not.toHaveBeenCalled();
    expect(await edits()).toBe(1);
    expect(read(INDEX)).toBe(after);
    for (const said of [toast, toast.error, toast.success, deselect]) expect(said).not.toHaveBeenCalled();
  });

  it('T10.6 a click while it is saved keeps its selection', async () => {
    const source = page(importOf('Button'), '<Button />');
    await start({ [INDEX]: source, [file('Button')]: BUTTON });
    const done = run(new Map([placed(file('Button'), at(source, '<Button'), P1)]));
    noteSelectionChanged();
    expect(await done).toBe(true);
    expect(deselect).not.toHaveBeenCalled();
    expect(peekLocalPendingSelection()).toBeNull();
    expect(getSelectedKey()).toBeNull();
  });

  it('a canvas that shows a tag the file no longer has is refreshed without a message', async () => {
    const source = page(importOf('Button'), '<Button />');
    await start({ [INDEX]: source, [file('Button')]: BUTTON });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reload = vi.fn(); window.addEventListener('sq:reload-preview', reload, { once: true });
    const usage = { ...at(source, '<Button'), sourceVersion: 's0:1' } as Loc;
    expect(await run(new Map([placed(file('Button'), usage, P1)]))).toBe(false);
    expect(reload).toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});

// Moved from the gesture the main had before.
describe('Create component, then Detach on its main', () => {
  const SOURCE = '---\n---\n<section class="p-4">\n  <p>Card</p>\n</section>\n<p>Plain</p>\n', SECTION = file('Section');
  /** The page's <section> as a component, on disk. */
  async function made() {
    await start({ [LAB]: SOURCE }, LAB);
    await acceptFileChanges(`wc://${projectId}`, planMakeComponentFromSource({ pageFile: LAB, pageSource: SOURCE, existingNames: [], ...at(SOURCE, '<section', 0, LAB) }).files);
    await flushAccepted(projectId);
  }
  const detachMain = async () => {
    // The canvas shows the page as it is now.
    const usage = { ...at(read(LAB), '<Section', 0, LAB), sourceVersion: sourceVersion(read(LAB)) };
    expect(await run(new Map([placed(SECTION, usage, P1)]))).toBe(true);
    await flushAccepted(projectId);
    expect(read(LAB)).toBe(SOURCE);
    expect(vi.mocked(toast.success).mock.calls).toEqual([['Component detached']]);
  };
  const gone = () => expect(() => read(SECTION)).toThrow('ENOENT');
  const stays = () => expect(read(SECTION)).toContain('<section class:list={["p-4", className]}>');
  const site = (declaration: string, name: string) => ['---', declaration, '---', declaration.includes('?raw') ? '<pre>{code}</pre>' : `<${name} />`, ''].join('\n');

  it('restores the page bytes and removes the component file, as one edit', async () => {
    await made();
    await detachMain();
    gone();
    expect(await edits()).toBe(2);
  });

  it.each([
    "import Section from '../components/Section.astro';",
    "import Section from /* copy */ '../components/Section.astro';",
    "import Section from'../components/Section.astro';",
    "import code from '../components/Section.astro?raw';",
    "const direction = 'from'; import Section from '../components/Section.astro';",
    "const direction = 'from'; const Section = (await import('../components/Section.astro')).default;",
  ])('keeps the component file for a site import %s', async declaration => {
    await made();
    mkdirSync(join(runtime.root, 'src/pages'), { recursive: true });
    writeFileSync(join(runtime.root, INDEX), site(declaration, 'Section'));
    await detachMain();
    stays();
    expect(read(INDEX)).toBe(site(declaration, 'Section'));
  });

  it.each([
    ["import Copy from /* copy */ '../components/Section.astro';", false],
    ["import code from'../components/Section.astro?raw';", false],
    ["const direction = 'from'; import Copy from '../components/Section.astro';", false],
    ["const direction = 'from'; const Copy = (await import('../components/Section.astro')).default;", false],
    ["const direction = 'from'; import Copy from '@/components/\\u0053ection.astro';", false],
    ["import Copy from '../components/Other.astro';", true],
  ] as const)('asks an edit still being saved before the file goes: %s', async (declaration, deleted) => {
    await made();
    await acceptFileChanges(`wc://${projectId}`, [{ file: INDEX, beforeSource: null, afterSource: site(declaration, 'Copy') }]);
    expect(() => read(INDEX)).toThrow('ENOENT');
    await detachMain();
    expect(read(INDEX)).toBe(site(declaration, 'Copy'));
    if (deleted) gone(); else stays();
  });
});
