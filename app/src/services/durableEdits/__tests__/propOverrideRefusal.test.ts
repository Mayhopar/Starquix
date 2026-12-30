/**
 * Issue #7 investigation (results-L2 b#0 / j#0, L4 j#1, L3 ghost#0): an element
 * edit the files cannot carry — no source position, one tag rendering several
 * copies, a text a prop cannot express — showed on the canvas, was written
 * nowhere (a console.warn only) and was gone on reload. It is refused where the
 * edit is accepted, so the caller's existing toast + revert runs.
 */
import 'fake-indexeddb/auto';
import { act, renderHook } from '@testing-library/react';
import * as Y from 'yjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { setLocalExpectedRoute, setLocalPageFile, _resetLocalPageSyncForTests } from '@/utils/localPageSync';
import { captureLocalWriteOrigin } from '@/utils/localWriteScope';
import { noteScan } from '@/utils/propOverrides';
import { setActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { useSourceImageSync } from '@/hooks/useSourceImageSync';
import { HYDRATE_ORIGIN } from '@/store/sourceOverrideEntries';
import { capturePropOverride, dropPropOverrides, preparePropOverrides } from '../propOverrideCommands';
import { SourcePreparationRefused } from '../commandReceipts';

const PAGE = 'src/pages/index.astro', CARD = 'src/components/Card.astro';
const loc = (file: string, line: number, column: number) => ({ file, line, column });
// The probe's shape: text read from a destructured prop (`{title}`), placed by the page.
const H3 = loc(CARD, 4, 1);
const card = (key: string) => ({ key, parentKey: null, tagName: 'h3', sourceLocation: H3, usageLocation: loc(PAGE, 1, 1) });

let projectId: string, runtime: ReturnType<typeof projectFsRuntime>;
beforeEach(async () => {
  await db.delete(); await db.open();
  projectId = `prop-refusal-${crypto.randomUUID()}`;
  runtime = projectFsRuntime(projectId, {
    [CARD]: '---\nconst { title } = Astro.props;\n---\n<h3>{title}</h3>\n', [PAGE]: '<Card title="a" />\n' });
  setLocalPageFile(PAGE); setLocalExpectedRoute('/'); setActiveSaveProjectId(projectId);
});
afterEach(() => { runtime.close(); noteScan([]); setActiveSaveProjectId(null); _resetLocalPageSyncForTests(); });

const capture = (key: string, at = H3, kind: 'class' | 'text' = 'class') =>
  capturePropOverride(key, at, captureLocalWriteOrigin(), kind);
const prepare = (target: ReturnType<typeof capturePropOverride>, value = 'p-4') =>
  preparePropOverrides(projectId, 0, [{ target: target!, value, key: 'k' }]);
async function expectRefused(pending: Promise<unknown>, reason: string) {
  const error = await pending.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(SourcePreparationRefused);
  expect((error as Error).message).toBe(reason);
}

it('an element with no source position (Not editable) is refused', async () => {
  await expectRefused(prepare(capturePropOverride('dynamic:h1:1@x', undefined, captureLocalWriteOrigin())),
    'not editable — open in code');
});

it('one tag rendering several copies (a loop) is refused', async () => {
  noteScan([card('c#0'), card('c#1')]);
  await expectRefused(prepare(capture('c#1')), 'it comes from Card.astro — edit it there');
});

it('a text a prop cannot express is refused with the planner’s reason', async () => {
  noteScan([card('c')]);
  await expectRefused(prepare(capture('c', H3, 'text'), 'New'), 'text with expressions — edit it in its component');
});

it('a writable instance edit still plans its page prop; a same-file element is a direct write', async () => {
  noteScan([card('c')]);
  expect((await prepare(capture('c')))?.kind).toBe('file-batch');
  expect(capture('p', loc(PAGE, 1, 1))).toBeNull();
  // A batch action often carries no location: a source KEY still has a position (resolved later), so it is not refused.
  expect(capturePropOverride(`${PAGE}:1:1`, undefined, captureLocalWriteOrigin())).toBeNull();
});

/** Reset on real files: two copies of the card's `<h3>`, drawn by the tag at `usage`. */
const PLUMBED = '<h3 class={Astro.props.h3Class ?? "p-1"}>{Astro.props.h3Text ?? "Hi"}</h3>\n';
const copies = (usage: ReturnType<typeof loc>, parentKey: string | null = null) => ['', '#1'].map(n =>
  ({ ...card(`${CARD}:1:1~p00000000000000aa${n}`), parentKey, sourceLocation: loc(CARD, 1, 1), usageLocation: usage }));
const start = (files: Record<string, string>) => { runtime.close(); runtime = projectFsRuntime(projectId, files); };
/** The full entries a Reset passes (LocalMasterOverride). */
const drop = (scan: ReturnType<typeof copies>) => dropPropOverrides(scan.flatMap(({ key, sourceLocation }) =>
  [{ key, kind: 'classes' as const, sourceLocation, value: 'p-4' }, { key, kind: 'text' as const, sourceLocation, value: 'New' }]));

it('dropping accepts the shared tag that setting refuses', async () => {
  start({ [CARD]: PLUMBED, [PAGE]: '{[1, 2].map(() => <Card h3Class="p-4" h3Text="New" />)}\n' });
  const scan = copies(loc(PAGE, 1, 19));
  noteScan(scan);
  await expectRefused(prepare(capture(scan[0].key, loc(CARD, 1, 1))), 'it comes from Card.astro — edit it there');
  await drop(scan);
  expect(runtime.read(PAGE)).toBe('{[1, 2].map(() => <Card />)}\n');
  expect(runtime.read(CARD)).toBe(PLUMBED);
});

it.each([['LF', '\n'], ['CRLF', '\r\n']])('a list tag over several lines loses its values, the lines after it stay (%s)', async (_name, eol) => {
  const page = (attrs: string[]) => ['---', "import Card from '../components/Card.astro';", '---', '<main>', '  {[1, 2].map(() => (', '    <Card',
    ...attrs.map(a => `      ${a}`), '    />', '  ))}', '  <p>After</p>', '</main>', ''].join(eol);
  start({ [CARD]: PLUMBED.replace(/\n/g, eol), [PAGE]: page(['title="a"', 'h3Class="p-4"', 'h3Text="New"', 'wide']) });
  const scan = copies(loc(PAGE, 6, 5));
  noteScan(scan);
  await drop(scan);
  expect(runtime.read(PAGE)).toBe(page(['title="a"', 'wide']));
});

it('a list inside a section that hands the value on: the value goes off the page tag', async () => {
  const SECTION = 'src/components/Section.astro';
  const section = '<section>{[1, 2].map(() => <Card h3Class={Astro.props.cardH3Class} h3Text={Astro.props.cardH3Text} />)}</section>\n';
  start({ [CARD]: PLUMBED, [SECTION]: section, [PAGE]: '<Section cardH3Class="p-4" cardH3Text="New" title="a" />\n' });
  const outer = { ...card('s'), tagName: 'section', sourceLocation: loc(SECTION, 1, 1) };
  const scan = copies(loc(SECTION, 1, 28), 's');
  noteScan([outer, ...scan]);
  await drop(scan);
  expect(runtime.read(PAGE)).toBe('<Section title="a" />\n');
  expect(runtime.read(SECTION)).toBe(section);
});

it('dropping where the scan cannot prove the chain changes no file', async () => {
  const page = '<Card h3Class="p-4" h3Text="New" />\n';
  start({ [CARD]: PLUMBED, [PAGE]: page });
  const scan = copies(loc('src/pages/other.astro', 1, 1)); // placed by a page that is not the one on screen
  noteScan(scan);
  expect(await drop(scan)).toEqual([]);
  expect(runtime.read(PAGE)).toBe(page);
  expect(runtime.read(CARD)).toBe(PLUMBED);
});

/** What the list passes per row is the page's own code, not a change the editor wrote. */
it.each([
  ['row data', '{post.title}'], ['a template', '{`No. ${post.id}`}'], ['a bare template', '`No.${post.id}`'], ['a fallback', '{post.title ?? "None"}'],
])('Reset in a list keeps %s on the tag and drops the plain value beside it', async (_name, value) => {
  const page = (style: string) => `{posts.map((post) => <Card${style} h3Text=${value} />)}\n`;
  start({ [CARD]: PLUMBED, [PAGE]: page(' h3Class="p-4"') });
  const scan = copies(loc(PAGE, 1, 22));
  noteScan(scan);
  await drop(scan);
  expect(runtime.read(PAGE)).toBe(page(''));
  expect(runtime.read(CARD)).toBe(PLUMBED);
});

it('Reset in a list drops a text the editor had to write as a string in braces', async () => {
  start({ [CARD]: PLUMBED, [PAGE]: '{posts.map((post) => <Card h3Text={"Say \\"hi\\" & {go}"} post={post} />)}\n' });
  const scan = copies(loc(PAGE, 1, 22));
  noteScan(scan);
  await drop(scan);
  expect(runtime.read(PAGE)).toBe('{posts.map((post) => <Card post={post} />)}\n');
});

it('Reset in a list keeps the image each row passes', async () => {
  const image = '<img src={Astro.props.imgSrc ?? "/a.jpg"} alt={Astro.props.imgAlt ?? "A"} />\n';
  start({ [CARD]: image, [PAGE]: '{posts.map((post) => <Card imgSrc={post.cover} imgAlt="B" />)}\n' });
  const scan = copies(loc(PAGE, 1, 22)).map(e => ({ ...e, tagName: 'img' }));
  noteScan(scan);
  await dropPropOverrides(scan.map(({ key, sourceLocation }) => ({ key, kind: 'image' as const, sourceLocation, value: { src: '/c.jpg', alt: 'B' } })));
  expect(runtime.read(PAGE)).toBe('{posts.map((post) => <Card imgSrc={post.cover} />)}\n');
});

it('a list of sections that hand row data on keeps it on the page tag', async () => {
  const SECTION = 'src/components/Section.astro';
  const section = '<section><Card h3Class={Astro.props.cardH3Class} h3Text={Astro.props.cardH3Text} /></section>\n';
  start({ [CARD]: PLUMBED, [SECTION]: section, [PAGE]: '{posts.map((post) => <Section cardH3Class="p-4" cardH3Text={post.title} />)}\n' });
  const outer = ['s', 's#1'].map(key => ({ ...card(key), tagName: 'section', sourceLocation: loc(SECTION, 1, 1), usageLocation: loc(PAGE, 1, 22) }));
  const scan = copies(loc(SECTION, 1, 10)).map((e, i) => ({ ...e, parentKey: outer[i].key }));
  noteScan([...outer, ...scan]);
  await drop(scan);
  expect(runtime.read(PAGE)).toBe('{posts.map((post) => <Section cardH3Text={post.title} />)}\n');
  expect(runtime.read(SECTION)).toBe(section);
});

/** Push and ↻: a description nobody changed, or that another layer shows, is not the picture's to take along. */
it.each<[string, string, Record<string, string>]>([
  ['nobody changed', '<img src={Astro.props.imgSrc ?? "/a.jpg"} alt={Astro.props.title ?? "A"} />\n', { src: '/b.jpg' }],
  ['the heading shows too', '<img src={Astro.props.imgSrc ?? "/a.jpg"} alt={Astro.props.title ?? "A"} />\n<h3>{Astro.props.title}</h3>\n', { src: '/b.jpg', alt: 'Hello' }],
])('a picture leaves the tag alone, without the title %s', async (_name, component, value) => {
  start({ [CARD]: component, [PAGE]: '<Card imgSrc="/b.jpg" title="Hello" />\n' });
  const [{ key, sourceLocation }] = copies(loc(PAGE, 1, 1));
  noteScan([{ ...card(key), tagName: 'img', sourceLocation, usageLocation: loc(PAGE, 1, 1) }]);
  await dropPropOverrides([{ key, kind: 'image', sourceLocation, value }]);
  expect(runtime.read(PAGE)).toBe('<Card title="Hello" />\n');
});

/** The undo step carries its files (store/durableDispatch.ts): the picture sync paints, and guesses nothing off a tag. */
it('an undo that removes a stored picture writes no file of its own', async () => {
  const page = '<Card imgSrc="/own.jpg" imgAlt="Own" />\n';
  start({ [CARD]: '<img src={Astro.props.imgSrc ?? "/a.jpg"} alt={Astro.props.imgAlt ?? "A"} />\n', [PAGE]: page });
  const own = { ...card(`${CARD}:1:1~p00000000000000bb`), tagName: 'img', sourceLocation: loc(CARD, 1, 1) };
  noteScan([own]);
  const doc = new Y.Doc();
  let undoing = false;
  const hook = renderHook(() => useSourceImageSync(doc, () => undoing, projectId));
  const pictures = doc.getMap('sourceImageAttributes');
  act(() => doc.transact(() => { pictures.set(own.key, new Y.Map([['src', '/own.jpg']])); }, HYDRATE_ORIGIN));
  undoing = true;
  act(() => doc.transact(() => { pictures.delete(own.key); }));
  await new Promise(done => setTimeout(done, 50));
  expect(await db.durableEdits.count()).toBe(0);
  expect(runtime.read(PAGE)).toBe(page);
  hook.unmount(); doc.destroy();
});
