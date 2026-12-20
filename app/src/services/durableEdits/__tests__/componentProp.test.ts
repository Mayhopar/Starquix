/** A pick in a placed component's settings: one write, one undo step, and the hand edits it hides go with it. */
import { beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { MutationSnapshot } from '@/store/documentMutation';
import { currentSourceClassValue } from '../sourceClassIdentity';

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
  const currentLocation = { ...loc(BTN, 5, 1), sourceVersion: 'with-override-plumbing', sourceRevision: 2 };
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
