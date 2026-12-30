import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SelectionProvider, useScannedElements, useSelectionContext, type ScannedElement } from '@/context/SelectionContext';
import { applyCommand } from '@/store/commands';
import { setLocalPageFile } from '@/utils/localPageSync';
import { LayerContextMenu } from '../LayerContextMenu';
import { layerMenu } from '../layerMenuStore';

const { wrap, create, detach, can, source, h } = vi.hoisted(() => ({ h: { doc: null as unknown as Y.Doc, resetLayers: vi.fn() }, wrap: vi.fn(), create: vi.fn(), detach: vi.fn(), can: { create: false }, source: { page: '', component: '' } }));
vi.mock('@/hooks/useDetachInstances', () => ({ useDetachInstances: () => detach }));
vi.mock('@/store/EditorContext', () => ({ useEditorDoc: () => h.doc }));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: vi.fn(), claimSnapshot: vi.fn() }), useOptionalUndoContext: () => null }));
vi.mock('@/store/localMasterOverrides', async (orig) => ({ ...await orig<object>(), resetLocalOverrides: h.resetLayers }));
vi.mock('@/services/durableEdits/projectedSource', () => ({ readProjectedSourceState: async (_: string, file: string) => file.startsWith('src/components/') ? source.component : source.page }));
vi.mock('@/hooks/useWrapSelection', () => ({ useWrapSelection: (run?: unknown) => run ?? wrap }));
vi.mock('../localStructuralOps', () => ({ canCreateComponent: () => can.create, createLocalComponent: create }));

beforeEach(() => { h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', 'p1'); h.resetLayers.mockReset(); });

let selection: ReturnType<typeof useSelectionContext>;
let setScan: (elements: ScannedElement[]) => void;
function Grab() { selection = useSelectionContext(); setScan = useScannedElements().setScannedElements; return null; }

function mount() {
  render(<SelectionProvider><Grab /><LayerContextMenu /></SelectionProvider>);
}

describe('LayerContextMenu', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
    wrap.mockClear();
    create.mockClear();
    detach.mockClear();
    can.create = false;
  });
  afterEach(() => { act(() => layerMenu.open(null)); });

  it('shows "Create container" with the shortcut at the point; picking it closes and wraps', () => {
    mount();
    act(() => { selection.select('a:1:1'); layerMenu.open({ x: 40, y: 50 }); });
    const item = screen.getByRole('menuitem', { name: /Create container/ });
    expect(item.textContent).toContain('⌘G');
    fireEvent.click(item);
    expect(wrap).toHaveBeenCalledTimes(1);
    expect(layerMenu.get()).toBeNull();
    expect(screen.queryByRole('menuitem')).toBeNull();
  });

  it('"Create component" for a layer that can become one, with its shortcut', () => {
    can.create = true;
    mount();
    act(() => { selection.select('a:1:1'); layerMenu.open({ x: 40, y: 50 }); });
    const item = screen.getByRole('menuitem', { name: /Create component/ });
    expect(item.textContent).toContain('⌥⌘K');
    fireEvent.click(item);
    expect(create).toHaveBeenCalledTimes(1);
    expect(wrap).not.toHaveBeenCalled();
    expect(layerMenu.get()).toBeNull();
  });

  it('a component is not offered to become one again; several layers together are', () => {
    mount();
    act(() => { selection.select('a:1:1'); layerMenu.open({ x: 1, y: 1 }); });
    expect(screen.queryByRole('menuitem', { name: /Create component/ })).toBeNull();
    act(() => { selection.addAdditionalSelection({ key: 'a:2:1', elementId: null }); });
    expect(screen.getByRole('menuitem', { name: /Create component/ })).toBeTruthy();
  });

  it('names Ctrl+Alt+G off a Mac', () => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true });
    mount();
    act(() => { selection.select('a:1:1'); layerMenu.open({ x: 1, y: 1 }); });
    expect(screen.getByRole('menuitem').textContent).toContain('Ctrl+Alt+G');
  });

  it('never opens without a selection, and closes when the selection empties', () => {
    mount();
    act(() => layerMenu.open({ x: 1, y: 1 }));
    expect(screen.queryByRole('menuitem')).toBeNull();
    expect(layerMenu.get()).toBeNull();

    act(() => { selection.select('a:1:1'); layerMenu.open({ x: 1, y: 1 }); });
    expect(screen.getByRole('menuitem')).toBeTruthy();
    act(() => selection.select(null));
    expect(screen.queryByRole('menuitem')).toBeNull();
    expect(layerMenu.get()).toBeNull();
  });

  it('Escape closes without wrapping', () => {
    mount();
    act(() => { selection.select('a:1:1'); layerMenu.open({ x: 1, y: 1 }); });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(layerMenu.get()).toBeNull();
    expect(wrap).not.toHaveBeenCalled();
  });

  it('an armed point is dropped by the next mousedown and by open()', () => {
    mount();
    layerMenu.arm({ x: 1, y: 1 });
    fireEvent.mouseDown(document.body);
    expect(layerMenu.takeArmed()).toBeNull();
    layerMenu.arm({ x: 1, y: 1 });
    act(() => layerMenu.open(null));
    expect(layerMenu.takeArmed()).toBeNull();
    layerMenu.arm({ x: 2, y: 3 });
    expect(layerMenu.takeArmed()).toEqual({ x: 2, y: 3 });
    expect(layerMenu.takeArmed()).toBeNull();
  });
});

/** Card's tag stands on lines 5 and 6. */
const CARDS = "---\nimport Card from '../components/Card.astro';\n\n---\n<Card />\n<Card />\n";
const PLAIN_CARD = '---\nconst { class: className } = Astro.props;\n---\n<div class={className}>Hi</div>\n';
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 20)); });

describe('T11b.1 Detach instance on right-click', () => {
  const INDEX = 'src/pages/index.astro', LAB = 'src/component-pages/Lab.astro', CARD = 'src/components/Card.astro';
  const layer = (key: string, extra: Partial<ScannedElement> = {}) => ({ key, tagName: 'div', parentKey: null, classes: '',
    rect: { top: 0, left: 0, width: 1, height: 1 }, sourceLocation: { file: key.split(':')[0], line: 2, column: 1 }, ...extra }) as unknown as ScannedElement;
  /** A component's outermost layer, its tag on `line` of `page`. */
  const placed = (file: string, line: number, page = INDEX, extra: Partial<ScannedElement> = {}) =>
    layer(`${file}:2:1~p${String(line).repeat(16)}`, { usageLocation: { file: page, line, column: 1 }, ...extra });
  const item = () => screen.queryByRole('menuitem', { name: /Detach instance/ });
  /** The menu on the last layer, together with the ones named by `more`. */
  async function open(elements: ScannedElement[], page = INDEX, more: ScannedElement[] = []) {
    setLocalPageFile(page);
    mount();
    act(() => setScan(elements));
    act(() => selection.select(elements[elements.length - 1].key));
    for (const { key } of more) act(() => selection.addAdditionalSelection({ key, elementId: null }));
    act(() => layerMenu.open({ x: 1, y: 1 }));
    await settle(); // the item comes by itself
  }
  beforeEach(() => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
    can.create = false; source.page = CARDS; source.component = PLAIN_CARD; detach.mockClear();
  });
  afterEach(() => { act(() => layerMenu.open(null)); setLocalPageFile(null); });

  it.each([['MacIntel', '⌥⌘B'], ['Win32', 'Ctrl+Alt+B']])('an instance has it, with its shortcut (%s); picking it closes and detaches once', async (platform, keys) => {
    Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
    await open([placed(CARD, 5)]);
    expect(item()!.textContent).toContain(keys);
    fireEvent.click(item()!);
    expect(detach).toHaveBeenCalledTimes(1);
    expect(layerMenu.get()).toBeNull();
  });

  const card = placed(CARD, 5);
  it.each<[string, ScannedElement[]]>([
    ['a plain layer', [layer(`${INDEX}:4:1`)]],
    ['the blog list', [placed('src/components/BlogSlot.astro', 5)]],
    ['a Media unit', [placed('src/components/sq/Media.astro', 5)]],
    ['an instance inside another component', [card, placed('src/components/Icon.astro', 3, CARD, { parentKey: card.key })]],
    ['a layer inside an instance', [card, { ...card, key: card.key.replace(':2:1', ':3:1'), parentKey: card.key }]],
  ])('%s does not', async (_, elements) => {
    await open(elements);
    expect(screen.getByRole('menuitem', { name: /Create container/ })).toBeTruthy();
    expect(item()).toBeNull();
  });

  it('one with data of its own does not', async () => {
    source.component = '---\nconst items = [1];\n---\n<ul>{items.map(i => <li>{i}</li>)}</ul>\n';
    await open([card]);
    expect(screen.getByRole('menuitem', { name: /Create container/ })).toBeTruthy();
    expect(item()).toBeNull();
  });

  it('several selected: there when at least one can be detached', async () => {
    const plain = layer(`${INDEX}:4:1`), other = layer(`${INDEX}:9:1`);
    await open([card, other, plain], INDEX, [card]);
    expect(item()).toBeTruthy();
    act(() => { selection.clearAdditionalSelections(); });
    act(() => { selection.addAdditionalSelection({ key: other.key, elementId: null }); });
    await settle();
    expect(item()).toBeNull();
  });

  it('on a component page an instance has it, the main does not, also under another name', async () => {
    source.page = `---\n// @sq-main Btn\nimport Btn from '../components/Card.astro';\n---\n<Btn />\n<Btn />\n`;
    const main = placed(CARD, 5, LAB), copy = placed(CARD, 6, LAB);
    await open([main, copy], LAB);
    await waitFor(() => expect(item()).toBeTruthy());
    act(() => { selection.select(main.key); });
    await settle();
    expect(screen.getByRole('menuitem', { name: /Create container/ })).toBeTruthy();
    expect(item()).toBeNull();
  });
});

describe('T15b.3 the resets of a layer on right-click', () => {
  const INDEX = 'src/pages/index.astro', LAB = 'src/component-pages/Lab.astro';
  const CARD = `src/components/Card.astro:2:1~${'5'.repeat(16)}`, INNER = CARD.replace(':2:1', ':3:1'), PLAIN = `${INDEX}:4:1`;
  const layer = (key: string, parentKey: string | null = null) => ({ key, tagName: 'div', parentKey, classes: '', rect: { top: 0, left: 0, width: 1, height: 1 },
    sourceLocation: { file: key.split(':')[0], line: Number(key.split(':')[1]), column: 1 }, ...(key !== PLAIN && { usageLocation: { file: INDEX, line: 5, column: 1 } }) }) as unknown as ScannedElement;
  const change = (key: string) => {
    applyCommand(h.doc, { type: 'UPDATE_SOURCE_TEXT', sourceKey: key, textContent: 'x', originalText: 'y' });
    applyCommand(h.doc, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: key, attribute: 'src', value: '/b.jpg' });
  };
  beforeEach(() => { source.page = CARDS; source.component = PLAIN_CARD; });
  const open = async (key: string, { page = INDEX, more = [] as string[] } = {}) => {
    setLocalPageFile(page);
    mount();
    act(() => setScan([layer(CARD), layer(INNER, CARD), layer(PLAIN)]));
    act(() => selection.select(key));
    for (const other of more) act(() => selection.addAdditionalSelection({ key: other, elementId: null }));
    act(() => layerMenu.open({ x: 1, y: 1 }));
    await act(async () => { await new Promise(done => setTimeout(done, 20)); });
    return screen.getAllByRole('menuitem').map(item => item.textContent!.replace(/[⌘⌥].*/, ''));
  };
  beforeEach(() => { Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true }); can.create = false; });
  afterEach(() => { act(() => layerMenu.open(null)); setLocalPageFile(null); });

  it('they stand between Create container and Detach instance; one closes the menu and runs once', async () => {
    change(CARD);
    expect(await open(CARD)).toEqual(['Create container', 'Reset text', 'Reset image', 'Detach instance']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset text' }));
    expect(layerMenu.get()).toBeNull();
    await waitFor(() => expect(h.resetLayers).toHaveBeenCalledTimes(1));
    expect(h.resetLayers.mock.calls[0][1]).toMatchObject([{ kind: 'text', key: CARD }]);
  });

  it('on a layer inside an instance', async () => {
    change(INNER);
    expect(await open(INNER)).toEqual(['Create container', 'Reset text', 'Reset image']);
  });

  it.each<[string, string, Parameters<typeof open>[1]]>([
    ['a component page', INNER, { page: LAB }],
    ['a plain layer', PLAIN, {}],
    ['several selected', INNER, { more: [PLAIN] }],
  ])('none with %s', async (_, key, where) => {
    change(key);
    expect((await open(key, where)).filter(label => label.startsWith('Reset'))).toEqual([]);
  });

  it('none on an unchanged layer', async () => {
    change(CARD);
    expect(await open(INNER)).toEqual(['Create container']);
  });
});
