/** Reset text, style or image of one layer, on real files (2026-12-26 design, part 3). */
import 'fake-indexeddb/auto';
import { createElement, type ReactNode } from 'react';
import * as Y from 'yjs';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { UndoProvider, useUndoContext } from '@/context/UndoContext';
import { PREVIEW_RELOAD_EVENT } from '@/components/Canvas/reloadPreview';
import { trackClassEdit } from '@/services/inFlightClassEdits';
import * as fileAcceptance from '@/services/durableEdits/fileAcceptance';
import { applyCommand } from '@/store/commands';
import { useDurableDispatch } from '@/store/hooks';
import { localOverridesForPlacement } from '@/store/localMasterOverrides';
import { setLocalPageFile } from '@/utils/localPageSync';
import { noteScan, settleOverrides } from '@/utils/propOverrides';
import { flushAccepted, freshLocalProjectId, startLocalDeleteRuntime, stopLocalDeleteRuntime } from './localDeleteRuntime';
import { useLayerResets } from '../useLayerResets';
import { useSourceImageSync } from '../useSourceImageSync';

const h = vi.hoisted(() => ({ doc: null as unknown as Y.Doc, read: (_: string): string => '', error: vi.fn() }));
vi.mock('@/store/EditorContext', () => ({ useEditorDoc: () => h.doc }));
vi.mock('@/utils/localWriteScope', async (orig) => ({ ...(await orig<object>()), captureLocalWriteOrigin: () => ({ armed: true, pageFile: 'src/pages/index.astro' }) }));
vi.mock('@/utils/localElementSource', async (orig) => ({ ...(await orig<object>()), readLocalFile: async (f: string) => h.read(f) }));
vi.mock('react-hot-toast', () => ({ default: { error: h.error, success: vi.fn() } }));

const INDEX = 'src/pages/index.astro', B = 'src/components/B.astro', P = 'p1111111111111111', OTHER = 'p2222222222222222';
const COMPONENT = `<div>
  <h2 class={Astro.props.h2Class ?? "text-xl"}>{Astro.props.h2Text ?? "Title"}</h2>
  <p>{Astro.props.pText ?? "A note"}</p>
  <img src={Astro.props.imgSrc ?? "/a.jpg"} />
  <h3>{Astro.props.title}</h3>
</div>
`;
const H2 = 2, NOTE = 3, IMG = 4, TITLE = 5;
const TAGS = { [H2]: 'h2', [NOTE]: 'p', [IMG]: 'img', [TITLE]: 'h3' } as Record<number, string>;
const page = (body: string) => `---\nimport B from '../components/B.astro';\n---\n${body}\n`;
const key = (line: number, placement = P, copy = 0) => `${B}:${line}:3~${placement}${copy ? `#${copy}` : ''}`;

let projectId: string;
let runtime: Awaited<ReturnType<typeof startLocalDeleteRuntime>>;
const reloads = vi.fn();
async function start(body: string, instances: { needle?: string; placement?: string; copy?: number }[] = [{}], component = COMPONENT, more: Record<string, string> = {}) {
  projectId = freshLocalProjectId('layer-reset');
  h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', projectId);
  const source = page(body);
  runtime = await startLocalDeleteRuntime(projectId, { [INDEX]: source, [B]: component, ...more });
  h.read = f => runtime.read(f);
  noteScan(instances.flatMap(({ needle = '<B', placement = P, copy = 0 }) => {
    const before = source.slice(0, source.indexOf(needle));
    const usageLocation = { file: INDEX, line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') };
    const root = `${B}:1:1~${placement}${copy ? `#${copy}` : ''}`;
    return [{ key: root, parentKey: null, tagName: 'div', sourceLocation: { file: B, line: 1, column: 1 }, usageLocation },
      ...[H2, NOTE, IMG, TITLE].map(line => ({ key: key(line, placement, copy), parentKey: root, tagName: TAGS[line], sourceLocation: { file: B, line, column: 3 }, usageLocation }))];
  }));
  return source;
}
const style = (k = key(H2), classes = 'text-xl italic') => {
  applyCommand(h.doc, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: k, classes: 'text-xl', sourceLocation: { file: B, line: H2, column: 3 } });
  applyCommand(h.doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: k, classes });
};
const text = (k = key(H2), value = 'Mine') => applyCommand(h.doc, { type: 'UPDATE_SOURCE_TEXT', sourceKey: k, textContent: value, originalText: 'Title' });
const image = (k = key(IMG), attribute: 'src' | 'alt' | 'loading' = 'src', value = '/b.jpg') => applyCommand(h.doc, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: k, attribute, value });
const stored = (placement = P) => localOverridesForPlacement(h.doc, B, placement).map(o => `${o.kind} ${o.key.split(':')[1]}`);
const mount = (selected: string | null) => renderHook(({ k }) => ({ items: useLayerResets(k), undo: useUndoContext() }),
  { initialProps: { k: selected }, wrapper: ({ children }: { children: ReactNode }) => createElement(UndoProvider, null, children) });
type Hook = ReturnType<typeof mount>['result'];
const labels = (r: Hook) => r.current.items.map(i => i.label);
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 20)); });
const click = async (r: Hook, label: string) => {
  await act(async () => {
    r.current.items.find(i => i.label === label)!.onClick();
    await vi.waitFor(() => expect(reloads.mock.calls.length + h.error.mock.calls.length).toBeGreaterThan(0), { timeout: 4000 });
  });
  await flushAccepted(projectId);
};

beforeEach(() => { vi.clearAllMocks(); window.addEventListener(PREVIEW_RELOAD_EVENT, reloads); });
afterEach(async () => {
  cleanup(); noteScan([]);
  settleOverrides([H2, NOTE, IMG, TITLE].flatMap(l => ['classes', 'text', 'image'].map(kind => ({ key: key(l), kind }))), false);
  window.removeEventListener(PREVIEW_RELOAD_EVENT, reloads);
  await stopLocalDeleteRuntime(runtime, projectId); vi.restoreAllMocks(); h.doc.destroy();
});

const CHANGED = '<B h2Class="text-xl italic" h2Text="Mine" pText="Mine" imgSrc="/b.jpg" />';
const changeAll = () => { style(); text(); text(key(NOTE)); image(); };

describe('useLayerResets', () => {
  it('T15b.1 follows the document: exactly the items of what was changed on this layer', async () => {
    await start(CHANGED);
    const { result, rerender } = mount(key(H2));
    await settle();
    expect(labels(result)).toEqual([]);
    act(changeAll);
    await waitFor(() => expect(labels(result)).toEqual(['Reset text', 'Reset style']));
    rerender({ k: key(IMG) });
    await waitFor(() => expect(labels(result)).toEqual(['Reset image']));
    rerender({ k: null });
    expect(labels(result)).toEqual([]);
  });

  it('T15b.4 Reset text leaves the style and every other layer, in document and file; one undo step brings it back; one reload', async () => {
    const source = await start(CHANGED);
    changeAll();
    const { result } = mount(key(H2));
    await waitFor(() => expect(labels(result)).toEqual(['Reset text', 'Reset style']));
    const all = stored();
    await click(result, 'Reset text');
    expect(runtime.read(INDEX)).toBe(page('<B h2Class="text-xl italic" pText="Mine" imgSrc="/b.jpg" />'));
    expect(runtime.read(B)).toBe(COMPONENT);
    expect(stored()).toEqual(all.filter(e => e !== `text ${H2}`));
    expect(reloads).toHaveBeenCalledTimes(1);
    expect(labels(result)).toEqual(['Reset style']);
    await act(async () => { await result.current.undo.undo(); });
    await flushAccepted(projectId);
    expect(runtime.read(INDEX)).toBe(source);
    expect(stored().sort()).toEqual([...all].sort());
    expect(result.current.undo.canUndo).toBe(false);
    await act(async () => { await result.current.undo.redo(); });
    await flushAccepted(projectId);
    expect(runtime.read(INDEX)).toBe(page('<B h2Class="text-xl italic" pText="Mine" imgSrc="/b.jpg" />'));
  });

  it.each([
    ['Reset style', H2, '<B h2Text="Mine" pText="Mine" imgSrc="/b.jpg" />', `classes ${H2}`],
    ['Reset image', IMG, '<B h2Class="text-xl italic" h2Text="Mine" pText="Mine" />', `image ${IMG}`],
  ])('%s takes that alone, and ⌘Z brings it back', async (label, line, after, gone) => {
    const source = await start(CHANGED);
    changeAll();
    const { result } = mount(key(line));
    await waitFor(() => expect(labels(result)).toContain(label));
    const all = stored();
    await click(result, label);
    expect(runtime.read(INDEX)).toBe(page(after));
    expect(stored()).toEqual(all.filter(e => e !== gone));
    await act(async () => { await result.current.undo.undo(); });
    await flushAccepted(projectId);
    expect(runtime.read(INDEX)).toBe(source);
    expect(stored().sort()).toEqual([...all].sort());
  });

  /** The picture is on line 4, as in COMPONENT. P1 to P3: what an independent review found lost. */
  const picture = (src: string, alt: string) => `<div>\n  <h2>x</h2>\n  <h3>{Astro.props.title}</h3>\n  <img src=${src} alt=${alt} />\n</div>\n`;
  const SRC = '{Astro.props.imgSrc ?? "/a.jpg"}', ALT = '{Astro.props.imgAlt ?? "Photo"}';
  it.each<[string, string, string, Partial<Record<'src' | 'alt', string>>, string, number?, string[]?]>([
    ['P1 the title its description shows', picture(SRC, '{Astro.props.title}'), '<B title="Hello" imgSrc="/b.jpg" />', { src: '/b.jpg' }, '<B title="Hello" />'],
    ['P1 the same in a list', picture(SRC, '{Astro.props.title}'), '{[1, 2].map(() => <B title="Hello" imgSrc="/b.jpg" />)}', { src: '/b.jpg' }, '{[1, 2].map(() => <B title="Hello" />)}', 2],
    ['P2 a picture the component has no other for', picture('{Astro.props.src}', ALT), '<B src="/a.jpg" imgAlt="Mine" />', { alt: 'Mine' }, '<B src="/a.jpg" />'],
    ['P2 the same, stored by the scan too', picture('{Astro.props.src}', ALT), '<B src="/a.jpg" imgAlt="Mine" />', { src: '/a.jpg', alt: 'Mine' }, '<B src="/a.jpg" />'],
    ['P3 a picture set in code', picture('{Astro.props.src ?? "/d.jpg"}', ALT), '<B src={photo.url} imgAlt="Mine" />', { alt: 'Mine' }, '<B src={photo.url} />'],
    ['nothing else: both parts of the change go', picture(SRC, ALT), '<B title="Hello" imgSrc="/b.jpg" imgAlt="Mine" />', { src: '/b.jpg', alt: 'Mine' }, '<B title="Hello" />'],
    ['a description nobody changed here', picture(SRC, ALT), '<B imgSrc="/b.jpg" imgAlt="Cat" />', { src: '/b.jpg' }, '<B imgAlt="Cat" />'],
    ['a description a heading shows too', picture(SRC, '{Astro.props.title ?? "Card"}'), '<B title="Mine" imgSrc="/b.jpg" />', { src: '/b.jpg', alt: 'Mine' }, '<B title="Mine" />', 1, [`image ${IMG}`]],
    ['the same in a list', picture(SRC, '{Astro.props.title ?? "Card"}'), '{[1, 2].map(() => <B title="Mine" imgSrc="/b.jpg" />)}', { src: '/b.jpg', alt: 'Mine' }, '{[1, 2].map(() => <B title="Mine" />)}', 2, [`image ${IMG}`, `image ${IMG}`]],
  ])('Reset image leaves on the tag: %s; ⌘Z brings the change back', async (_, component, before, change, after, copies = 1, left = []) => {
    const source = await start(before, Array.from({ length: copies }, (_, copy) => ({ copy })), component);
    for (let copy = 0; copy < copies; copy++) for (const [name, value] of Object.entries(change)) image(key(IMG, P, copy), name as 'src' | 'alt', value);
    const { result } = mount(key(IMG));
    await waitFor(() => expect(labels(result)).toEqual(['Reset image']));
    const all = stored();
    await click(result, 'Reset image');
    expect(runtime.read(INDEX)).toBe(page(after));
    expect(runtime.read(B)).toBe(component);
    // A description that stays on the tag stays stored: the layer still shows as changed for it, with nothing to reset.
    expect(stored()).toEqual(left);
    for (const o of localOverridesForPlacement(h.doc, B, P)) expect(o.value).toEqual({ alt: 'Mine' });
    if (left.length) await waitFor(() => expect(labels(result)).toEqual([]));
    await act(async () => { await result.current.undo.undo(); });
    await flushAccepted(projectId);
    expect(runtime.read(INDEX)).toBe(source);
    expect(stored()).toEqual(all);
    expect(result.current.undo.canUndo).toBe(false);
  });

  /** As in the app: the edit through the editor's own dispatch, with the picture sync running. */
  const mountEditor = (selected: string) => renderHook(() => {
    const undo = useUndoContext();
    useSourceImageSync(h.doc, () => undo.isUndoingRef.current, projectId);
    return { items: useLayerResets(selected), undo, dispatch: useDurableDispatch() };
  }, { wrapper: ({ children }: { children: ReactNode }) => createElement(UndoProvider, null, children) });
  type Editor = ReturnType<typeof mountEditor>['result'];
  const replace = async (r: Editor, attribute: 'src' | 'alt', value: string, elementId = key(IMG)) => {
    await act(async () => { r.current.undo.takeSnapshot(); await r.current.dispatch({ type: 'UPDATE_IMAGE_ATTRIBUTE', elementId, attribute, value }); });
    await settle(); await flushAccepted(projectId);
  };
  const press = async (r: Editor, dir: 'undo' | 'redo') => {
    await act(async () => { await r.current.undo[dir](); });
    await settle(); await flushAccepted(projectId);
  };
  const bytes = () => [runtime.read(INDEX), runtime.read(B)];

  it.each<[string, string, string, 'src' | 'alt', string]>([
    ['a title the heading must have', picture('"/zz.svg"', '{Astro.props.title}'), '<B title="Hello there" />', 'src', '<B imgSrc="/b.jpg" title="Hello there" />'],
    ['a title with a default', picture('"/zz.svg"', '{Astro.props.title ?? "Card"}').replace('{Astro.props.title}<', '{Astro.props.title ?? "Card"}<'), '<B title="Hello there" />', 'src', '<B imgSrc="/b.jpg" title="Hello there" />'],
    ['a title only the description shows', picture('"/zz.svg"', '{Astro.props.title ?? "Card"}').replace('{Astro.props.title}<', 'x<'), '<B title="Hello there" />', 'src', '<B imgSrc="/b.jpg" title="Hello there" />'],
    ['a picture set in code', picture('{Astro.props.src ?? "/d.jpg"}', ALT), '<B src={photo.url} />', 'alt', '<B imgAlt="Mine" src={photo.url} />'],
    ['a picture the component must have', picture('{Astro.props.src}', ALT), '<B src="/a.jpg" />', 'alt', '<B imgAlt="Mine" src="/a.jpg" />'],
  ])('T15b.4 replace, Reset image, ⌘Z, ⇧⌘Z, ⌘Z keep %s', async (_, component, before, attribute, changed) => {
    await start(before, [{}], component);
    const original = bytes();
    const { result } = mountEditor(key(IMG));
    await replace(result, attribute, attribute === 'src' ? '/b.jpg' : 'Mine');
    const edited = bytes();
    expect(edited[0]).toBe(page(changed));
    expect(await db.durableEdits.count()).toBe(1); // the edit carries its files: no second write
    await waitFor(() => expect(labels(result as never)).toEqual(['Reset image']));
    await click(result as never, 'Reset image');
    await settle();
    expect(bytes()).toEqual([page(before), edited[1]]);
    expect(stored()).toEqual([]);
    for (let round = 0; round < 2; round++) {
      await press(result, 'undo');
      expect(bytes()).toEqual(edited);
      expect(stored()).toEqual([`image ${IMG}`]);
      await press(result, 'redo');
      expect(bytes()).toEqual([page(before), edited[1]]);
      expect(stored()).toEqual([]);
    }
    await press(result, 'undo'); await press(result, 'undo');
    expect(bytes()).toEqual(original);
    expect(result.current.undo.canUndo).toBe(false);
    await press(result, 'redo');
    expect(bytes()).toEqual(edited);
    expect(h.error).not.toHaveBeenCalled();
  });

  it('⌘Z of a second picture brings the first back, also right after another press', async () => {
    await start('<B imgSrc="/first.jpg" />');
    const { result } = mountEditor(key(IMG));
    await replace(result, 'src', '/b.jpg');
    await replace(result, 'src', '/c.jpg');
    await press(result, 'undo');
    expect(runtime.read(INDEX)).toBe(page('<B imgSrc="/b.jpg" />'));
    await act(async () => { void result.current.undo.undo(); void result.current.undo.redo(); await result.current.undo.redo(); });
    await settle(); await flushAccepted(projectId);
    expect(runtime.read(INDEX)).toBe(page('<B imgSrc="/c.jpg" />'));
    expect(await db.durableEdits.count()).toBe(6); // two edits, four presses
  });

  /** The user replaces the picture and changes its description; the scan is stored again in between, as the canvas does. */
  it.each<[string, string, string, string, string, string?]>([
    ['a part that is handed all values keeps the title', '<Heading {...Astro.props} />', '{Astro.props.title ?? "Card"}', '<B title="Hello there" />', '<B title="Mine" />'],
    ['a second picture has its own alt', '<img src="/logo.svg" alt="Logo" />', '{Astro.props.alt ?? "Photo"}', '<B />', '<B />'],
    ['a class is called like the value: doubt keeps it', '<h2 class="title">The title</h2>', '{Astro.props.title ?? "Photo"}', '<B />', '<B title="Mine" />'],
    ['a description of its own goes, whatever else stands there', '<Heading {...props} />', '"Photo"', '<B title="Hello" />', '<B title="Hello" />', '---\nconst { ...props } = Astro.props;\n---\n'],
    ['a helper with quotes in a pattern, and nothing else shows the title', '<h3>x</h3>', '{Astro.props.title ?? "Card"}', '<B />', '<B />',
      `---\nconst slug = (s: string) => s.replace(/['"]/g, '');\n---\n`],
    ['a helper with quotes in a pattern stands before the title', '<h3>{title}</h3>', '{Astro.props.title ?? "Card"}', '<B title="Hello" />', '<B title="Mine" />',
      `---\nconst slug = (s: string) => s.replace(/['"]/g, ''); const { title } = Astro.props;\n---\n`],
  ])('Reset image after both parts changed: %s', async (_, other, alt, before, after, head = '') => {
    await start(before, [{}], `${head}<div>\n  ${other}\n  <p>x</p>\n  <img src="/a.jpg" alt=${alt} />\n</div>\n`);
    const rescan = () => { // the first change may have given the component a frontmatter
      const line = runtime.read(B).split('\n').findIndex(l => l.includes('/a.jpg')) + 1;
      noteScan([{ key: key(line), parentKey: null, tagName: 'img', sourceLocation: { file: B, line, column: 3 }, usageLocation: { file: INDEX, line: 4, column: 1 } }]);
      return key(line);
    };
    const drawn = rescan(), first = mountEditor(drawn);
    await replace(first.result, 'alt', 'Mine', drawn);
    await replace(first.result, 'src', '/b.jpg', drawn);
    expect(runtime.read(INDEX)).toMatch(/imgSrc="\/b.jpg".*"Mine"/);
    first.unmount();
    h.doc.getMap('sourceImageAttributes').clear();
    const now = rescan();
    image(now); image(now, 'alt', 'Mine');
    const { result } = mount(now);
    await waitFor(() => expect(labels(result)).toEqual(['Reset image']));
    await click(result, 'Reset image');
    expect(runtime.read(INDEX)).toBe(page(after));
    expect(localOverridesForPlacement(h.doc, B, P).map(o => o.value)).toEqual(after.includes('Mine') ? [{ alt: 'Mine' }] : []);
  });

  it.each([
    ['one the editor handed on goes', 'cardImgAlt', '<B />', 0],
    ['a name of the project stays', 'photo', '<B photo="Mine" />', 1],
  ])('the picture of a component inside, its description under another name: %s', async (_, name, after, left) => {
    const inner = 'src/components/Card.astro', at = `${inner}:1:1~${P}`;
    await start(`<B cardImgSrc="/b.jpg" ${name}="Mine" />`, [{}], `<section>\n<Card imgSrc={Astro.props.cardImgSrc} imgAlt={Astro.props.${name}} />\n</section>\n`, { [inner]: `<img src=${SRC} alt=${ALT} />\n` });
    const root = `${B}:1:1~${OTHER}`;
    noteScan([{ key: root, parentKey: null, tagName: 'section', sourceLocation: { file: B, line: 1, column: 1 }, usageLocation: { file: INDEX, line: 4, column: 1 } },
      { key: at, parentKey: root, tagName: 'img', sourceLocation: { file: inner, line: 1, column: 1 }, usageLocation: { file: B, line: 2, column: 1 } }]);
    image(at); image(at, 'alt', 'Mine');
    const { result } = mount(at);
    await waitFor(() => expect(labels(result)).toEqual(['Reset image']));
    await click(result, 'Reset image');
    expect(runtime.read(INDEX)).toBe(page(after));
    expect(localOverridesForPlacement(h.doc, inner, P)).toHaveLength(left);
  });

  it('S5 a value several layers show: Reset text on one leaves no stored entry of the others, and ⌘Z brings all back', async () => {
    const both = '{Astro.props.title ?? "Card"}';
    const component = `<div>\n  <h2>${both}</h2>\n  <p>${both}</p>\n  <img src={Astro.props.imgSrc ?? "/a.jpg"} alt=${both} />\n  <h3>{Astro.props.sub ?? "Sub"}</h3>\n</div>\n`;
    const source = await start('<B title="Hello there" sub="Mine" imgSrc="/b.jpg" />', [{}], component);
    text(key(H2), 'Hello there'); text(key(NOTE), 'Hello there'); text(key(TITLE));
    image(); image(key(IMG), 'alt', 'Hello there');
    const { result } = mount(key(H2));
    await waitFor(() => expect(labels(result)).toEqual(['Reset text']));
    const all = JSON.stringify(localOverridesForPlacement(h.doc, B, P));
    await click(result, 'Reset text');
    expect(runtime.read(INDEX)).toBe(page('<B sub="Mine" imgSrc="/b.jpg" />'));
    expect(stored()).toEqual([`text ${TITLE}`, `image ${IMG}`]);
    expect(h.doc.getMap<Y.Map<unknown>>('sourceImageAttributes').get(key(IMG))?.toJSON()).toEqual({ src: '/b.jpg' });
    await act(async () => { await result.current.undo.undo(); });
    await flushAccepted(projectId);
    expect(runtime.read(INDEX)).toBe(source);
    expect(JSON.stringify(localOverridesForPlacement(h.doc, B, P))).toBe(all);
    expect(result.current.undo.canUndo).toBe(false);
  });

  it('S5 two pictures that show one value: Reset image on one clears the other', async () => {
    const src = '{Astro.props.cover ?? "/a.jpg"}';
    await start('<B cover="/b.jpg" />', [{}], `<div>\n  <a href=${src}>x</a>\n  <img src=${src} />\n  <img src=${src} />\n</div>\n`);
    noteScan([NOTE, IMG].map(line => ({ key: key(line), parentKey: null, tagName: 'img', sourceLocation: { file: B, line, column: 3 }, usageLocation: { file: INDEX, line: 4, column: 1 } })));
    image(key(NOTE)); image();
    const { result } = mount(key(IMG));
    await waitFor(() => expect(labels(result)).toEqual(['Reset image']));
    await click(result, 'Reset image');
    expect(runtime.read(INDEX)).toBe(page('<B />'));
    expect(stored()).toEqual([]);
  });

  it('a description a heading shows too is not offered alone: nothing would go', async () => {
    await start('<B title="Mine" />', [{}], picture(SRC, '{Astro.props.title ?? "Card"}'));
    image(key(IMG), 'alt', 'Mine');
    const { result } = mount(key(IMG));
    await settle();
    expect(labels(result)).toEqual([]);
  });

  it('another part changed beside such a description: Reset image takes that part back, and ⌘Z brings it', async () => {
    const source = await start('<B title="Mine" />', [{}], picture(SRC, '{Astro.props.title ?? "Card"}'));
    image(key(IMG), 'alt', 'Mine'); image(key(IMG), 'loading', 'eager');
    const values = () => localOverridesForPlacement(h.doc, B, P).map(o => o.value);
    const { result } = mount(key(IMG));
    await waitFor(() => expect(labels(result)).toEqual(['Reset image']));
    await click(result, 'Reset image');
    expect(runtime.read(INDEX)).toBe(source);
    expect(values()).toEqual([{ alt: 'Mine' }]);
    await waitFor(() => expect(labels(result)).toEqual([]));
    await act(async () => { await result.current.undo.undo(); });
    await flushAccepted(projectId);
    expect(runtime.read(INDEX)).toBe(source);
    expect(values()).toEqual([{ alt: 'Mine', loading: 'eager' }]);
  });

  it('another instance of the component keeps its text', async () => {
    await start('<B h2Text="Mine" />\n<B h2Text="Theirs" />', [{}, { needle: '<B h2Text="Theirs"', placement: OTHER }]);
    text(); text(key(H2, OTHER), 'Theirs');
    const { result } = mount(key(H2));
    await waitFor(() => expect(labels(result)).toEqual(['Reset text']));
    await click(result, 'Reset text');
    expect(runtime.read(INDEX)).toBe(page('<B />\n<B h2Text="Theirs" />'));
    expect(stored(OTHER)).toEqual([`text ${H2}`]);
  });

  it('T15b.5 in a list the item on one copy clears all copies and the value on the tag', async () => {
    await start('{[1, 2, 3].map(() => <B h2Text="Mine" pText="Mine" />)}', [{}, { copy: 1 }, { copy: 2 }]);
    for (const copy of [0, 1, 2]) { text(key(H2, P, copy)); text(key(NOTE, P, copy)); }
    const { result } = mount(key(H2, P, 1));
    await waitFor(() => expect(labels(result)).toEqual(['Reset text']));
    await click(result, 'Reset text');
    expect(runtime.read(INDEX)).toBe(page('{[1, 2, 3].map(() => <B pText="Mine" />)}'));
    expect(stored()).toEqual([`text ${NOTE}`, `text ${NOTE}`, `text ${NOTE}`]);
  });

  it('waits for a class edit in flight, and takes back what it stored', async () => {
    await start('<B h2Class="text-xl italic" />');
    style();
    const { result } = mount(key(H2));
    await waitFor(() => expect(labels(result)).toEqual(['Reset style']));
    let finish = () => {};
    void trackClassEdit(projectId, new Promise<void>(done => { finish = () => { style(key(H2), 'text-xl underline'); done(); }; }));
    act(() => result.current.items[0].onClick());
    await settle();
    expect(stored()).toEqual([`classes ${H2}`]);
    act(() => finish());
    await waitFor(() => expect(reloads).toHaveBeenCalledTimes(1));
    expect(stored()).toEqual([]);
  });

  it('a text that only shows an option without a default has no item: the heading would go away', async () => {
    const source = await start('<B title="Hello" />');
    text(key(TITLE), 'Hello'); // what the scan stores for it
    const { result } = mount(key(TITLE));
    await settle();
    expect(labels(result)).toEqual([]);
    expect(runtime.read(INDEX)).toBe(source);
  });

  it('none on a component page', async () => {
    await start(CHANGED); changeAll();
    setLocalPageFile('src/component-pages/Lab.astro');
    const { result } = mount(key(H2));
    await settle();
    expect(labels(result)).toEqual([]);
  });

  it.each<[string, () => void]>([
    ['the page cannot be written', () => { vi.spyOn(fileAcceptance, 'acceptFileChanges').mockRejectedValue(new Error('disk is gone')); }],
    ['the component moved since the page was drawn', () => { h.read = f => f === B ? `<!-- new -->\n${COMPONENT}` : runtime.read(f); }],
  ])('%s: it says so without the cause, and leaves file, document and undo as they were', async (_, breakIt) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const source = await start(CHANGED); changeAll();
    const { result } = mount(key(H2));
    await waitFor(() => expect(labels(result)).toEqual(['Reset text', 'Reset style']));
    const all = stored();
    breakIt();
    await click(result, 'Reset text');
    expect(h.error.mock.calls).toEqual([["Couldn't reset the changes"]]);
    expect(log).toHaveBeenCalled();
    expect(reloads).not.toHaveBeenCalled();
    expect(stored()).toEqual(all);
    expect(runtime.read(INDEX)).toBe(source);
    expect(result.current.undo.canUndo).toBe(false);
    expect(await db.durableEdits.count()).toBe(0);
  });
});
