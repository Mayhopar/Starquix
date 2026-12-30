/** A pick in a placed component's settings: one write, one undo step, and the hand edits it hides go with it. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { MutationSnapshot } from '@/store/documentMutation';
import { currentSourceClassValue } from '../sourceClassIdentity';
import { sourceVersion } from '../sourceIdentity';

const files: Record<string, string> = {};
let rejectAfterPlan = false;
const accepted: { file: string; beforeSource: string; afterSource: string }[][] = [];
vi.mock('@/services/pendingProjectMutations', async (orig) => ({ ...(await orig<object>()), getActiveSaveProjectId: () => 'browser_p' }));
vi.mock('@/utils/localWriteScope', async (orig) => ({ ...(await orig<object>()), captureLocalWriteOrigin: () => ({ armed: true, pageFile: 'src/pages/index.astro' }) }));
vi.mock('../projectedSource', () => ({ readProjectedSourceState: async (_p: string, f: string) => files[f] ?? null,
  withProjectedSource: async (_p: string, _r: number, run: () => Promise<unknown>) => run() }));
vi.mock('../fileAcceptance', () => ({
  acceptFileChanges: async (_f: string, plan: () => Promise<typeof accepted[number]>, doc: Y.Doc, mutate: (d: Y.Doc) => void, snapshot?: MutationSnapshot) => {
    const changes = await plan(); if (rejectAfterPlan) throw new Error('Acceptance rejected'); accepted.push(changes); for (const c of changes) files[c.file] = c.afterSource;
    const staged = new Y.Doc(); Y.applyUpdate(staged, Y.encodeStateAsUpdate(doc));
    snapshot?.stage(staged); mutate(staged); Y.applyUpdate(doc, Y.encodeStateAsUpdate(staged)); staged.destroy(); return {};
  },
  finishAcceptedFiles: async () => ({}),
}));

import { acceptComponentProp } from '../propOverrideCommands';
import { localOverridesForPlacement } from '@/store/localMasterOverrides';
import { noteScan, settleOverrides, stillSettling } from '@/utils/propOverrides';
import { applyCommand } from '@/store/commands';
import { handleElementsScanned } from '@/components/Canvas/viewportMessages/scanning';
import { makeFakeCtx, makeFakeIframe } from '@/components/Canvas/viewportMessages/__tests__/fakeContext';

const BTN = 'src/components/Button.astro', PAGE = 'src/pages/index.astro', P = 'p00000000000000aa';
const ROOT = `${BTN}:5:1~${P}`, LABEL = `${BTN}:6:3~${P}`;
const loc = (file: string, line: number, column: number) => ({ file, line, column });
const usage = loc(PAGE, 1, 1);
let doc: Y.Doc;
const pick = (prop: string, value: string | boolean | null) => acceptComponentProp(doc,
  { component: BTN, usage, prop, value, overrides: localOverridesForPlacement(doc, BTN, P) });

beforeEach(() => {
  files[BTN] = `---\nconst { type = 'main' } = Astro.props;\nconst types = { main: 'bg-black', stroke: 'border' };\n---\n`
    + `<button class:list={Astro.props.buttonClass ?? (['flex', types[type]])}>\n  <span class={Astro.props.spanClass ?? "truncate"}>Go</span>\n</button>\n`;
  files[PAGE] = '<Button buttonClass="flex bg-red-500" spanClass="italic" label="Buy" />\n';
  accepted.length = 0;
  rejectAfterPlan = false;
  settleOverrides([{ key: ROOT, kind: 'classes' }, { key: LABEL, kind: 'classes' }], false);
  noteScan([
    { key: ROOT, parentKey: null, tagName: 'button', sourceLocation: loc(BTN, 5, 1), usageLocation: usage },
    { key: LABEL, parentKey: ROOT, tagName: 'span', sourceLocation: loc(BTN, 6, 3), usageLocation: usage },
  ]);
  doc = new Y.Doc();
  applyCommand(doc, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: ROOT, classes: 'flex bg-black', sourceLocation: loc(BTN, 5, 1) });
  applyCommand(doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: ROOT, classes: 'flex bg-red-500' });
  applyCommand(doc, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: LABEL, classes: 'truncate', sourceLocation: loc(BTN, 6, 3) });
  applyCommand(doc, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: LABEL, classes: 'italic' });
});

it('a pick writes the prop and drops only the hand edit it hides, in one write', async () => {
  await pick('type', 'stroke');
  expect(files[PAGE]).toBe('<Button type="stroke" spanClass="italic" label="Buy" />\n');
  expect(accepted).toHaveLength(1);
  expect(accepted[0].map(f => f.file)).toEqual([PAGE]);
  expect(localOverridesForPlacement(doc, BTN, P).map(o => o.key)).toEqual([LABEL]);
});

it('a setting no class list reads keeps every hand edit', async () => {
  await pick('label', 'Sell');
  expect(files[PAGE]).toBe('<Button buttonClass="flex bg-red-500" spanClass="italic" label="Sell" />\n');
  expect(localOverridesForPlacement(doc, BTN, P)).toHaveLength(2);
});

it('`also` writes more props of the same pick in the same write', async () => {
  await acceptComponentProp(doc, { component: BTN, usage, prop: 'label', value: 'Sell', also: { size: 'Large', spanClass: null }, overrides: [] });
  expect(files[PAGE]).toBe('<Button size="Large" buttonClass="flex bg-red-500" label="Sell" />\n');
  expect(accepted).toHaveLength(1);
});

it('booleans are written as expressions, and null removes the prop', async () => {
  await pick('wide', true);
  expect(files[PAGE]).toContain('wide={true}');
  await pick('wide', null);
  expect(files[PAGE]).not.toContain('wide');
});

for (const changedFile of [BTN, PAGE]) it(`refuses changed source: ${changedFile}`, async () => {
  const expectedSources = { component: files[BTN], page: files[PAGE] };
  files[changedFile] += '\n';
  const before = { ...files };
  await expect(acceptComponentProp(doc, { component: BTN, usage, prop: 'type', value: 'stroke',
    overrides: localOverridesForPlacement(doc, BTN, P), expectedSources })).rejects.toThrow(/changed/i);
  expect(files).toEqual(before);
  expect(accepted).toHaveLength(0);
  expect(localOverridesForPlacement(doc, BTN, P)).toHaveLength(2);
});

it('refuses a gone tag instead of finding a nearby tag', async () => {
  files[PAGE] = '  <Other />\n';
  await expect(pick('type', 'stroke')).rejects.toThrow(/tag/i);
  expect(accepted).toHaveLength(0);
});

it('clears settling markers and keeps overrides when durable acceptance rejects', async () => {
  rejectAfterPlan = true;
  const before = files[PAGE];
  await expect(pick('type', 'stroke')).rejects.toThrow('Acceptance rejected');
  expect(files[PAGE]).toBe(before);
  expect(localOverridesForPlacement(doc, BTN, P)).toHaveLength(2);
  expect(stillSettling(ROOT, 'classes', true)).toBe(false);
});

it('keeps the right tag after a multiline override removal', async () => {
  files[PAGE] = '<Button\n buttonClass="flex bg-red-500"\n spanClass="italic" label="Buy" />\n<Other />\n';
  await pick('type', 'stroke');
  expect(files[PAGE]).toContain('<Button type="stroke"');
  expect(files[PAGE]).toContain('<Other />');
  expect(files[PAGE]).not.toContain('buttonClass');
  expect(stillSettling(ROOT, 'classes', true)).toBe(true);
});

it('writes numbers as expressions', async () => {
  await acceptComponentProp(doc, { component: BTN, usage, prop: 'count', value: 3, overrides: [] });
  expect(files[PAGE]).toContain('count={3}');
});

it('drops multiple dependent class overrides from a multiline usage', async () => {
  files[BTN] = files[BTN].replace('Astro.props.spanClass ?? "truncate"', 'Astro.props.spanClass ?? types[type]');
  files[PAGE] = '<Button\n buttonClass="flex bg-red-500"\n spanClass="italic" label="Buy" />\n<Other />\n';
  await pick('type', 'stroke');
  expect(files[PAGE]).not.toMatch(/buttonClass|spanClass/);
  expect(files[PAGE]).toContain('<Button type="stroke"');
  expect(files[PAGE]).toContain('<Other />');
  expect(localOverridesForPlacement(doc, BTN, P)).toHaveLength(0);
});

it('preserves text and image edits on a class-dependent element', async () => {
  const text = new Y.Map<unknown>(); text.set('textContent', 'Buy');
  const image = new Y.Map<unknown>(); image.set('src', '/edited.svg');
  doc.getMap('sourceText').set(ROOT, text);
  doc.getMap('sourceImageAttributes').set(ROOT, image);
  await pick('type', 'stroke');
  expect(doc.getMap<Y.Map<unknown>>('sourceText').get(ROOT)?.get('textContent')).toBe('Buy');
  expect(doc.getMap<Y.Map<unknown>>('sourceImageAttributes').get(ROOT)?.get('src')).toBe('/edited.svg');
});

for (const attribute of ['type={kind}', '{...props}']) it(`refuses a setting controlled by code: ${attribute}`, async () => {
  files[PAGE] = `<Button ${attribute} />`;
  await expect(pick('type', 'stroke')).rejects.toThrow('is set in code');
  expect(accepted).toHaveLength(0);
});

for (const scanState of ['missing', 'shared'] as const) it(`refuses an affected override with a ${scanState} scan chain`, async () => {
  noteScan(scanState === 'missing' ? [] : [
    { key: ROOT, parentKey: null, tagName: 'button', sourceLocation: loc(BTN, 5, 1), usageLocation: usage },
    { key: `${BTN}:5:1~p00000000000000bb`, parentKey: null, tagName: 'button', sourceLocation: loc(BTN, 5, 1), usageLocation: usage },
  ]);
  const before = { ...files };
  await expect(pick('type', 'stroke')).rejects.toThrow();
  expect(files).toEqual(before);
  expect(accepted).toHaveLength(0);
  expect(localOverridesForPlacement(doc, BTN, P).map(o => o.key)).toEqual([ROOT, LABEL]);
  expect(stillSettling(ROOT, 'classes', true)).toBe(false);
});

it('allows a setting unrelated to classes when override scan information is missing', async () => {
  noteScan([]);
  await pick('label', 'Sell');
  expect(files[PAGE]).toBe('<Button buttonClass="flex bg-red-500" spanClass="italic" label="Sell" />\n');
  expect(localOverridesForPlacement(doc, BTN, P)).toHaveLength(2);
});


it('captures the current source owner so undo repaints the restored override after plumbing changed the component', async () => {
  const entry = doc.getMap<Y.Map<unknown>>('sourceClasses').get(ROOT)!;
  (entry.get('sourceLocation') as Y.Map<unknown>).set('sourceVersion', 'before-override-plumbing');
  const currentLocation = { ...loc(BTN, 5, 1), sourceVersion: sourceVersion(files[BTN]), sourceRevision: 2 };
  noteScan([{ key: ROOT, parentKey: null, tagName: 'button', sourceLocation: currentLocation, usageLocation: usage }]);
  const undoState = new Y.Doc();
  const snapshot: MutationSnapshot = {
    stage: staged => Y.applyUpdate(undoState, Y.encodeStateAsUpdate(staged)), commit: () => {},
  };
  await acceptComponentProp(doc, { component: BTN, usage, prop: 'type', value: 'stroke',
    overrides: localOverridesForPlacement(doc, BTN, P), expectedSources: { component: files[BTN], page: files[PAGE] } }, snapshot);
  expect(doc.getMap('sourceClasses').has(ROOT)).toBe(false);
  const restored = undoState.getMap<Y.Map<unknown>>('sourceClasses').get(ROOT)!;
  expect(restored.get('classes')).toBe('flex bg-red-500');
  expect(currentSourceClassValue(restored, { sourceLocation: currentLocation, classes: 'border' }, undoState)).toBe('flex bg-red-500');
  expect((restored.get('sourceLocation') as Y.Map<unknown>).toJSON()).toEqual(currentLocation);
  undoState.destroy();
});

/** A layer that shows an option itself (`{Astro.props.label ?? "Button"}`): the scan also stores its text as a change of the layer. */
describe('stored changes of layers that show the written option', () => {
  const CARD = 'src/components/Card.astro';
  const TEXT = `${BTN}:6:3~${P}`, NOTE = `${BTN}:7:3~${P}`, IMG = `${BTN}:8:3~${P}`;
  const rect = { top: 0, left: 0, width: 10, height: 10 };
  const text = (key: string) => (doc.getMap('sourceText').get(key) as Y.Map<unknown> | undefined)?.get('textContent');
  const image = (key: string) => (doc.getMap('sourceImageAttributes').get(key) as Y.Map<unknown> | undefined)?.toJSON();
  const el = (key: string, line: number, tagName: string, more: object = {}) =>
    ({ key, parentKey: ROOT, tagName, classes: '', sourceLocation: loc(BTN, line, 3), usageLocation: usage, rect, ...more });
  /** What the canvas is told after a scan of the page as the file now draws it. */
  const scan = (elements: object[]) => {
    const { iframe, postMessage } = makeFakeIframe();
    noteScan(elements as never);
    handleElementsScanned(makeFakeCtx({ refs: { iframe }, env: { doc } }), { elements });
    return postMessage.mock.calls.map(c => c[0] as { type: string }).filter(m => m.type === 'UPDATE_TEXT');
  };
  const shown = (label: string) => [el(TEXT, 6, 'span', { textContent: label, masterText: 'Button' }), el(NOTE, 7, 'p', { textContent: 'Mine', masterText: 'A note' })];

  beforeEach(() => {
    doc = new Y.Doc();
    settleOverrides([{ key: TEXT, kind: 'text' }, { key: IMG, kind: 'image' }], false);
    files[BTN] = '---\nconst { size = \'S\' } = Astro.props;\n---\n\n<button>\n'
      + '  <span>{Astro.props.label ?? "Button"}</span>\n  <p>{Astro.props.pText ?? "A note"}</p>\n'
      + '  <img src={Astro.props.imgSrc ?? "/a.jpg"} alt={Astro.props.caption ?? "A"} />\n</button>\n';
    files[PAGE] = '<Button pText="Mine" label="Buy" size="L" />\n';
    scan(shown('Buy'));
    expect([text(TEXT), text(NOTE)]).toEqual(['Buy', 'Mine']);
  });

  it('a reset drops the stored text with it, so the next scan leaves the default on the canvas', async () => {
    await pick('label', null);
    expect(files[PAGE]).toBe('<Button pText="Mine" size="L" />\n');
    expect(accepted).toHaveLength(1);
    expect([text(TEXT), text(NOTE)]).toEqual([undefined, 'Mine']);
    expect(scan(shown('Buy'))).toEqual([]); // a late scan of the old page
    expect(text(TEXT)).toBeUndefined();
    expect(scan(shown('Button'))).toEqual([]);
    expect(scan(shown('Buy'))).toEqual([]); // set again elsewhere: a change like any other
    expect(text(TEXT)).toBe('Buy');
  });

  it('undo has both the file and the stored change', async () => {
    const before = files[PAGE], undo = new Y.Doc();
    await acceptComponentProp(doc, { component: BTN, usage, prop: 'label', value: null, overrides: localOverridesForPlacement(doc, BTN, P) },
      { stage: staged => Y.applyUpdate(undo, Y.encodeStateAsUpdate(staged)), commit: () => {} });
    expect(accepted[0].map(f => f.beforeSource)).toEqual([before]);
    expect((undo.getMap('sourceText').get(TEXT) as Y.Map<unknown>).get('textContent')).toBe('Buy');
    undo.destroy();
  });

  it('a new value drops the old text too, and the attribute keeps its place', async () => {
    await pick('label', 'Sell');
    expect(files[PAGE]).toBe('<Button pText="Mine" label="Sell" size="L" />\n');
    expect(text(TEXT)).toBeUndefined();
    expect(scan(shown('Sell'))).toEqual([]);
  });

  it('another option leaves every stored text', async () => {
    await pick('size', null);
    expect([text(TEXT), text(NOTE)]).toEqual(['Buy', 'Mine']);
  });

  it('a refused write leaves the stored text, and a later scan may store one again', async () => {
    rejectAfterPlan = true;
    await expect(pick('label', null)).rejects.toThrow('Acceptance rejected');
    expect(text(TEXT)).toBe('Buy');
    expect(stillSettling(TEXT, 'text', true)).toBe(false);
  });

  it('an image loses only the part that shows the option', async () => {
    files[PAGE] = '<Button imgSrc="/b.jpg" caption="B" />\n';
    for (const [attribute, value] of [['src', '/b.jpg'], ['alt', 'B']] as const) applyCommand(doc, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: IMG, attribute, value });
    await pick('caption', null);
    expect(files[PAGE]).toBe('<Button imgSrc="/b.jpg" />\n');
    expect(image(IMG)).toMatchObject({ src: '/b.jpg' });
    expect(image(IMG)).not.toHaveProperty('alt');
    await pick('imgSrc', null);
    expect(image(IMG)).toBeUndefined();
  });

  it('a component inside that is handed the option: its stored text goes, that of its neighbour stays', async () => {
    const inner = (line: number) => `${CARD}:${line}:1~s00000000000000bb`;
    files[CARD] = '<h2>{Astro.props.title ?? "Title"}</h2>\n<p>{Astro.props.pText ?? "Text"}</p>\n';
    files[BTN] = '<section>\n  <Card title={Astro.props.label} pText={Astro.props.cardPText} />\n</section>\n';
    files[PAGE] = '<Button cardPText="Mine" label="Buy" />\n';
    const nested = (line: number, tagName: string, textContent: string, masterText: string) => ({ key: inner(line), parentKey: `${BTN}:1:1~${P}`, tagName, classes: '',
      textContent, masterText, sourceLocation: loc(CARD, line, 1), usageLocation: loc(BTN, 2, 3), rect });
    const page = (label: string) => [{ key: `${BTN}:1:1~${P}`, parentKey: null, tagName: 'section', classes: '', sourceLocation: loc(BTN, 1, 1), usageLocation: usage, rect },
      nested(1, 'h2', label, 'Title'), nested(2, 'p', 'Mine', 'Text')];
    scan(page('Buy'));
    expect([text(inner(1)), text(inner(2))]).toEqual(['Buy', 'Mine']);
    await pick('label', null);
    expect(files[PAGE]).toBe('<Button cardPText="Mine" />\n');
    expect([text(inner(1)), text(inner(2))]).toEqual([undefined, 'Mine']);
    expect(scan(page('Title'))).toEqual([]);
  });
});
