/** Reset all changes on real files: the layer changes and the options of one instance, one accepted edit, one ⌘Z (2026-12-26 design, part 3). */
import 'fake-indexeddb/auto';
import { createElement, type ReactNode } from 'react';
import * as Y from 'yjs';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { UndoProvider, useUndoContext } from '@/context/UndoContext';
import { flushAccepted, freshLocalProjectId, startLocalDeleteRuntime, stopLocalDeleteRuntime } from '@/hooks/__tests__/localDeleteRuntime';
import { applyCommand } from '@/store/commands';
import { localOverridesForPlacement, resetLocalOverrides } from '@/store/localMasterOverrides';
import { setLocalPageFile } from '@/utils/localPageSync';
import { noteScan, settleOverrides, stillSettling } from '@/utils/propOverrides';
import * as projectedSource from '../projectedSource';
import { resetAllChanges } from '../propOverrideCommands';

const h = vi.hoisted(() => ({ doc: null as unknown as Y.Doc, page: '' }));
vi.mock('@/store/EditorContext', () => ({ useEditorDoc: () => h.doc }));
vi.mock('@/utils/localWriteScope', async (orig) => ({ ...(await orig<object>()), captureLocalWriteOrigin: () => ({ armed: true, pageFile: h.page }) }));

const INDEX = 'src/pages/index.astro', B = 'src/components/B.astro', P = 'p1111111111111111', OTHER = 'p2222222222222222';
const COMPONENT = `---
interface Props {
  label?: string;
  count?: number;
  wide?: boolean;
  size?: 'S' | 'L';
  kind?: 'a' | 'x';
  title?: string;
  h2Class?: string;
  pText?: string;
}
const { label = 'Buy', count = 3, wide = false, size = 'S', kind = 'a' } = Astro.props;
---
<div class={size}>
  <h2 class={Astro.props.h2Class ?? "text-xl"}>{label} {count}</h2>
  <p>{Astro.props.pText ?? "A note"}</p>
  <h3>{Astro.props.title}</h3>
</div>
`;
const H2 = 15, NOTE = 16, TITLE = 17;
const page = (body: string) => `---\nimport B from '../components/B.astro';\n---\n${body}\n`;
type Loc = { file: string; line: number; column: number };
const at = (source: string, needle: string, nth = 0): Loc => {
  const text = source.replace(/\r\n/g, '\n');
  let i = -1;
  for (let n = 0; n <= nth; n++) i = text.indexOf(needle, i + 1);
  const before = text.slice(0, i);
  return { file: INDEX, line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') };
};
const key = (line: number, placement = P, copy = 0) => `${B}:${line}:3~${placement}${copy ? `#${copy}` : ''}`;

let projectId: string;
let runtime: Awaited<ReturnType<typeof startLocalDeleteRuntime>>;
async function start(source: string, component = COMPONENT, more: Record<string, string> = {}) {
  projectId = freshLocalProjectId('reset');
  h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', projectId);
  h.page = INDEX;
  runtime = await startLocalDeleteRuntime(projectId, { [INDEX]: source, [B]: component, ...more });
  setLocalPageFile(INDEX);
}
beforeEach(() => settleOverrides([H2, NOTE, TITLE].flatMap(l => ['classes', 'text'].map(kind => ({ key: key(l), kind }))), false));
afterEach(async () => { cleanup(); noteScan([]); await stopLocalDeleteRuntime(runtime, projectId); vi.restoreAllMocks(); h.doc.destroy(); });

const read = (f = INDEX) => runtime.read(f);
/** The layers of an instance as the canvas reports them; `usages`: one per copy drawn. */
const scan = (instances: { usage: Loc; placement?: string; copy?: number }[]) => noteScan(instances.flatMap(({ usage, placement, copy }) => [
  { key: `${B}:14:1~${placement ?? P}${copy ? `#${copy}` : ''}`, parentKey: null, tagName: 'div', sourceLocation: { file: B, line: 14, column: 1 }, usageLocation: usage },
  ...[[H2, 'h2'], [NOTE, 'p'], [TITLE, 'h3']].map(([line, tagName]) => ({ key: key(line as number, placement, copy), parentKey: `${B}:14:1~${placement ?? P}${copy ? `#${copy}` : ''}`,
    tagName: tagName as string, sourceLocation: { file: B, line: line as number, column: 3 }, usageLocation: usage })),
]));
const style = (classes: string, k = key(H2)) => {
  applyCommand(h.doc, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: k, classes: 'text-xl', sourceLocation: { file: B, line: H2, column: 3 } });
  applyCommand(h.doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: k, classes });
};
const text = (value: string, k = key(NOTE)) => applyCommand(h.doc, { type: 'UPDATE_SOURCE_TEXT', sourceKey: k, textContent: value, originalText: '' });
const stored = (placement = P) => localOverridesForPlacement(h.doc, B, placement).map(o => `${o.kind} ${o.value}`);
const reset = async (usage: Loc | null, snapshot?: Parameters<typeof resetAllChanges>[0]['snapshot']) => {
  await resetAllChanges({ doc: h.doc, componentPath: B, placement: P, usage, snapshot });
  await flushAccepted(projectId);
};
const mount = () => renderHook(() => useUndoContext(), { wrapper: ({ children }: { children: ReactNode }) => createElement(UndoProvider, null, children) });

const CHANGED = '<B label="Pay" count={5} wide size="L" kind="x" h2Class="text-xl italic" pText="Mine" />';

describe('resetAllChanges', () => {
  it('T15a.2, T15a.3 layer changes, text, number and on/off go, choice lists stay; one edit, one undo step', async () => {
    const before = page(CHANGED), after = page('<B size="L" kind="x" />');
    await start(before);
    const usage = at(before, '<B');
    scan([{ usage }]); style('text-xl italic'); text('Mine');
    const { result } = mount();
    await act(async () => { result.current.takeSnapshot(); await reset(usage, result.current.claimSnapshot()); });
    expect(read()).toBe(after);
    expect(read(B)).toBe(COMPONENT);
    expect(stored()).toEqual([]);
    expect(await db.durableEdits.count()).toBe(1);
    const press = async (dir: 'undo' | 'redo') => { await act(async () => { await result.current[dir](); }); await flushAccepted(projectId); };
    await press('undo');
    expect(read()).toBe(before);
    expect(stored()).toEqual(['classes text-xl italic', 'text Mine']);
    expect(result.current.canUndo).toBe(false);
    await press('redo');
    expect(read()).toBe(after);
    expect(stored()).toEqual([]);
  });

  it.each([
    ['interface Props extends', "interface Props extends HTMLAttributes<'div'> {", '}'],
    ['type Props = … &', "type Props = HTMLAttributes<'div'> & {", '};'],
  ])('T15a.2 choice lists stay, also when the properties are added to those of an element (%s)', async (_, head, tail) => {
    const source = page(CHANGED);
    await start(source, COMPONENT.replace('interface Props {', head).replace('\n}\n', `\n${tail}\n`));
    await reset(at(source, '<B'));
    expect(read()).toBe(page('<B size="L" kind="x" h2Class="text-xl italic" pText="Mine" />'));
  });

  it.each([
    ['the object of an intersection further in', "type Props = HTMLAttributes<'a'> &\n  VariantProps<typeof button> & {\n    size?: 'S' | 'L';\n    label?: string;\n  };"],
    ['a list named elsewhere', "type Size = 'S' | 'L';\ninterface Props extends HTMLAttributes<'a'> { size?: Size; label?: string }"],
    ['a list of the other type', "type Props = VariantProps<typeof button> & { label?: string };"],
  ])('T15a.2 a choice list stays: %s', async (_, types) => {
    const source = page('<B size="L" label="Pay" />');
    await start(source, `---\n${types}\nconst { size = 'S', label = 'Buy' } = Astro.props;\n---\n<b class={size}>{label}</b>\n`);
    await reset(at(source, '<B'));
    expect(read()).toBe(page('<B size="L" />'));
  });

  it.each([
    ['a remark behind it', 'interface Props {\n  label?: string; // the text on the button\n}'],
    ['a remark behind it, beside another type', "interface Props extends HTMLAttributes<'a'> {\n  size?: 'S' | 'L'; // how big\n  label?: string; // the text\n}"],
    ['a comma behind it', "interface Props extends HTMLAttributes<'a'> {\n  size?: 'S' | 'L',\n  label?: string,\n}"],
  ])('T15a.2 a text goes, the choice list stays: %s', async (_, types) => {
    const source = page('<B size="L" label="Pay" />');
    await start(source, `---\n${types}\nconst { size = 'S', label = 'Buy' } = Astro.props;\n---\n<b class={size}>{label}</b>\n`);
    await reset(at(source, '<B'));
    expect(read()).toBe(page('<B size="L" />'));
  });

  it('a changed text goes from its layer, also with a remark behind the property', async () => {
    const source = page('<B title="Mine" />');
    await start(source, "---\ninterface Props {\n  title?: string; // the heading\n}\nconst { title } = Astro.props;\n---\n<p>{Astro.props.title ?? \"Hi\"}</p>\n");
    const k = `${B}:7:1~${P}`, usage = at(source, '<B');
    noteScan([{ key: k, parentKey: null, tagName: 'p', sourceLocation: { file: B, line: 7, column: 1 }, usageLocation: usage }]);
    text('Mine', k);
    await reset(usage);
    expect(read()).toBe(page('<B />'));
    expect(stored()).toEqual([]);
  });

  it('T15a.5 a layer that shows a list named elsewhere does not take it off the tag', async () => {
    const source = page('<B size="L" />');
    await start(source, "---\ntype Size = 'S' | 'L';\ninterface Props extends Base { size?: Size }\nconst { size = 'S' } = Astro.props;\n---\n<p>{Astro.props.size ?? \"S\"}</p>\n");
    const k = `${B}:6:1~${P}`, usage = at(source, '<B');
    noteScan([{ key: k, parentKey: null, tagName: 'p', sourceLocation: { file: B, line: 6, column: 1 }, usageLocation: usage }]);
    text('L', k);
    await reset(usage);
    expect(read()).toBe(source);
  });

  it('T15a.4 works with only an option changed', async () => {
    const source = page('<B label="Pay" size="L" />');
    await start(source);
    await reset(at(source, '<B'));
    expect(read()).toBe(page('<B size="L" />'));
  });

  it('nothing to take back: no undo step that restores nothing', async () => {
    const source = page('<B size="L" />');
    await start(source);
    const { result } = mount();
    await act(async () => { result.current.takeSnapshot(); await reset(at(source, '<B'), result.current.claimSnapshot()); });
    expect(read()).toBe(source);
    expect(result.current.canUndo).toBe(false);
  });

  it('T15a.5 an option without a default and one set in code stay, and do not stop the rest', async () => {
    const source = page('<B title="Hello" label={name} count={5} />');
    await start(source);
    await reset(at(source, '<B'));
    expect(read()).toBe(page('<B title="Hello" label={name} />'));
  });

  it('T15a.5 a layer that shows such an option does not take it off the tag; a choice list shown by a layer stays too', async () => {
    const component = COMPONENT.replace('<p>{Astro.props.pText ?? "A note"}</p>', '<p>{Astro.props.kind ?? "a"}</p>');
    const source = page('<B title="Hello" kind="x" count={5} />');
    await start(source, component);
    const usage = at(source, '<B');
    scan([{ usage }]); text('Hello', key(TITLE)); text('x'); // the scan stores both as changes of the layer
    await reset(usage);
    expect(read()).toBe(page('<B title="Hello" kind="x" />'));
    expect(stored()).toEqual([]);
  });

  it('the same for a component that declares nothing: its heading does not go away', async () => {
    const source = page('<B title="Hello" />');
    await start(source, '<h3>{Astro.props.title}</h3>\n');
    const k = `${B}:1:1~${P}`, usage = at(source, '<B');
    noteScan([{ key: k, parentKey: null, tagName: 'h3', sourceLocation: { file: B, line: 1, column: 1 }, usageLocation: usage }]);
    text('Hello', k);
    await reset(usage);
    expect(read()).toBe(source);
  });

  it('T15a.5 without a usage (a blog list, a card, a layout, a tag in another file) only layer changes go', async () => {
    const source = page('<B label="Pay" h2Class="text-xl italic" />');
    await start(source);
    scan([{ usage: at(source, '<B') }]); style('text-xl italic');
    await reset(null);
    expect(read()).toBe(page('<B label="Pay" />'));
    expect(stored()).toEqual([]);
  });

  it('a tag with a spread keeps its options; a component without typed options has none', async () => {
    const source = page('<B {...rest} label="Pay" h2Class="text-xl italic" />');
    await start(source);
    scan([{ usage: at(source, '<B') }]); style('text-xl italic');
    await reset(at(source, '<B'));
    expect(read()).toBe(page('<B {...rest} label="Pay" />'));
  });

  it('T15a.6 the reset of layer changes alone leaves the options', async () => {
    const source = page(CHANGED);
    await start(source);
    scan([{ usage: at(source, '<B') }]); style('text-xl italic'); text('Mine');
    await resetLocalOverrides(h.doc, localOverridesForPlacement(h.doc, B, P));
    await flushAccepted(projectId);
    expect(read()).toBe(page('<B label="Pay" count={5} wide size="L" kind="x" />'));
    expect(stored()).toEqual([]);
  });

  it('T15a.7 a tag in a list: all copies, and a value of each row stays', async () => {
    const source = page('{posts.map(post => <B label="Pay" size="L" pText={post.note} h2Class="text-xl italic" />)}');
    await start(source);
    const usage = at(source, '<B');
    scan([0, 1, 2].map(copy => ({ usage, copy })));
    for (const copy of [0, 1, 2]) { style('text-xl italic', key(H2, P, copy)); text(`Row ${copy}`, key(NOTE, P, copy)); }
    await reset(usage);
    expect(read()).toBe(page('{posts.map(post => <B size="L" pText={post.note} />)}'));
    expect(stored()).toEqual([]);
  });

  it('T15a.7 Windows line endings, attributes over several lines, and the neighbours stay as they are', async () => {
    const lines = ['<p>Hi</p>', '<B', '  label="Pay"', '  h2Class="text-xl italic"', '  size="L"', '  count={5}', '/>', '<B label="Other" count={9} />'];
    const source = page(lines.join('\n')).replace(/\n/g, '\r\n');
    await start(source, COMPONENT.replace(/\n/g, '\r\n'));
    const usage = at(source, '<B');
    scan([{ usage }, { usage: at(source, '<B', 1), placement: OTHER }]);
    style('text-xl italic'); text('Theirs', key(NOTE, OTHER));
    await reset(usage);
    expect(read()).toBe(page('<p>Hi</p>\n<B\n  size="L"\n/>\n<B label="Other" count={9} />').replace(/\n/g, '\r\n'));
    expect(stored(OTHER)).toEqual(['text Theirs']);
  });

  it('two instances on one line: the second one alone', async () => {
    const source = page('<B label="One" h2Class="a" /><B label="Two" h2Class="text-xl italic" size="L" />');
    await start(source);
    const usage = at(source, '<B', 1);
    scan([{ usage: at(source, '<B'), placement: OTHER }, { usage }]); style('text-xl italic');
    await reset(usage);
    expect(read()).toBe(page('<B label="One" h2Class="a" /><B size="L" />'));
  });

  it('a layer inside that is handed the option loses its stored text with it', async () => {
    const CARD = 'src/components/Card.astro', source = page('<B label="Pay" />');
    await start(source, "---\nimport Card from './Card.astro';\ninterface Props {\n  label?: string;\n}\nconst { label = 'Buy' } = Astro.props;\n---\n<section>\n  <Card title={Astro.props.label} />\n</section>\n",
      { [CARD]: '<h2>{Astro.props.title ?? "Title"}</h2>\n' });
    const usage = at(source, '<B'), inner = `${CARD}:1:1~${OTHER}`, root = `${B}:8:1~${P}`;
    noteScan([{ key: root, parentKey: null, tagName: 'section', sourceLocation: { file: B, line: 8, column: 1 }, usageLocation: usage },
      { key: inner, parentKey: root, tagName: 'h2', sourceLocation: { file: CARD, line: 1, column: 1 }, usageLocation: { file: B, line: 9, column: 3 } }]);
    text('Pay', inner);
    await reset(usage);
    expect(read()).toBe(page('<B />'));
    expect(h.doc.getMap('sourceText').has(inner)).toBe(false);
  });

  it('T15a.8 a refused write leaves files and stored changes, and a later scan may store them again', async () => {
    const source = page(CHANGED);
    await start(source);
    scan([{ usage: at(source, '<B') }]); style('text-xl italic'); text('Mine');
    const real = projectedSource.readProjectedSourceState;
    let reads = 0;
    // The page changes on disk between the plan and its check.
    vi.spyOn(projectedSource, 'readProjectedSourceState').mockImplementation(async (id, f, encoding) => {
      const now = await real(id, f, encoding);
      return f === INDEX && ++reads > 2 ? `${now}<!-- else -->` : now;
    });
    await expect(reset(at(source, '<B'))).rejects.toThrow();
    expect(read()).toBe(source);
    expect(stored()).toEqual(['classes text-xl italic', 'text Mine']);
    expect(stillSettling(key(H2), 'classes', true)).toBe(false);
  });

  it('T15a.8 a tag that is gone is refused; nothing nearby is touched', async () => {
    const source = page('  <p>x</p><B label="Pay" />');
    await start(source);
    await expect(reset({ file: INDEX, line: 4, column: 3 })).rejects.toThrow(/tag/i);
    expect(read()).toBe(source);
  });
});

describe('a layer change goes from the tag, or the reset says no', () => {
  type Layer = { tagName: string; line?: number; file?: string };
  /** One layer of an instance in its own small component, scanned at its place. */
  const single = async (component: string, body: string, layer: Layer, copies = 1) => {
    const source = page(body);
    await start(source, component);
    const k = `${B}:${layer.line ?? 1}:1~${P}`, usage = at(source, '<B');
    noteScan(Array.from({ length: copies }, (_, copy) => ({ key: `${k}${copy ? `#${copy}` : ''}`, parentKey: null, tagName: layer.tagName,
      sourceLocation: { file: B, line: layer.line ?? 1, column: 1 }, usageLocation: usage })));
    return { k, usage, source };
  };
  const FORMATTED = '<p>{Astro.props.pHtml ? <Fragment set:html={Astro.props.pHtml} /> : <>Hi <a href="/x">there</a></>}</p>\n';
  const TYPED = '---\ninterface Props { pHtml?: string;\n  label?: string;\n}\n---\n';

  it.each([
    ['of a plain component', FORMATTED, 1, '<B pHtml={"Yo <a href=\\"/x\\">you</a>"} />', '<B />', 1],
    ['of a typed component', TYPED + FORMATTED, 6, '<B pHtml={"Yo <a href=\\"/x\\">you</a>"} />', '<B />', 1],
    ['in a list', FORMATTED, 1, '{[1,2].map(() => <B pHtml={"Yo <b>y</b>"} />)}', '{[1,2].map(() => <B />)}', 2],
  ])('formatted text %s goes', async (_, component, line, tag, after, copies) => {
    const { k, usage } = await single(component, tag, { tagName: 'p', line }, copies);
    for (let copy = 0; copy < copies; copy++) text('Yo', `${k}${copy ? `#${copy}` : ''}`);
    await reset(usage);
    expect(read()).toBe(page(after));
    expect(stored()).toEqual([]);
  });

  it.each([['<B class="p-4" />'], ['<B class="mt-4 p-4" />']])('a class handed to the component goes: %s', async tag => {
    const { k, usage } = await single('<div class={Astro.props.class}>x</div>\n', tag, { tagName: 'div' });
    applyCommand(h.doc, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: k, classes: '', sourceLocation: { file: B, line: 1, column: 1 } });
    applyCommand(h.doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: k, classes: 'p-4' });
    await reset(usage);
    expect(read()).toBe(page('<B />'));
    expect(stored()).toEqual([]);
  });

  /** <B> places <Card>; the layer changed and reset is the Card's. */
  const nested = async (heading: string) => {
    const CARD = 'src/components/Card.astro', source = page('<B cardTitle="Mine" />');
    await start(source, "---\nimport Card from './Card.astro';\ninterface Props { cardTitle?: string;\n  label?: string;\n}\n---\n<section>\n<Card title={Astro.props.cardTitle} />\n</section>\n",
      { [CARD]: `<div>\n${heading}\n</div>\n` });
    const root = `${B}:7:1~${OTHER}`, card = `${CARD}:1:1~${P}`, title = `${CARD}:2:1~${P}`, inB = { file: B, line: 8, column: 1 };
    noteScan([{ key: root, parentKey: null, tagName: 'section', sourceLocation: { file: B, line: 7, column: 1 }, usageLocation: at(source, '<B') },
      { key: card, parentKey: root, tagName: 'div', sourceLocation: { file: CARD, line: 1, column: 1 }, usageLocation: inB },
      { key: title, parentKey: card, tagName: 'h3', sourceLocation: { file: CARD, line: 2, column: 1 }, usageLocation: inB }]);
    text('Mine', title);
    await resetAllChanges({ doc: h.doc, componentPath: CARD, placement: P, usage: null });
    await flushAccepted(projectId);
    expect(h.doc.getMap('sourceText').has(title)).toBe(false);
  };
  it('text handed on through a typed component goes, for the layer has its own', async () => {
    await nested('<h3>{Astro.props.title ?? "T"}</h3>');
    expect(read()).toBe(page('<B />'));
  });
  it('handed on to a heading that has nothing else, it stays', async () => {
    await nested('<h3>{Astro.props.title}</h3>');
    expect(read()).toBe(page('<B cardTitle="Mine" />'));
  });

  it('a picture does not take the title of a heading along', async () => {
    const { k, usage } = await single('<img src={Astro.props.imgSrc ?? "/a.jpg"} alt={Astro.props.title ?? "Card"} />\n<h3>{Astro.props.title}</h3>\n', '<B title="Hello" imgSrc="/b.jpg" />', { tagName: 'img' });
    applyCommand(h.doc, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: k, attribute: 'src', value: '/b.jpg' });
    await reset(usage);
    expect(read()).toBe(page('<B title="Hello" />'));
    expect(stored()).toHaveLength(0);
  });

  it.each([
    ['stays stored with the title a heading shows too', '', '<B title="Mine" />', [{ alt: 'Mine' }]],
    ['goes when the title is an option of the panel', "---\ninterface Props {\n  title?: string;\n}\nconst { title = 'Card' } = Astro.props;\n---\n", '<B />', []],
  ])('a changed description %s', async (_, head, after, left) => {
    const component = `${head}<img src={Astro.props.imgSrc ?? "/a.jpg"} alt={Astro.props.title ?? "Card"} />\n<h3>{Astro.props.title}</h3>\n`;
    const { k, usage, source } = await single(component, '<B title="Mine" imgSrc="/b.jpg" />', { tagName: 'img', line: head.split('\n').length });
    for (const [attribute, value] of [['src', '/b.jpg'], ['alt', 'Mine']] as const) applyCommand(h.doc, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: k, attribute, value });
    const values = () => localOverridesForPlacement(h.doc, B, P).map(o => o.value);
    await reset(usage);
    expect(read()).toBe(page(after));
    expect(values()).toEqual(left);
    expect(read()).not.toBe(source);
  });

  it('T15a.5 a value set in code that a layer shows stays, outside a list too', async () => {
    const { k, usage, source } = await single('<p>{Astro.props.pText ?? "Hi"}</p>\n', '<B pText={post.note} />', { tagName: 'p' });
    text('From the post', k);
    await reset(usage);
    expect(read()).toBe(source);
  });

  it.each([
    ['nothing stands there', '<!-- a\nb\nc\nd\n-->\n'],
    ['another layer stands there', '<hr />\n<div>\n</div>\n'],
  ])('T15a.8 the component moved since the page was drawn (%s): refused, all as it was', async (_, above) => {
    const { k, usage, source } = await single(`${above}<p>{Astro.props.pText ?? "Hi"}</p>\n`, '<B pText="Yo" />', { tagName: 'p' });
    text('Yo', k);
    await expect(reset(usage)).rejects.toThrow();
    expect(read()).toBe(source);
    expect(stored()).toEqual(['text Yo']);
    expect(stillSettling(k, 'text', true)).toBe(false);
  });
});
