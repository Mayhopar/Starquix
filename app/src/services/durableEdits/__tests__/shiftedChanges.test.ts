/**
 * Changes made on an instance stay on their layer and on their copy when a
 * gesture moves the lines of a component or renumbers its copies
 * (2026-12-26 design, ruling S17).
 *
 * Real files, real gestures. The canvas is `render()`: the scan Astro and the
 * tagger would give for the files on disk, with the tagger's own placement ids.
 * A stored change is right when the layer it is keyed to shows that value.
 */
import 'fake-indexeddb/auto';
import { createElement, type ReactNode } from 'react';
import * as Y from 'yjs';
import { act, cleanup, renderHook } from '@testing-library/react';
import { parse } from '@astrojs/compiler';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
import { ClassStoreProvider, useClassStore } from '@/context/ClassStoreContext';
import { localOverridesFragment } from '@/components/Canvas/previewSrc';
import { diffSourceText } from '@/components/Canvas/sourceTextSync';
import { UndoProvider, useUndoContext } from '@/context/UndoContext';
import type { ScannedElement } from '@/context/SelectionContext';
import { handleElementsScanned } from '@/components/Canvas/viewportMessages/scanning';
import { makeFakeCtx, makeFakeIframe } from '@/components/Canvas/viewportMessages/__tests__/fakeContext';
import { createLocalComponent, deleteLocalElement, moveLocalElement, wrapLocalElements } from '@/components/Editor/localStructuralOps';
import { insertLocalComponent } from '@/components/Editor/localComponentInsert';
import { deleteLocalElementGroup } from '@/hooks/useKeyboardShortcuts';
import { flushAccepted, freshLocalProjectId, startLocalDeleteRuntime, stopLocalDeleteRuntime } from '@/hooks/__tests__/localDeleteRuntime';
import { restoreSourceText, serializeSourceText } from '@/hooks/useSourceTextPersistence';
import { KEY_SCHEME, restoreSourceClasses, restoreSourceImageAttrs, serializeSourceClasses, serializeSourceImageAttrs } from '@/hooks/useSourceOverridesPersistence';
import { unlandedIntents } from '@/services/classIntents';
import { getFileValue, resetClassWriteBaselines } from '@/services/classWriteBaseline';
import type { MutationSnapshot } from '@/store/documentMutation';
import { assertNoUnpushedInstanceOverlays } from '@/export/instanceOverlayGuard';
import { localOverridesForPlacement, resetLocalOverrides, type LocalMasterOverride } from '@/store/localMasterOverrides';
import { forEachEditedSourceClassEntry, forEachSourceImageAttrsEntry } from '@/store/sourceOverrideEntries';
import { forEachSourceTextEntry } from '@/store/sourceTextEntries';
import { acceptEditorCommands } from '@/store/commandGesture';
import { dispatchDurableAction } from '@/store/durableDispatch';
import { mergeStructuralRecords, type StructuralOp, type StructuralUndoRecord } from '@/store/structuralUndo';
import { setLocalExpectedRoute, setLocalPageFile } from '@/utils/localPageSync';
import { captureLocalWriteOrigin } from '@/utils/localWriteScope';
import { clearLocalPendingSelection } from '@/utils/localPendingSelection';
import { noteScan, settleOverrides, tellsMaster } from '@/utils/propOverrides';
import { recoverStaleCanvas } from '@/utils/sourceActionFeedback';
import { sourceVersion } from '@/vite-plugin/source-transform-identity';
import goldens from '@/vite-plugin/__tests__/fixtures/sq-tagging-goldens.json';
import { elementFallbacks, transformCompiledOutput } from '../../../../../preview-template/src/plugins/sq-tagging.js';
import { awaitAccepted } from '../acceptance';
import { addVariantOnComponentPage } from '../componentSet';
import { addBooleanPropertyOnComponent, addTextPropertyOnComponent, removeBooleanPropertyOnComponent, removeTextPropertyOnComponent, renameComponentProperty } from '../componentProperties';
import { addPropertyOnSet, removePropertyOnSet, renamePropertyOnSet, type SetGestureArgs } from '../componentSetProperties';
import { acceptFileChanges } from '../fileAcceptance';
import { deleteComponents, restoreComponent } from '../deleteComponents';
import { withDeletedMark } from '../deletedMark';
import { detachInstances } from '../detachInstance';
import { _forgetWrittenOverridesForTests, resetAllChanges } from '../propOverrideCommands';
import { acceptStructuralOperations } from '../structuralAcceptance';
import type { DurableFileChange } from '../types';

const h = vi.hoisted(() => ({ doc: null as unknown as Y.Doc, names: [] as string[] }));
vi.mock('@/store/EditorContext', () => ({ useEditorDoc: () => h.doc }));
vi.mock('@/hooks/useComponentLibrary', () => ({ projectComponentNames: () => [...h.names] }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

const PAGE = 'src/pages/index.astro', LAB = 'src/component-pages/Lab.astro', B = 'src/components/B.astro';
const ROUTES: Record<string, string> = { [PAGE]: '/', [LAB]: '/lab', 'src/pages/about.astro': '/about' };
const card = (frontmatter = '// a card') => `---
${frontmatter}
---
<div class="card">
  <h2 class={Astro.props.h2Class ?? "text-xl"}>{Astro.props.h2Text ?? "Title"}</h2>
  <p class={Astro.props.pClass ?? "text-sm"}>{Astro.props.pText ?? "A note"}</p>
  <img src={Astro.props.imgSrc ?? "/a.png"} alt="A" />
</div>
`;
const importOf = (name: string) => `import ${name} from '../components/${name}.astro';\n`;
const page = (body: string, names = ['B']) => `---\n${names.map(importOf).join('')}---\n<main>\n${body.split('\n').map(l => `  ${l}\n`).join('')}</main>\n`;
const MAIN = '<B class="absolute left-[80px] top-[60px]" />';
const lab = page(MAIN).replace('---\n<main>', '// @sq-main B\n---\n<main>');
const crlf = (text: string) => text.replace(/\n/g, '\r\n');

// ── The canvas ──────────────────────────────────────────────────────────────

/** The tagger's own `$$sqSite`: the ids of a placed component, from those of the one that placed it. */
let site: (props: { 'data-sq-p': string } | null, stamped: string, ordinal: string, legacy: string) => string;
beforeAll(async () => {
  const g = (goldens as unknown as Array<{ name: string; source: string; filePath: string; compiled: string }>).find(x => x.name === 'page')!;
  const { code } = (await transformCompiledOutput(g.compiled, g.source, g.filePath, '/proj', 'relative', parse, { placements: true }))!;
  site = new Function(`${code.slice(0, code.indexOf('\nimport {'))}; return $$sqSite;`)();
});

type Props = Record<string, string>;
/** `X="…"`, `X={"…"}` and `X={Astro.props.Y}` of a tag, for a component that was given `props`. */
function given(tag: string, props: Props): Props {
  const out: Props = {};
  for (const [, name, quoted, code] of tag.matchAll(/\s([\w:-]+)=(?:"([^"]*)"|\{((?:[^{}"]|"[^"]*")*)\})/g)) {
    const read = code && /^Astro\.props\.(\w+)$/.exec(code);
    const value = quoted ?? (read ? props[read[1]] : code && /^"/.test(code) ? JSON.parse(code) as string : undefined);
    if (value !== undefined) out[name] = value;
  }
  return out;
}
/** What `Astro.props.X ?? "lit"` or a literal shows. `master`: only when the page can say something else. */
function shown(text: string, props: Props): { value: string; master?: string } {
  const m = /^\{?Astro\.props\.(\w+) \?\? "([^"]*)"\}?$/.exec(text);
  if (m) return { value: props[m[1]] ?? m[2], master: m[2] };
  const code = /^\{?Astro\.props\.(\w+) \?\? c\}?$/.exec(text); // `const c = "a"`: the tagger reports no master for code
  return { value: code ? props[code[1]] ?? 'a' : text };
}

function render(pageFile = PAGE): ScannedElement[] {
  const out: ScannedElement[] = [], seen = new Map<string, number>();
  const read = (file: string) => { const raw = runtime.read(file); return { version: sourceVersion(raw), lines: raw.replace(/\r\n/g, '\n').split('\n') }; };
  const draw = (file: string, props: Props, chain: string, usage: { file: string; line: number; column: number; sourceVersion: string } | undefined, parentKey: string | null, times = 1) => {
    const { version, lines } = read(file);
    const start = lines[0] === '---' ? lines.indexOf('---', 1) + 1 : 0;
    const imports = new Map([...lines.slice(0, start).join('\n').matchAll(/import (\w+) from '([^']+)'/g)].map(m => [m[1], m[2]]));
    for (let copy = 0; copy < times; copy++) {
      const counts = new Map<string, number>();
      let root = parentKey;
      lines.forEach((text, i) => {
        if (i < start) return;
        for (const m of text.matchAll(/<([A-Za-z]\w*)((?:\s[\w:-]+=(?:"[^"]*"|\{(?:[^{}"]|"[^"]*")*\})|\s[\w:-]+)*)\s*\/?>/g)) {
          const [whole, name, attrs] = m, column = m.index + 1, at = { file, line: i + 1, column, sourceVersion: version };
          if (/^[A-Z]/.test(name)) {
            const spec = imports.get(name)!, n = counts.get(spec) ?? 0; counts.set(spec, n + 1);
            const ordinal = `${file}|${spec}#${n}`;
            const inside = site(chain ? { 'data-sq-p': chain } : null, ordinal, ordinal, `${file}:${i + 1}:${column}`);
            draw(`src/components/${spec.split('/').pop()}`, given(attrs, props), inside, at, root, /\.map\(/.test(text.slice(0, m.index)) ? 3 : 1);
            continue;
          }
          if (name === 'slot') continue;
          const p = chain.split(' ')[0], base = `${file}:${i + 1}:${column}${p ? `~${p}` : ''}`;
          const nth = seen.get(base) ?? 0; seen.set(base, nth + 1);
          const value = (attr: string) => { const v = new RegExp(`\\s${attr}=(?:"([^"]*)"|\\{((?:[^{}"]|"[^"]*")*)\\})`).exec(attrs); return v ? shown(v[1] ?? v[2], props) : undefined; };
          const rest = text.slice(m.index + whole.length), end = rest.indexOf(`</${name}>`);
          const content = end >= 0 && !/<[A-Za-z]/.test(rest.slice(0, end)) ? shown(rest.slice(0, end), props) : undefined;
          const list = /class:list=\{Astro\.props\.(\w+) \?\? \[([^\]]*)\]\}/.exec(attrs), markup = /^\{Astro\.props\.(\w+) \? <Fragment [^>]*> : <>(.*)<\/>\}/.exec(rest);
          // A class list, an expression and inline markup: the tagger reports no master for them.
          const classes = list ? { value: props[list[1]] ?? list[2].replace(/[",]/g, ''), master: undefined } : value('class'), src = value('src');
          const key = nth ? `${base}#${nth}` : base;
          out.push({ key, parentKey: root, tagName: name, classes: classes?.value ?? '', masterClasses: classes?.master,
            textContent: (markup ? (props[markup[1]] ?? markup[2]).replace(/<[^>]*>/g, '') : content?.value)?.trim().slice(0, 200), masterText: content?.master?.trim().slice(0, 200), imageAlt: value('alt')?.value,
            imageSrc: src?.value, masterSrc: src?.master, sourceLocation: at, usageLocation: usage, rect: { top: 0, left: 0, width: 10, height: 10 }, hasSourceTracking: true } as ScannedElement);
          root ??= key;
          if (markup) break;
        }
      });
    }
  };
  draw(pageFile, {}, '', undefined, null);
  return out;
}

/** What the document should hold for a scan: every layer that shows something else than its component says. */
const wanted = (elements: ScannedElement[]) => Object.fromEntries(elements.flatMap(el => [
  ...(el.masterClasses !== undefined && el.classes !== el.masterClasses ? [[`class ${el.key}`, el.classes]] : []),
  ...(el.masterText !== undefined && el.textContent !== el.masterText && el.textContent!.length < 200 ? [[`text ${el.key}`, el.textContent]] : []),
  ...(el.masterSrc !== undefined && el.imageSrc !== el.masterSrc ? [[`src ${el.key}`, el.imageSrc]] : []),
]));
function stored(doc = h.doc): Record<string, string> {
  const out: Record<string, string> = {};
  forEachEditedSourceClassEntry(doc, e => { out[`class ${e.key}`] = e.classes; });
  forEachSourceTextEntry(doc, e => { out[`text ${e.key}`] = e.textContent; });
  forEachSourceImageAttrsEntry(doc, e => { for (const [name, value] of Object.entries(e.attributes)) out[`${name} ${e.key}`] = value; });
  return out;
}

let projectId: string, files: Record<string, string>;
let runtime: Awaited<ReturnType<typeof startLocalDeleteRuntime>>;
let undoApi: { current: ReturnType<typeof useUndoContext> };
let classApi: ReturnType<typeof useClassStore>;
/** What the editor told the canvas by itself, outside of a scan: `[key, value]`. */
const told: Array<[string, string]> = [];
const post = makeFakeIframe();

/** One look at the canvas. Returns every value it was told to paint that its layer does not show. */
let canvas: ScannedElement[] = [];
async function look(elements = render()): Promise<string[]> {
  canvas = elements;
  noteScan(elements);
  post.postMessage.mockClear();
  handleElementsScanned(makeFakeCtx({ refs: { iframe: post.iframe }, env: { doc: h.doc } }), { elements, route: ROUTES[open] });
  await new Promise(resolve => setTimeout(resolve, 20)); // the scan writes stored changes into files on its own time
  await awaitAccepted(projectId); await flushAccepted(projectId);
  const byKey = new Map(elements.map(el => [el.key, el]));
  return post.postMessage.mock.calls.map(([m]) => m as { type: string; payload: { key: string; textContent?: string; classes?: string; attribute?: string; value?: string } }).flatMap(({ type, payload: p }) => {
    const el = byKey.get(p.key);
    const [told, shows] = type === 'UPDATE_TEXT' ? [p.textContent?.slice(0, 200), el?.textContent] : type === 'UPDATE_CLASSES' ? [p.classes, el?.classes]
      : type === 'UPDATE_IMAGE_ATTRIBUTE' && p.attribute === 'src' ? [p.value, el?.imageSrc] : [undefined, undefined];
    return told === shows ? [] : [`${p.key} was told ${told}, shows ${shows}`];
  });
}
let open = PAGE;
function openPage(file: string) { open = file; setLocalPageFile(file); setLocalExpectedRoute(ROUTES[file]); }

async function start(given: Record<string, string>, pageFile = PAGE) {
  files = given;
  projectId = freshLocalProjectId('stored');
  localStorage.setItem('sq_projects', JSON.stringify([]));
  h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', projectId);
  h.names = Object.keys(files).filter(f => f.startsWith('src/components/')).map(f => f.split('/').pop()!.replace('.astro', ''));
  runtime = await startLocalDeleteRuntime(projectId, files);
  undoApi = renderHook(() => { classApi = useClassStore(); return useUndoContext(); }, { wrapper: ({ children }: { children: ReactNode }) =>
    createElement(UndoProvider, null, createElement(ClassStoreProvider, null, children)) }).result;
  vi.spyOn(window, 'postMessage').mockImplementation(((message: { type?: string; payload?: { key: string; classes?: string; value?: string; attribute?: string } }) => {
    if (message.type === 'SYNC_CLASSES_TO_IFRAME') told.push([message.payload!.key, message.payload!.classes!]);
    if (/^RESTORE_/.test(message.type ?? '')) told.push([message.payload!.key, 'what the file said']);
    if (message.type === 'SYNC_IMAGE_ATTR_TO_IFRAME' && message.payload!.attribute === 'src') told.push([message.payload!.key, message.payload!.value!]);
  }) as typeof window.postMessage);
  // As ViewportFrame does it.
  const texts = h.doc.getMap<Y.Map<unknown>>('sourceText'), read = () => Object.fromEntries([...texts].map(([key, entry]) => [key, entry.get('textContent') as string]));
  let shownTexts = read();
  texts.observeDeep(() => {
    const undoing = undoApi.current.isUndoingRef.current, plan = diffSourceText(shownTexts, read(), undoing);
    shownTexts = plan.nextPrev;
    if (undoing) told.push(...plan.changed.map(({ key, textContent }): [string, string] => [key, textContent]), ...plan.removed.map((key): [string, string] => [key, 'what the file said']));
  });
  openPage(pageFile);
  // Module state of the test before: the same keys, waiting for a canvas that is gone.
  settleOverrides(render().flatMap(({ key }) => ['classes', 'text', 'image'].map(kind => ({ key, kind }))), false);
  expect(await look()).toEqual([]);
  expect(stored()).toEqual(wanted(render()));
  expect(disk()).toEqual(files);
}
const disk = () => Object.fromEntries(Object.keys(files).map(f => { try { return [f, runtime.read(f)]; } catch { return [f, null]; } }));
const tag = (props: Props = {}) => `<B${Object.entries(props).map(([k, v]) => ` ${k}="${v}"`).join('')} />`;

/**
 * After an accepted step, of which the canvas still shows the page before. What
 * the document holds now is right (what the tags carry comes with the next
 * scan), a late scan of the old page changes nothing, and the new page is stored
 * again as it is.
 */
async function settled(before: ScannedElement[]) {
  await flushAccepted(projectId);
  const showed = new Map(before.map(el => [el.key, el.tagName === 'img' ? el.imageSrc : el.tagName === 'h2' || el.tagName === 'p' ? [el.classes, el.textContent] : el.classes]));
  expect(told.splice(0).filter(([key, value]) => showed.has(key) && ![showed.get(key)].flat().includes(value)), 'told the canvas').toEqual([]);
  const now = render(open), want = wanted(render(PAGE)), bytes = disk();
  expect(want, 'right after the step').toMatchObject(stored());
  if (open === PAGE) {
    const held = stored();
    expect(await look(before), 'the old canvas').toEqual([]);
    expect(stored()).toEqual(held);
    expect(disk()).toEqual(bytes);
  }
  expect(await look(now), 'the new canvas').toEqual([]);
  for (const el of now) if (el.masterText !== undefined) expect(getFileValue('text', el.key), 'what the file says there').toBe(el.masterText);
  if (open === PAGE) expect(stored()).toEqual(want); else expect(want).toMatchObject(stored());
  expect(disk()).toEqual(bytes);
  // All of it is in the files: publishing is not refused.
  if (open === PAGE) expect(() => assertNoUnpushedInstanceOverlays(h.doc, new Map(Object.entries(bytes).flatMap(([file, text]) => text === null ? [] : [[file, text] as const])))).not.toThrow();
}
/** The project is closed and opened: the document comes back from the browser's storage, nothing else does. */
async function reopen(check?: () => Promise<void>, keepsRecord = !!check) {
  const bytes = disk();
  const blob = (entries: object) => JSON.stringify({ keyScheme: KEY_SCHEME, entries });
  localStorage.setItem(`sq:source-text:${projectId}`, blob(serializeSourceText(h.doc)));
  localStorage.setItem(`sq:source-classes:${projectId}`, blob(serializeSourceClasses(h.doc)));
  localStorage.setItem(`sq:source-images:${projectId}`, blob(serializeSourceImageAttrs(h.doc)));
  if (!keepsRecord) localStorage.removeItem(`sq:override-migrated:${projectId}`);
  cleanup(); _forgetWrittenOverridesForTests(); resetClassWriteBaselines();
  h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', projectId);
  restoreSourceText(h.doc, projectId); restoreSourceClasses(h.doc, projectId); restoreSourceImageAttrs(h.doc, projectId);
  openPage(PAGE);
  if (check) { await check(); return; }
  expect(await look(), 'a new session').toEqual([]);
  expect(stored()).toEqual(wanted(render()));
  expect(disk(), 'a new session writes nothing').toEqual(bytes);
}
/** One gesture, then ⌘Z, ⇧⌘Z and a new session. */
async function through(gesture: () => Promise<unknown>, keepsRecord = false) {
  const [bytes, held] = [disk(), stored()];
  let before = render(PAGE);
  await act(async () => { await gesture(); });
  await settled(before);
  const after = disk();
  expect(after).not.toEqual(bytes);
  before = render(PAGE);
  await act(async () => { await undoApi.current.undo(); });
  await flushAccepted(projectId);
  expect(stored(), 'undo').toEqual(held);
  await settled(before);
  expect(disk()).toEqual(bytes);
  before = render(PAGE);
  await act(async () => { await undoApi.current.redo(); });
  await settled(before);
  expect(disk(), 'redo').toEqual(after);
  expect(toast.error).not.toHaveBeenCalled();
  await reopen(undefined, keepsRecord);
}
const withSnapshot = async (run: (snapshot: MutationSnapshot | undefined) => Promise<{ ok: boolean } | boolean>) => {
  undoApi.current.takeSnapshot();
  const result = await run(undoApi.current.claimSnapshot());
  expect(result === true || (result as { ok: boolean }).ok).toBe(true);
};
const remove = () => withSnapshot(snapshot => deleteComponents({ projectId, projectPath: `wc://${projectId}`, components: [B], snapshot }));
const restore = () => withSnapshot(snapshot => restoreComponent({ projectId, component: B, snapshot }));

beforeEach(() => { vi.clearAllMocks(); told.length = 0; localStorage.clear(); clearLocalPendingSelection(); resetClassWriteBaselines(); });
afterEach(async () => { cleanup(); await stopLocalDeleteRuntime(runtime, projectId); vi.restoreAllMocks(); h.doc?.destroy(); });

// ── A line more or less in the component ────────────────────────────────────

const PARAGRAPH = { pText: 'Mine' };
const EVERY = { h2Class: 'text-xl italic', pText: 'Mine', pClass: 'text-lg', imgSrc: '/mine.png' };
const bodies: Array<[string, string, (text: string) => string]> = [
  ['the text of one layer', tag(PARAGRAPH), t => t],
  ['class, text and image', tag(EVERY), t => t],
  ['two instances', `${tag(EVERY)}\n${tag({ h2Text: 'Other', pClass: 'text-base' })}`, t => t],
  ['Windows line ends', `${tag(EVERY)}\n${tag(PARAGRAPH)}`, crlf],
  ['a list', '{[1, 2, 3].map(() => <B pText="Mine" pClass="text-lg" />)}', t => t],
  ['a list with classes on two layers in a row', '{[1, 2, 3].map(() => <B h2Class="text-xl italic" pClass="text-lg" />)}', t => t],
];
describe.each(bodies)('A: the component gets or loses its mark (%s)', (_name, body, ends) => {
  const project = (component = card()) => ({ [B]: ends(component), [PAGE]: ends(page(body)), [LAB]: ends(lab) });

  it('Delete in Assets', async () => { await start(project()); await through(remove); });
  it('Delete in Assets, of a component without frontmatter', async () => { await start(project(card().replace(/^---\n.*\n---\n/, ''))); await through(remove); });
  it('Restore', async () => {
    await start({ ...project(withDeletedMark(card(), { page: LAB, markup: MAIN })), [LAB]: ends(page('<p>Text</p>', [])) });
    await through(restore);
    expect(runtime.read(B)).toBe(ends(card()));
  });
  it('Delete, then Restore, then both undone', async () => {
    await start(project());
    const held = stored();
    for (const step of [remove, restore, () => undoApi.current.undo(), () => undoApi.current.undo()]) {
      const before = render();
      await act(async () => { await step(); });
      await settled(before);
    }
    expect(stored()).toEqual(held);
    expect(disk()).toEqual(files);
  });
  it('Delete of the main on its component page', async () => {
    await start(project());
    openPage(LAB); await look();
    const layer = render(LAB).find(el => el.sourceLocation?.file === B)!;
    await through(async () => {
      expect(await deleteLocalElement({ key: layer.key, scannedByKey: new Map(render(LAB).map(el => [el.key, el])), clearSelection: vi.fn(), pushUndo: undoApi.current.pushStructuralUndo })).toBe(true);
      expect(runtime.read(LAB)).toBeTruthy();
    });
    expect(runtime.read(B)).toContain('@sq-deleted');
  });
  it('inserting the library section again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<section>library</section>\n', { status: 200, headers: { 'content-type': 'text/plain' } })));
    await start({ ...project(withDeletedMark(card(), null)), [LAB]: ends(page('<p>Text</p>', [])) });
    await through(async () => {
      const component = { name: 'B', path: 'library/B.astro', source: 'built-in' as const, html: '<section></section>', category: 'Other', props: [], slots: [], dependencies: [] };
      expect(await insertLocalComponent({ component, selection: null, scannedElements: render(), pageFile: PAGE, localProjectPath: `wc://${projectId}`, pushUndo: undoApi.current.pushStructuralUndo })).toMatchObject({ ok: true });
    });
    expect(runtime.read(B)).toBe(ends(card()));
  });
});

// ── A copy more or less on the page ─────────────────────────────────────────

const COPIES = ['One', 'Two', 'Three'].map((h2Text, i) => tag({ h2Text, pClass: `text-[${i + 10}px]`, imgSrc: `/${i}.png` }));
/** The outermost layers of the instances on the page, in order. */
const roots = () => canvas.filter(el => el.sourceLocation?.file !== PAGE && el.sourceLocation?.file !== undefined && el.tagName === 'div');
const byKey = () => new Map(canvas.map(el => [el.key, el]));
const detach = (...nth: number[]) => () => withSnapshot(snapshot => detachInstances({ doc: h.doc, keys: nth.map(n => roots()[n].key), scannedByKey: byKey(), deselect: vi.fn(), snapshot }));

describe('B: detaching to plain layers', () => {
  const frontmatter = '// a card';
  const project = (body = COPIES.join('\n')) => ({ [B]: card(frontmatter), [PAGE]: page(body) });
  it.each([['the first', [0]], ['the middle one', [1]], ['the last', [2]], ['two at once', [0, 1]], ['the outer two', [2, 0]]])('%s of three', async (_which, nth) => {
    await start(project());
    await through(detach(...nth));
    if (nth.includes(0)) expect(runtime.read(PAGE)).toMatch(/<h2 class="text-xl">One/);
  });
  it('one of one line, which moves no line of the page', async () => {
    const line = (divText: string) => tag({ divText });
    await start({ [B]: `---\n${frontmatter}\n---\n<div class="card">{Astro.props.divText ?? "Title"}</div>\n`, [PAGE]: page(['One', 'Two', 'Three'].map(line).join('\n')) });
    await through(detach(0));
  });
  it('with Windows line ends', async () => { await start({ [B]: crlf(card(frontmatter)), [PAGE]: crlf(page(COPIES.join('\n'))) }); await through(detach(0)); });
  it('one before a list', async () => {
    await start(project(`${COPIES[0]}\n{[1, 2, 3].map(() => ${COPIES[1]})}\n${COPIES[2]}`));
    await through(detach(0));
  });
  it('a list before one', async () => {
    await start(project(`{[1, 2, 3].map(() => ${COPIES[0]})}\n${COPIES[1]}`));
    await through(detach(1));
  });
  it('a copy inside the slot of another one', async () => {
    const box = 'src/components/Box.astro';
    const body = `<Box>\n  ${COPIES[0]}\n</Box>\n${COPIES[1]}`;
    await start({ [B]: card(frontmatter), [box]: '---\n---\n<section class="box"><slot /></section>\n', [PAGE]: page(body, ['B', 'Box']) });
    await through(detach(0));
  });
  it('one that places another component itself', async () => {
    const outer = 'src/components/Outer.astro';
    await start({ [B]: card(), [outer]: `---\n${importOf('B').replace('../components', '.')}${frontmatter}\n---\n<div class="outer">\n  <B h2Text={Astro.props.bH2Text} />\n</div>\n`,
      [PAGE]: page(['One', 'Two'].map(text => `<Outer bH2Text="${text}" />`).join('\n'), ['Outer']) });
    expect(Object.values(stored())).toEqual(['One', 'Two']);
    const first = canvas.find(el => el.classes === 'outer')!;
    await through(() => withSnapshot(snapshot => detachInstances({ doc: h.doc, keys: [first.key], scannedByKey: byKey(), deselect: vi.fn(), snapshot })));
  });
  it('the one whose slot holds another copy', async () => {
    const box = 'src/components/Box.astro';
    const body = `<Box>\n  ${COPIES[0]}\n</Box>\n${COPIES[1]}`;
    await start({ [B]: card(), [box]: `---\n${frontmatter}\n---\n<section class="box"><slot /></section>\n`, [PAGE]: page(body, ['B', 'Box']) });
    const section = () => canvas.find(el => el.tagName === 'section')!;
    await through(() => withSnapshot(snapshot => detachInstances({ doc: h.doc, keys: [section().key], scannedByKey: byKey(), deselect: vi.fn(), snapshot })));
  });
});

describe('B: other gestures that change the order of the copies', () => {
  const project = () => ({ [B]: card(), [PAGE]: page(COPIES.join('\n')) });
  const at = (n: number) => roots()[n].usageLocation!;
  const pushUndo = (r: Parameters<ReturnType<typeof useUndoContext>['pushStructuralUndo']>[0]) => undoApi.current.pushStructuralUndo(r);

  /** As paste and duplicate write: one accepted operation, one undo record with its files. */
  const structural = async (op: StructuralOp, pageFile = PAGE) => {
    const origin = { ...captureLocalWriteOrigin(), pageFile };
    const [result] = await acceptStructuralOperations(async () => [op], { origin });
    pushUndo({ origin, structuralOp: { forward: [], inverse: [], sourceFiles: result.sourceFiles as DurableFileChange[] } });
  };

  it.each([0, 1, 2])('Delete of copy %i on the canvas', async n => {
    await start(project());
    await through(async () => { expect(await deleteLocalElement({ key: roots()[n].key, scannedByKey: byKey(), clearSelection: vi.fn(), pushUndo })).toBe(true); });
  });
  it('Delete of two copies at once, and Cut, which takes the same way', async () => {
    await start(project());
    await through(() => deleteLocalElementGroup([0, 1].map(n => ({ key: roots()[n].key, elementId: null })), { scannedByKey: byKey(), clearSelection: vi.fn(), pushUndo,
      takeSnapshot: () => {}, docDeps: { doc: h.doc }, keepComponents: true } as unknown as Parameters<typeof deleteLocalElementGroup>[1]));
  });
  it('a copy pasted or duplicated before the others', async () => {
    await start(project());
    await through(async () => {
      await structural({ kind: 'insert', loc: at(0), markup: tag({ h2Text: 'New' }), position: 'before' });
    });
  });
  it.each([[0, 2, 'after'], [2, 0, 'before'], [0, 1, 'after']] as const)('copy %i moved past copy %i', async (from, to, position) => {
    await start(project());
    await through(async () => { expect(await moveLocalElement({ key: roots()[from].key, targetKey: roots()[to].key, position, scannedByKey: byKey(), pushUndo })).toBe(true); });
  });
  it('a component made from a layer that holds the first copy', async () => {
    await start({ [B]: card(), [PAGE]: page(`<section class="s">\n  ${COPIES[0]}\n</section>\n${COPIES[1]}\n${COPIES[2]}`) });
    await through(async () => { expect(await createLocalComponent({ keys: [canvas.find(el => el.tagName === 'section')!.key], scannedByKey: byKey(), pushUndo, deselect: vi.fn() })).toBe(true); }, true);
  });
  it('a component made from two copies', async () => {
    await start(project());
    await through(async () => { expect(await createLocalComponent({ keys: [roots()[0].key, roots()[1].key], scannedByKey: byKey(), pushUndo, deselect: vi.fn() })).toBe(true); }, true);
  });
  it('a container around the first and the last copy, which leaves the middle one behind them', async () => {
    await start({ [B]: card(), [PAGE]: page(COPIES.join('\n')) });
    await through(async () => { expect(await wrapLocalElements({ keys: [roots()[0].key, roots()[2].key], scannedByKey: byKey(), pushUndo, deselect: vi.fn() })).toBe(true); });
  });
  it('a component inside another one, taken out of the file that places it', async () => {
    const outer = 'src/components/Outer.astro';
    await start({ [B]: card(), [outer]: `---\n${importOf('B').replace('../components', '.')}---\n<div class="outer">\n  <B h2Text={Astro.props.bH2Text} />\n  <B h2Text={Astro.props.bH2Text2} />\n</div>\n`,
      [PAGE]: page('<Outer bH2Text="One" bH2Text2="Two" />\n<Outer bH2Text2="Four" />', ['Outer']) });
    expect(Object.values(stored()).sort()).toEqual(['Four', 'One', 'Two']);
    await through(async () => {
      await structural({ kind: 'remove', loc: { file: outer, line: 5, column: 3 } }, outer);
    });
  });
});

describe('other pages', () => {
  const ABOUT = 'src/pages/about.astro';
  it('keep their changes on their layers and copies', async () => {
    await start({ [B]: card(), [PAGE]: page(COPIES.join('\n')), [ABOUT]: page(`${tag(EVERY)}\n${tag({ h2Text: 'Other' })}`) });
    openPage(ABOUT);
    await look(render(ABOUT));
    openPage(PAGE);
    await look();
    const both = () => ({ ...wanted(render(PAGE)), ...wanted(render(ABOUT)) });
    expect(stored()).toEqual(both());
    for (const step of [detach(0), remove, () => undoApi.current.undo(), () => undoApi.current.undo()]) {
      await act(async () => { await step(); });
      await flushAccepted(projectId);
      expect(both()).toMatchObject(stored());
      await look();
      openPage(ABOUT); await look(render(ABOUT)); openPage(PAGE); await look();
      expect(stored()).toEqual(both());
    }
  });
});

describe('a session that has written nothing yet', () => {
  it('writes nothing for a canvas that shows the page before the step', async () => {
    await start({ [B]: card(), [PAGE]: page(tag({ h2Text: 'Own', pText: 'Mine' })) });
    const old = canvas;
    await act(async () => { await remove(); });
    await flushAccepted(projectId);
    const bytes = disk();
    _forgetWrittenOverridesForTests(); localStorage.clear();
    await look(old);
    expect(disk()).toEqual(bytes);
  });
  it('writes nothing for a change an earlier version left on the wrong line', async () => {
    await start({ [B]: card(), [PAGE]: page(tag(PARAGRAPH)) });
    _forgetWrittenOverridesForTests(); localStorage.clear();
    h.doc.getMap('sourceText').set(keyOf('h2'), new Y.Map(Object.entries({ textContent: 'Mine', baseText: 'A note' })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await look(); await look();
    expect(disk()).toEqual(files);
    expect(warn.mock.calls.filter(([text]) => String(text).includes('not written')), 'said once').toHaveLength(1);
  });
  it('writes a change whose component said more than a scan reports', async () => {
    const long = 'A long note. '.repeat(20).trim();
    await start({ [B]: card().replace('"A note"', JSON.stringify(long)), [PAGE]: page(tag()) });
    h.doc.getMap('sourceText').set(keyOf('p'), new Y.Map(Object.entries({ textContent: 'Mine', baseText: long })));
    await look();
    expect(runtime.read(PAGE)).toContain('pText="Mine"');
  });
});

const entries = (sourceLocation: object): Array<[string, unknown]> => [['sourceLocation', new Y.Map(Object.entries(sourceLocation))]];
/** The layer of the `nth` copy as the canvas shows it. */
const keyOf = (tagName: string, nth = 0) => canvas.filter(el => el.tagName === tagName && el.sourceLocation?.file === B)[nth].key;

describe('a change on the tag that a scan does not store again', () => {
  const LONG = 'A long text. '.repeat(20).trim(); // 259 characters
  const listed = `---
// a card
---
<div class="card">
  <h2 class:list={Astro.props.h2Class ?? ["text-xl", "mt-2"]}>{Astro.props.h2Text ?? "Title"}</h2>
  <p>{Astro.props.pHtml ? <Fragment set:html={Astro.props.pHtml} /> : <>A <b>note</b></>}</p>
  <img src={Astro.props.imgSrc ?? "/a.png"} alt={Astro.props.imgAlt ?? "A"} />
</div>
`;
  type Change = [map: string, layer: string, entry: Record<string, unknown>, value: string];
  const shapes: Array<[string, string, string, Change[]]> = [
    ['a class list, text with bold and a description', listed, `<B h2Class="text-red" pHtml="Hi you" imgAlt="My cat" />`, [
      ['sourceClasses', 'h2', { classes: 'text-red', baseClasses: 'text-xl mt-2', fileClasses: 'text-xl mt-2', edited: true }, 'class'],
      ['sourceText', 'p', { textContent: 'Hi you', baseText: 'A note' }, 'text'],
      ['sourceImageAttributes', 'img', { alt: 'My cat' }, 'alt']]],
    ['a picture and its description', listed, `<B imgSrc="/mine.png" imgAlt="My cat" />`, [
      ['sourceImageAttributes', 'img', { src: '/mine.png', alt: 'My cat' }, 'alt']]],
    ['a text of more than 200 characters', card(), tag({ pText: LONG }), [['sourceText', 'p', { textContent: LONG, baseText: 'A note' }, 'text']]],
    ['a class whose default is code', card('const c = "a";').replace('?? "text-sm"', '?? c'), tag({ pClass: 'text-lg' }), [
      ['sourceClasses', 'p', { classes: 'text-lg', baseClasses: 'a', fileClasses: 'a', edited: true }, 'class']]],
  ];
  const gestures: Array<[string, () => Promise<unknown>]> = [
    ['Delete in Assets', () => remove()],
    ['Detach of an earlier copy', () => detach(0)()],
    ['Delete of an earlier copy', () => deleteLocalElement({ key: roots()[0].key, scannedByKey: byKey(), clearSelection: vi.fn(), pushUndo: undoApi.current.pushStructuralUndo })],
    ['Paste before it', async () => {
      const origin = { ...captureLocalWriteOrigin(), pageFile: PAGE };
      const [result] = await acceptStructuralOperations(async () => [{ kind: 'insert', loc: roots()[0].usageLocation!, markup: '<B />', position: 'before' }], { origin });
      undoApi.current.pushStructuralUndo({ origin, structuralOp: { forward: [], inverse: [], sourceFiles: result.sourceFiles as DurableFileChange[] } });
    }],
  ];
  describe.each(shapes)('%s', (_shape, component, own, changes) => {
    // Detach only where the component can become plain layers.
    it.each(gestures.filter(([name]) => !name.startsWith('Detach') || component === card()))('keeps its mark: %s, ⌘Z, ⇧⌘Z, and the next session', async (_name, gesture) => {
      await start({ [B]: component, [PAGE]: page(`<B />\n${own}`) });
      const keysNow = () => changes.map(([, layer, , kind]) => `${kind} ${render().filter(el => el.tagName === layer && el.sourceLocation?.file === B).at(-1)!.key}`);
      const values = Object.fromEntries(changes.map(([, layer, entry], i) => [keysNow()[i], String(Object.values(entry).at(layer === 'img' ? -1 : 0))]));
      h.doc.transact(() => { for (const [map, layer, entry] of changes) h.doc.getMap(map).set(keysNow()[changes.findIndex(c => c[1] === layer)].split(' ')[1], new Y.Map(Object.entries(entry))); }, 'hydrate');
      expect(await look()).toEqual([]);
      const bytes = disk();
      expect(bytes).toEqual(files);
      /** All of them, on the layer that shows them, now and after two looks at the new page. */
      const kept = async (step: string) => {
        const want = Object.fromEntries(keysNow().map((key, i) => [key, Object.values(values)[i]])), files = disk();
        for (let looks = 0; looks < 3; looks++) {
          expect(stored(), step).toMatchObject(want);
          for (const [map, layer, , kind] of changes) expect(Object.entries(stored()).filter(([key, value]) => key.startsWith(`${kind} `) && value === want[keysNow()[changes.findIndex(c => c[0] === map && c[1] === layer)]]), step).toHaveLength(1);
          expect(await look(), step).toEqual([]);
        }
        expect(disk()).toEqual(files);
      };
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      for (const [step, run] of [['the step', gesture], ['undo', () => undoApi.current.undo()], ['redo', () => undoApi.current.redo()]] as const) {
        const before = render();
        told.length = 0;
        await act(async () => { await run(); });
        const showed = new Map(before.map(el => [el.key, [el.classes, el.textContent, el.imageSrc]]));
        expect(told.filter(([key, value]) => showed.has(key) && !showed.get(key)!.includes(value.slice(0, 200))), step).toEqual([]);
        await flushAccepted(projectId);
        await kept(step);
      }
      expect(warn.mock.calls.flat().filter(text => String(text).includes('no place'))).toEqual([]);
      await reopen(() => kept('a new session'));
    });
  });
  describe.each(shapes)('%s, on the copy itself', (_shape, component, own, changes) => {
    const put = () => h.doc.transact(() => { for (const [map, layer, entry] of changes) h.doc.getMap(map).set(keyOf(layer), new Y.Map(Object.entries(entry))); }, 'hydrate');
    const silent = () => { const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); return () => expect(warn.mock.calls.flat().filter(text => String(text).includes('no place'))).toEqual([]); };

    it('goes with the copy that is deleted, without a word in the log', async () => {
      const check = silent();
      await start({ [B]: component, [PAGE]: page(own) });
      put();
      await act(async () => { await deleteLocalElement({ key: roots()[0].key, scannedByKey: byKey(), clearSelection: vi.fn(), pushUndo: vi.fn() }); });
      expect(stored()).toEqual({});
      check();
    });
  });
});

describe('the rule of what a scan stores again', () => {
  it.each<[string, 'class' | 'text' | 'src']>([
    ['<p class={Astro.props.a ?? "x"}>t</p>', 'class'], ['<p class={Astro.props.a ?? ""}>t</p>', 'class'], ['<p class={Astro.props.a ?? c}>t</p>', 'class'],
    ['<p class={Astro.props.a}>t</p>', 'class'], ['<p class:list={Astro.props.a ?? ["x"]}>t</p>', 'class'], ['<p class="x">t</p>', 'class'],
    ['<p>{Astro.props.a ?? "x"}</p>', 'text'], ['<p>\n  {Astro.props.a ?? `x`}\n</p>', 'text'], ['<p>{Astro.props.a ?? `x${c}`}</p>', 'text'], ['<p>x {Astro.props.a ?? "x"}</p>', 'text'],
    ['<p>{Astro.props.a ? <Fragment set:html={Astro.props.a} /> : <>A <b>b</b></>}</p>', 'text'],
    ['<img src={Astro.props.a ?? "/a.png"} />', 'src'], ['<img src={Astro.props.a ?? c.src} />', 'src'],
  ])('is the tagger\'s: %s (%s)', async (source, kind) => {
    const { ast } = await parse(source, { position: true });
    const told = elementFallbacks(ast.children[0] as never)?.[({ class: 'cf', text: 'tf', src: 'sf' } as const)[kind]] ?? null;
    expect(tellsMaster(source, { file: B, line: 1, column: 1 }, kind)).toBe(told !== null);
  });
});

describe('a change that no file carries', () => {
  /** A picture whose upload has not ended, on the `nth` copy; `where` it is now. */
  const upload = (nth = 0) => h.doc.transact(() => h.doc.getMap('sourceImageAttributes').set(keyOf('img', nth), new Y.Map([['src', '/uploading.png']])), 'hydrate');
  const where = () => Object.entries(stored()).filter(([, value]) => value === '/uploading.png').map(([key]) => key.slice(4));
  /** Look at the page as it is now: only that picture is painted, on its own copy. */
  const lookFor = async (nth: number) => {
    const now = render(), key = now.filter(el => el.tagName === 'img')[nth].key;
    expect(where()).toEqual([key]);
    expect(await look(now)).toEqual([`${key} was told /uploading.png, shows ${now.find(el => el.key === key)!.imageSrc}`]);
    expect(where()).toEqual([key]);
  };

  it('goes to its new line, and back with ⌘Z', async () => {
    await start({ [B]: card(), [PAGE]: page(tag()) });
    upload();
    const [old, bytes] = [render(), disk()];
    told.length = 0;
    await act(async () => { await remove(); });
    expect(told).toEqual([]);
    expect(await look(old), 'the old canvas').toEqual([]);
    await flushAccepted(projectId);
    const marked = disk();
    await lookFor(0);
    const after = render();
    told.length = 0;
    await act(async () => { await undoApi.current.undo(); });
    expect(told).toEqual([]);
    expect(await look(after), 'the old canvas').toEqual([]);
    await flushAccepted(projectId);
    await lookFor(0);
    expect(disk()).toEqual(bytes);
    await act(async () => { await undoApi.current.redo(); });
    await flushAccepted(projectId);
    await lookFor(0);
    expect(disk()).toEqual(marked);
  });
  it.each<[string, () => Promise<unknown>]>([
    ['Detach', () => detach(0)()],
    ['Delete', () => deleteLocalElement({ key: roots()[0].key, scannedByKey: byKey(), clearSelection: vi.fn(), pushUndo: undoApi.current.pushStructuralUndo })],
  ])('goes to the new number of its copy, and back with ⌘Z: %s', async (_name, gesture) => {
    await start({ [B]: card(), [PAGE]: page([tag(), tag(), tag()].join('\n')) });
    upload(2);
    const old = render();
    told.length = 0;
    await act(async () => { await gesture(); });
    expect(told).toEqual([]);
    expect(await look(old), 'the old canvas').toEqual([]);
    await flushAccepted(projectId);
    const images = () => render().filter(el => el.tagName === 'img').length;
    await lookFor(images() - 1);
    for (const press of ['undo', 'redo'] as const) {
      told.length = 0;
      await act(async () => { await undoApi.current[press](); });
      expect(told).toEqual([]);
      await flushAccepted(projectId);
      await lookFor(images() - 1);
    }
  });
  it('on one copy of a list keeps its place in the list', async () => {
    await start({ [B]: card(), [PAGE]: page('{[1, 2, 3].map(() => <B />)}') });
    upload(1);
    await act(async () => { await remove(); });
    await flushAccepted(projectId);
    await lookFor(1);
    expect(where()[0]).toMatch(/:8:3~\w+#1$/);
  });
  it('a style: under its new key it is a change of the layer on that line, and a new document does not get it too early', async () => {
    await start({ [B]: card(), [PAGE]: page('{[1, 2, 3].map(() => <B />)}') });
    const p = canvas.find(el => el.tagName === 'p')!, entry = Object.entries({ classes: 'text-new', baseClasses: 'text-sm', edited: true });
    h.doc.getMap('sourceClasses').set(p.key, new Y.Map([...entries(p.sourceLocation!), ...entry]));
    await act(async () => { await remove(); });
    expect(localOverridesFragment(h.doc)).toBe('');
    await flushAccepted(projectId);
    const [change, ...others] = localOverridesForPlacement(h.doc, B, p.key.split('~')[1]);
    expect(others).toEqual([]);
    expect(change).toMatchObject({ value: 'text-new', sourceLocation: { file: B, line: 7, column: 3 } });
    await look();
    expect(localOverridesFragment(h.doc)).toContain(encodeURIComponent(change.key));
  });
  it('of a copy that is gone is left out, and the log says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await start({ [B]: card(), [PAGE]: page([tag(), tag()].join('\n')) });
    upload(0);
    await act(async () => { expect(await deleteLocalElement({ key: roots()[0].key, scannedByKey: byKey(), clearSelection: vi.fn(), pushUndo: undoApi.current.pushStructuralUndo })).toBe(true); });
    await flushAccepted(projectId);
    expect(where()).toEqual([]);
    expect(warn.mock.calls.flat().join(' ')).toContain('no place');
    expect(await look()).toEqual([]);
    await act(async () => { await undoApi.current.undo(); });
    await flushAccepted(projectId);
    await lookFor(0);
  });
  it('and that was given up once is not written after its layer moved', async () => {
    await start({ [B]: card(), [PAGE]: page(tag()) });
    const key = keyOf('p');
    h.doc.getMap('sourceText').set(key, new Y.Map(Object.entries({ textContent: 'Mine', baseText: 'A note' })));
    localStorage.setItem(`sq:override-migrated:${projectId}`, JSON.stringify({ [`text|${key}`]: 'Mine' }));
    await act(async () => { await remove(); });
    await flushAccepted(projectId);
    await look();
    expect(Object.keys(stored())).toEqual([`text ${key.replace(':6:3', ':7:3')}`]);
    expect(runtime.read(PAGE)).toBe(files[PAGE]);
  });
});

describe('a refresh, which keeps the <body> it was loaded with', () => {
  it.each<[string, () => Promise<unknown>]>([['Delete', () => remove()], ['Detach', () => detach(0)()]])('is still the page after the step: %s', async (_name, gesture) => {
    const own = page(COPIES.join('\n')).replace('<main>', '<body>').replace('</main>', '</body>');
    await start({ [B]: card(), [PAGE]: own });
    const body = { ...render()[0], sourceLocation: { ...render()[0].sourceLocation!, sourceVersion: 's1:1' } };
    /** The page's body names bytes from two edits ago. */
    const refreshed = () => [body, ...render().slice(1)];
    for (const text of ['<!-- a -->\n', '<!-- b -->\n']) {
      const [change] = [{ file: PAGE, beforeSource: runtime.read(PAGE), afterSource: runtime.read(PAGE).replace('</body>', `${text}</body>`) }];
      await acceptFileChanges(`wc://${projectId}`, [change]);
      await flushAccepted(projectId);
      if (text.includes('a')) body.sourceLocation!.sourceVersion = sourceVersion(runtime.read(PAGE));
    }
    await look(refreshed());
    await act(async () => { await gesture(); });
    await flushAccepted(projectId);
    expect(await look(refreshed())).toEqual([]);
    expect(stored()).toEqual(wanted(render()));
  });
});

describe('what stays as it is', () => {
  it('the copies before the one that goes keep their entries, untouched', async () => {
    await start({ [B]: card(), [PAGE]: page(COPIES.join('\n')) });
    const first = roots()[0].key.split('~')[1], own = () => Object.fromEntries(Object.entries(stored()).filter(([key]) => key.includes(first)));
    const held = own();
    expect(Object.keys(held)).toHaveLength(3);
    await act(detach(1));
    expect(own()).toEqual(held);
    expect(stored()).toEqual(held);
  });
  it('the page\'s own layers, also below the copy that goes', async () => {
    await start({ [B]: card(), [PAGE]: page(`${COPIES[0]}\n<p class="x">Text</p>`) });
    const key = canvas.find(el => el.classes === 'x')!.key, entry = () => (h.doc.getMap('sourceClasses').get(key) as Y.Map<unknown>)?.toJSON();
    h.doc.getMap('sourceClasses').set(key, new Y.Map(Object.entries({ classes: 'y', baseClasses: 'x', edited: true })));
    await act(detach(0));
    expect(entry()).toEqual({ classes: 'y', baseClasses: 'x', edited: true });
  });
});

describe('Add variant', () => {
  const board = (body: string) => page(body).replace('---\n<main>', '// @sq-main B\n---\n<main>');
  it('the first and one more: the copies on pages and on the board keep their changes', async () => {
    const component = card('const { class: className } = Astro.props;').replace('class="card"', 'class:list={["card", className]}');
    await start({ [B]: component, [PAGE]: page(COPIES.join('\n')), [LAB]: board([MAIN, COPIES[0], COPIES[1]].join('\n')) });
    const add = (tag: string) => withSnapshot(async snapshot => {
      const lines = runtime.read(LAB).split('\n'), line = lines.findIndex(text => text.includes(tag));
      return addVariantOnComponentPage({ projectId, pageFile: LAB, componentName: 'B', componentPath: B, usage: { file: LAB, line: line + 1, column: lines[line].indexOf('<B') + 1 },
        rendered: { x: 0, y: 0, width: 100, height: 40 }, snapshot });
    });
    openPage(LAB); await look(render(LAB));
    /** What the document holds for a layer of either page is what that layer shows. */
    const isRight = () => expect({ ...wanted(render(LAB)), ...wanted(render(PAGE)) }).toMatchObject(stored());
    const steps: Array<() => unknown> = [() => add('<B class'), () => add('variant="Version2"'), ...(['undo', 'undo', 'redo', 'redo'] as const).map(press => () => undoApi.current[press]())];
    for (const step of steps) {
      const before = render(LAB);
      await act(async () => { await step(); });
      await flushAccepted(projectId);
      isRight();
      expect(await look(before), 'the old canvas').toEqual([]);
      isRight();
      expect(await look(render(LAB))).toEqual([]);
      isRight();
      expect(stored()).toMatchObject(wanted(render(LAB)));
    }
    openPage(PAGE); await look();
    expect(stored()).toMatchObject(wanted(render()));
    expect(runtime.read(PAGE)).toBe(files[PAGE]);
  });
});

describe('a property of the component, which moves its layers', () => {
  const typed = (props: string, read: string) => card(`interface Props {\n${props}}\nconst { ${read} } = Astro.props;`);
  const labelled = typed("  open?: boolean;\n  label?: string;\n", "open = true, label = 'Go'").replace('  <h2', '  {open && <h2').replace('</h2>', '</h2>}');
  const layers = card().split('---\n')[2].trim();
  const set = `---
interface Props {
  size?: 'S' | 'L';
  tone?: 'Dark' | 'Light';
}
const { size = 'S', tone = 'Dark' } = Astro.props;
---
{size === 'S' && tone === 'Dark' && ${layers}}
{size === 'L' && tone === 'Light' && ${layers}}
`;
  const own = (more: Props = {}) => page(`${tag({ ...more, ...EVERY })}${tag({ h2Text: 'Other' })}`);
  it.each<[string, string, string, (args: SetGestureArgs) => Promise<{ ok: boolean }>]>([
    ['add an on/off property', card(), own(), args => addBooleanPropertyOnComponent(args, 'open', true)],
    ['add a text property', card(), own(), args => addTextPropertyOnComponent(args, 'label', 'Go')],
    ['remove an on/off property', labelled, own({ label: 'x' }), args => removeBooleanPropertyOnComponent(args, 'open')],
    ['remove a text property', labelled, own({ label: 'x' }), args => removeTextPropertyOnComponent(args, 'label')],
    ['rename a property', labelled, own({ label: 'x' }), args => renameComponentProperty(args, 'open', 'isOpen')],
    ['add a property to a set', set, own({ size: 'L' }), args => addPropertyOnSet(args, 'state', 'Rest')],
    ['remove a property of a set', set, own({ tone: 'Light' }), args => removePropertyOnSet(args, 'tone')],
    ['rename a property of a set', set, own({ tone: 'Light' }), args => renamePropertyOnSet(args, 'tone', 'surface')],
  ])('%s', async (_name, component, body, gesture) => {
    await start({ [B]: component, [PAGE]: body });
    await through(() => withSnapshot(snapshot => gesture({ projectId, projectPath: `wc://${projectId}`, componentPath: B, snapshot })));
    expect(runtime.read(B)).not.toBe(component);
  });
});

describe('one ⌘Z for several gestures', () => {
  it('two copies deleted one after the other', async () => {
    await start({ [B]: card(), [PAGE]: page(COPIES.join('\n')) });
    await through(async () => {
      const records: StructuralUndoRecord[] = [], shown = byKey(), [first, second] = roots().map(el => el.key);
      for (const key of [first, second]) expect(await deleteLocalElement({ key, scannedByKey: shown, clearSelection: vi.fn(), pushUndo: record => { records.push(record); } })).toBe(true);
      undoApi.current.pushStructuralUndo(mergeStructuralRecords(records));
    });
  });
});

describe('on a component page', () => {
  it('detaching a copy and ⌘Z write nothing into the component', async () => {
    const board = page([MAIN, ...COPIES].join('\n')).replace('---\n<main>', '// @sq-main B\n---\n<main>');
    const component = card('const { class: className } = Astro.props;').replace('class="card"', 'class:list={["card", className]}');
    await start({ [B]: component, [PAGE]: page('<p>Text</p>', []), [LAB]: board });
    openPage(LAB); await look(render(LAB));
    for (const step of [detach(1), () => undoApi.current.undo(), () => undoApi.current.redo(), () => undoApi.current.undo()]) {
      await act(async () => { await step(); });
      await flushAccepted(projectId);
      expect(runtime.read(B)).toBe(component);
      expect(await look(render(LAB))).toEqual([]);
      expect(stored()).toEqual(wanted(render(LAB)));
    }
    expect(disk()).toEqual(files);
  });
});

// ── An edit before the canvas shows the step ────────────────────────────────

describe('an edit of a copy that another one has just moved', () => {
  const three = (component = card(), body = COPIES.join('\n')) => ({ [B]: component, [PAGE]: page(body) });
  const NEW = { text: 'Edited', class: 'text-new', src: '/new.png' };
  const LAYER = { text: 'h2', class: 'p', src: 'img' } as const;
  type Kind = keyof typeof NEW;
  const KINDS = Object.keys(NEW) as Kind[];
  /** What the canvas shows of this kind, copy by copy. */
  const shows = (kind: Kind, elements = render()) => elements.filter(el => el.tagName === LAYER[kind] && el.sourceLocation?.file !== PAGE)
    .map(el => kind === 'text' ? el.textContent : kind === 'class' ? el.classes : el.imageSrc);
  const byHand = async (command: Parameters<typeof dispatchDurableAction>[1], accept: (snapshot: MutationSnapshot | undefined) => Promise<unknown>) => {
    undoApi.current.takeSnapshot(undefined, command.type);
    await accept(undoApi.current.claimSnapshot());
  };
  /** As the panel and the canvas write it, for the layer of the `nth` copy they still show. */
  const edit = async (kind: Kind, nth: number, value: string = NEW[kind]) => {
    const key = keyOf(LAYER[kind], nth);
    if (kind === 'class') return classApi.setClasses(key, value);
    if (kind === 'text') { const c = { type: 'UPDATE_SOURCE_TEXT', sourceKey: key, textContent: value } as const; await byHand(c, snapshot => acceptEditorCommands(h.doc, [c], snapshot)); }
    if (kind === 'src') { const c = { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: key, attribute: 'src', value } as const; await byHand(c, snapshot => dispatchDurableAction(h.doc, c, [], undefined, snapshot)); }
    return true;
  };
  const deleteFirst = () => deleteLocalElement({ key: roots()[0].key, scannedByKey: byKey(), clearSelection: vi.fn(), pushUndo: undoApi.current.pushStructuralUndo });
  const paste = async () => {
    const origin = { ...captureLocalWriteOrigin(), pageFile: PAGE };
    const [result] = await acceptStructuralOperations(async () => [{ kind: 'insert', loc: roots()[0].usageLocation!, markup: '<B />', position: 'before' }], { origin });
    undoApi.current.pushStructuralUndo({ origin, structuralOp: { forward: [], inverse: [], sourceFiles: result.sourceFiles as DurableFileChange[] } });
  };
  const gestures: Array<[string, string, () => Promise<unknown>]> = [
    ['Delete of the first copy', card(), deleteFirst],
    ['Detach of the first copy to plain layers', card(), () => detach(0)()],
    ['Paste before it', card(), paste],
    ['Delete in Assets', card(), () => remove()],
    ['the first copy moved past it', card(), () => moveLocalElement({ key: roots()[0].key, targetKey: roots()[2].key, position: 'after', scannedByKey: byKey(), pushUndo: undoApi.current.pushStructuralUndo })],
  ];

  describe.each(gestures)('%s', (_gesture, component, gesture) => {
    it.each(KINDS)('%s: lands on its own copy, in the files and in the document, with ⌘Z and ⇧⌘Z', async kind => {
      await start(three(component));
      const [old, bytes, held] = [render(), disk(), stored()];
      await act(async () => { await gesture(); });
      await flushAccepted(projectId);
      const [between, mine] = [disk(), shows(kind, old)[1]!];
      const want = shows(kind).map(value => value === mine ? NEW[kind] : value);
      told.length = 0;
      await act(async () => { await edit(kind, 1); });
      expect(toast.error).not.toHaveBeenCalled();
      await flushAccepted(projectId);
      expect(shows(kind)).toEqual(want);
      const after = disk();
      expect(want.length).toBeGreaterThan(1);
      // The document: only what the new page shows, the edit among it, under the key its copy has now.
      expect(wanted(render())).toMatchObject(stored());
      expect(Object.values(stored())).toContain(NEW[kind]);
      // The old canvas is told of it on the edited layer only.
      expect(told.filter(([key]) => key !== keyOf(LAYER[kind], 1))).toEqual([]);
      // It holds nothing under that key, which another copy may have on the next page.
      if (keyOf(LAYER[kind], 1) !== render().find(el => el.tagName === LAYER[kind] && [el.textContent, el.classes, el.imageSrc].includes(NEW[kind]))!.key)
        expect(unlandedIntents(projectId, 0)).toEqual([]);
      expect(await look(old), 'the old canvas').toEqual([]);
      expect(disk()).toEqual(after);
      expect(await look(), 'the new canvas').toEqual([]);
      expect(stored()).toEqual(wanted(render()));
      expect(disk()).toEqual(after);

      await act(async () => { await undoApi.current.undo(); }); await flushAccepted(projectId);
      expect(disk()).toEqual(between);
      expect(await look()).toEqual([]);
      await act(async () => { await undoApi.current.undo(); }); await flushAccepted(projectId);
      expect(disk()).toEqual(bytes);
      expect(stored()).toEqual(held);
      expect(await look()).toEqual([]);
      await act(async () => { await undoApi.current.redo(); }); await flushAccepted(projectId);
      expect(await look()).toEqual([]);
      await act(async () => { await undoApi.current.redo(); }); await flushAccepted(projectId);
      expect(disk()).toEqual(after);
      expect(await look()).toEqual([]);
      expect(stored()).toEqual(wanted(render()));
      expect(toast.error).not.toHaveBeenCalled();
      await reopen();
    });
  });

  it.each(KINDS)('copies on one line (%s)', async kind => {
    await start(three(card(), COPIES.join('')));
    const want = shows(kind).slice(1); want[0] = NEW[kind];
    await act(async () => { await deleteFirst(); await edit(kind, 1); });
    await flushAccepted(projectId);
    expect(shows(kind)).toEqual(want);
    expect(await look()).toEqual([]);
    expect(stored()).toEqual(wanted(render()));
  });
  it.each(KINDS)('in the same breath, before the step is accepted (%s)', async kind => {
    await start(three());
    const want = shows(kind).slice(1); want[0] = NEW[kind];
    await act(async () => { const step = deleteFirst(); const edited = edit(kind, 1); await Promise.all([step, edited]); });
    await flushAccepted(projectId);
    expect(shows(kind).sort()).toEqual([...want].sort());
    expect(await look()).toEqual([]);
    expect(stored()).toEqual(wanted(render()));
  });
  it.each(KINDS)('after ⌘Z of the step, on a canvas that shows the page after it (%s)', async kind => {
    await start(three());
    const want = shows(kind); want[1] = NEW[kind];
    await act(async () => { await deleteFirst(); });
    await flushAccepted(projectId); await look();
    await act(async () => { await undoApi.current.undo(); });
    await act(async () => { await edit(kind, 0); }); // the second copy is the first one there
    await flushAccepted(projectId);
    expect(shows(kind)).toEqual(want);
    expect(wanted(render())).toMatchObject(stored());
    expect(await look()).toEqual([]);
    expect(stored()).toEqual(wanted(render()));
  });
  it.each(KINDS)('after the step and its ⌘Z, both unseen (%s)', async kind => {
    await start(three());
    const want = shows(kind); want[1] = NEW[kind];
    await act(async () => { await deleteFirst(); await undoApi.current.undo(); });
    await act(async () => { await edit(kind, 1); });
    await flushAccepted(projectId);
    expect(shows(kind)).toEqual(want);
    expect(await look()).toEqual([]);
    expect(stored()).toEqual(wanted(render()));
  });
  it('two layers of two copies in one edit', async () => {
    await start(three());
    await act(async () => { await deleteFirst(); await classApi.setClassesMany([1, 2].map(n => ({ key: keyOf('p', n), classes: `text-${n}` }))); });
    await flushAccepted(projectId);
    expect(shows('class')).toEqual(['text-1', 'text-2']);
    expect(wanted(render())).toMatchObject(stored());
    expect(await look()).toEqual([]);
    expect(stored()).toEqual(wanted(render()));
  });

  it('three copies on one line in one edit, where each value moves the tags after it', async () => {
    await start(three(card(), COPIES.join('')));
    const values = [0, 1, 2].map(n => `${'flex '.repeat(30)}text-${n}`);
    await act(async () => { await classApi.setClassesMany(values.map((classes, n) => ({ key: keyOf('p', n), classes }))); });
    await flushAccepted(projectId);
    expect(shows('class')).toEqual(values);
  });

  describe('the component is imported through an alias of the project', () => {
    const aliased = (component = card()) => ({ [B]: component, [PAGE]: page(COPIES.join('\n')).replace('../components/', '@components/') });
    it.each(KINDS)('%s: an edit, a reset, and an edit after Delete of the first copy', async kind => {
      await start(aliased());
      const want = shows(kind); want[1] = NEW[kind];
      await act(async () => { await edit(kind, 1); });
      await flushAccepted(projectId);
      expect(shows(kind)).toEqual(want);
      expect(await look()).toEqual([]);
      const entries = localOverridesForPlacement(h.doc, B, roots()[1].key.split('~')[1]).filter(e => e.key === keyOf(LAYER[kind], 1) && e.kind === ({ text: 'text', class: 'classes', src: 'image' } as const)[kind]);
      await act(async () => { await resetLocalOverrides(h.doc, entries); });
      await flushAccepted(projectId);
      want[1] = { text: 'Title', class: 'text-sm', src: '/a.png' }[kind];
      expect(shows(kind)).toEqual(want);
      expect(await look()).toEqual([]);
      await act(async () => { await deleteFirst(); await edit(kind, 1); });
      await flushAccepted(projectId);
      expect(shows(kind)).toEqual([NEW[kind], want[2]]);
      expect(await look()).toEqual([]);
      expect(stored()).toEqual(wanted(render()));
    });
    it('a component inside it, when the first copy goes: the changes stay on their copies', async () => {
      const outer = 'src/components/Outer.astro';
      await start({ [B]: card(), [outer]: `---\n${importOf('B').replace('../components', '.')}---\n<div class="outer">\n  <B h2Text={Astro.props.bH2Text} />\n</div>\n`,
        [PAGE]: page(['One', 'Two', 'Three'].map(text => `<Outer bH2Text="${text}" />`).join('\n'), ['Outer']).replace('../components/', '@components/') });
      await through(() => deleteLocalElement({ key: canvas.find(el => el.classes === 'outer')!.key, scannedByKey: byKey(), clearSelection: vi.fn(), pushUndo: undoApi.current.pushStructuralUndo }));
    });
  });

  describe('the canvas shows the step, but not a newer edit of the same page', () => {
    const own = () => ({ [B]: card(), [PAGE]: page(`<h1 class="text-xl">Head</h1>\n${[...COPIES, tag({ h2Text: 'Four', pClass: 'text-[13px]', imgSrc: '/3.png' })].join('\n')}`) });
    const between: Array<[string, () => Promise<unknown>]> = [
      ['a layer of the page', () => classApi.setClasses(canvas.find(el => el.tagName === 'h1')!.key, 'text-red')],
      ['another copy', () => edit('text', 1, 'Between')],
    ];
    describe.each(between)('%s', (_what, newer) => {
      it.each(KINDS)('%s: an edit of a later copy stays with it, also in a new session', async kind => {
        await start(own());
        await act(async () => { await deleteFirst(); }); await flushAccepted(projectId);
        const afterStep = render();
        await act(async () => { await newer(); });
        await flushAccepted(projectId);
        // It is told of the newer edit only.
        expect((await look(afterStep)).filter(told => !told.includes('was told Between')), 'the canvas of the step').toEqual([]);
        const mine = shows(kind, afterStep)[1]!, want = shows(kind).map(value => value === mine ? NEW[kind] : value);
        await act(async () => { await edit(kind, 1); });
        await flushAccepted(projectId);
        expect(shows(kind)).toEqual(want);
        expect(wanted(render())).toMatchObject(stored());
        expect(await look()).toEqual([]);
        expect(stored()).toEqual(wanted(render()));
        expect(shows(kind)).toEqual(want);
        await reopen();
        expect(shows(kind)).toEqual(want);
      });
    });
    it.each(KINDS)('two quick deletes, the canvas of the first one arrives after both (%s)', async kind => {
      await start(own());
      let afterFirst!: ScannedElement[];
      const [first, second] = roots().map(el => el.key), shown = byKey();
      const drop = (key: string) => deleteLocalElement({ key, scannedByKey: shown, clearSelection: vi.fn(), pushUndo: vi.fn() });
      await act(async () => { await drop(first); await flushAccepted(projectId); afterFirst = render(); await drop(second); await flushAccepted(projectId); });
      expect(await look(afterFirst)).toEqual([]);
      const want = [NEW[kind], shows(kind)[1]]; // copies three and four are left; three is the second one on that canvas
      await act(async () => { await edit(kind, 1); });
      await flushAccepted(projectId);
      expect(shows(kind)).toEqual(want);
      expect(wanted(render())).toMatchObject(stored());
      expect(Object.values(stored())).toContain(NEW[kind]);
      expect(await look()).toEqual([]);
      await reopen();
      expect(shows(kind)).toEqual(want);
    });
    it('Reset all changes takes the copy that is selected there', async () => {
      await start(own());
      await act(async () => { await deleteFirst(); }); await flushAccepted(projectId);
      const afterStep = render();
      await act(async () => { await edit('text', 1, 'Between'); }); await flushAccepted(projectId);
      await look(afterStep);
      const root = roots()[1];
      await act(async () => { await resetAllChanges({ doc: h.doc, componentPath: B, placement: root.key.split('~')[1], usage: root.usageLocation! }); });
      await flushAccepted(projectId);
      expect(shows('text')).toEqual(['Between', 'Title', 'Four']);
      expect(shows('class')).toEqual(['text-[11px]', 'text-sm', 'text-[13px]']);
      expect(await look()).toEqual([]);
      expect(stored()).toEqual(wanted(render()));
    });
    it('a late scan of the page before the step is that page again', async () => {
      await start(own());
      const old = render();
      await act(async () => { await deleteFirst(); }); await flushAccepted(projectId);
      await look(); expect(await look(old)).toEqual([]);
      const want = shows('text'); want[0] = 'Edited';
      await act(async () => { await edit('text', 1); }); await flushAccepted(projectId);
      expect(shows('text')).toEqual(want);
      expect(wanted(render())).toMatchObject(stored());
      expect(await look()).toEqual([]);
    });
  });

  describe.each<[string, string, () => Promise<unknown>]>([['deleted', card(), deleteFirst], ['detached to plain layers', card(), () => detach(0)()]])('the copy itself was %s', (_what, component, gesture) => {
    it.each(KINDS)('%s: the edit is refused and the canvas shown anew', async kind => {
      await start(three(component));
      await act(async () => { await gesture(); });
      await flushAccepted(projectId);
      const [bytes, held] = [disk(), stored()], reload = vi.fn();
      window.addEventListener('sq:reload-preview', reload);
      await act(async () => {
        const failed = await Promise.resolve(edit(kind, 0)).then(ok => ok ? null : 'said by itself', (error: Error) => error);
        expect(failed).not.toBeNull();
        if (kind === 'text') expect(recoverStaleCanvas(failed)).toBe(true); // textEditing.ts does it, see textEditing.refusal.test.ts
      });
      window.removeEventListener('sq:reload-preview', reload);
      expect(reload).toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
      await flushAccepted(projectId);
      expect(disk()).toEqual(bytes);
      expect(stored()).toEqual(held);
    });
  });

  /** The changes of the `nth` copy as a menu read them from the old canvas. */
  const changesOf = (nth: number, kinds: LocalMasterOverride['kind'][]) => localOverridesForPlacement(h.doc, B, roots()[nth].key.split('~')[1]).filter(e => kinds.includes(e.kind));
  it.each<[Kind, LocalMasterOverride['kind'], string]>([['text', 'text', 'Title'], ['class', 'classes', 'text-sm'], ['src', 'image', '/a.png']])('a reset of its %s', async (kind, stores, master) => {
    await start(three());
    const want = shows(kind).slice(1); want[0] = master;
    const entries = changesOf(1, [stores]);
    await act(async () => { await deleteFirst(); await resetLocalOverrides(h.doc, entries); });
    await flushAccepted(projectId);
    expect(shows(kind)).toEqual(want);
    expect(wanted(render())).toMatchObject(stored());
    expect(await look()).toEqual([]);
    expect(stored()).toEqual(wanted(render()));
    await reopen();
  });
  it('Reset all changes, and other layers that show the same value', async () => {
    const twice = card().replace('</div>', '  <h3>{Astro.props.h2Text ?? "Title"}</h3>\n</div>');
    await start(three(twice));
    const usage = roots()[1].usageLocation!, placement = roots()[1].key.split('~')[1];
    await act(async () => { await deleteFirst(); await resetAllChanges({ doc: h.doc, componentPath: B, placement, usage }); });
    await flushAccepted(projectId);
    expect(KINDS.map(kind => shows(kind))).toEqual([['Title', 'Three'], ['text-sm', 'text-[12px]'], ['/a.png', '/2.png']]);
    expect(wanted(render())).toMatchObject(stored());
    expect(await look()).toEqual([]);
    expect(stored()).toEqual(wanted(render()));
  });
  it('a reset takes the stored change off under the key it has now', async () => {
    const long = 'A long text. '.repeat(20).trim();
    await start(three(card(), [tag({ h2Text: 'One' }), tag({ pText: long }), tag({ pText: `${long}!` })].join('\n')));
    h.doc.transact(() => { for (const nth of [1, 2]) h.doc.getMap('sourceText').set(keyOf('p', nth), new Y.Map(Object.entries({ textContent: nth === 1 ? long : `${long}!`, baseText: 'A note' }))); }, 'hydrate');
    const entries = changesOf(1, ['text']);
    expect(entries).toHaveLength(1);
    await act(async () => { await deleteFirst(); await resetLocalOverrides(h.doc, entries); });
    await flushAccepted(projectId);
    expect(runtime.read(PAGE)).toBe(page(`<B />\n${tag({ pText: `${long}!` })}`));
    expect(await look()).toEqual([]);
    expect(stored()).toEqual({ [`text ${keyOf('p', 1)}`]: `${long}!` });
  });
});
