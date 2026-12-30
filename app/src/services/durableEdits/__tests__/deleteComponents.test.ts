import { describe, expect, it } from 'vitest';
import { mainsAt, mainsIn, planCleanup, planDeleteComponents, planRestoreComponent, type DeletePlanIO, type DeleteRequest } from '../deleteComponents';
import { mainUsageOf } from '../componentPage';
import type { DurableFileChange } from '../types';
import { withDeletedMark } from '../deletedMark';
import { astroImportPaths } from '../../../../../preview-template/src/plugins/sq-component-imports.js';
import { resolveImportPath } from '@/utils/blogBinding';
import { projectCoordinate, sourceVersion } from '@/vite-plugin/source-transform-identity';

const CARD = 'src/components/Card.astro', TAG = 'src/components/Tag.astro', BUTTON = 'src/components/Button.astro';
const A = 'src/components/A.astro', B = 'src/components/B.astro';
const LAB = 'src/component-pages/Lab.astro', LAB2 = 'src/component-pages/Lab2.astro', INDEX = 'src/pages/index.astro';

const card = '---\nconst { class: className } = Astro.props;\n---\n<p class:list={["p-1", className]}>Card</p>\n';
const tag = '---\n---\n<i>Tag</i>\n';
const index = "---\nimport Card from '../components/Card.astro';\n---\n<main><Card /></main>\n";
const MAIN = '<Card class="absolute left-[80px] top-[60px]" />';
const COPY = '<Card class="absolute left-[80px] top-[260px]" />';
const board = (frontmatter: string, ...layers: string[]) =>
  `---\n${frontmatter}---\n<div class="relative w-full min-h-screen">\n${layers.map(l => `  ${l}\n`).join('')}</div>\n`;
const importOf = (name: string, file = name) => `import ${name} from '../components/${file}.astro';\n`;
const lab = board(`${importOf('Card')}// @sq-page-name Lab\n// @sq-main Card\n`, MAIN, COPY);
const labOneMain = board(`${importOf('Card')}// @sq-page-name Lab\n// @sq-main Card\n`, MAIN);
const emptyLab = board('// @sq-page-name Lab\n');
const marked = (source: string, markup: string | null, page = LAB) => withDeletedMark(source, markup === null ? null : { page, markup });

type Files = Record<string, string>;
const memory = (files: Files): DeletePlanIO => ({
  read: async file => files[file] ?? null,
  importers: async component => Object.keys(files).filter(file => file !== component
    && [...astroImportPaths(files[file])].some(path => resolveImportPath(file, path) === component)),
});
/** What the plan writes, checked for what holds for every plan. */
async function plan(files: Files, request: DeleteRequest) {
  return checked(files, await planDeleteComponents(memory(files), request));
}
function checked(files: Files, changes: DurableFileChange[]) {
  expect(new Set(changes.map(c => c.file)).size).toBe(changes.length);
  for (const c of changes) {
    expect(c.beforeSource).toBe(files[c.file]);
    expect(c.afterSource).not.toBe(c.beforeSource);
    if (c.afterSource === null) continue;
    expect(c.identityMaps).toHaveLength(1);
    expect(c.identityMaps![0]).toMatchObject({ beforeVersion: sourceVersion(c.beforeSource!), afterVersion: sourceVersion(c.afterSource) });
  }
  return { changes, files: Object.fromEntries(changes.map(c => [c.file, c.afterSource])) };
}
const crlf = (text: string) => text.replace(/\n/g, '\r\n');

describe('planDeleteComponents', () => {
  it('unused goes', async () => {
    expect((await plan({ [CARD]: card }, { components: [CARD] })).files).toEqual({ [CARD]: null });
  });

  it('used stays, marked', async () => {
    expect((await plan({ [CARD]: card, [INDEX]: index }, { components: [CARD] })).files).toEqual({ [CARD]: marked(card, null) });
  });

  it('the board loses its main only', async () => {
    expect((await plan({ [CARD]: card, [LAB]: lab }, { components: [CARD] })).files).toEqual({
      [CARD]: '---\n// @sq-deleted {"page":"src/component-pages/Lab.astro","markup":"<Card class=\\"absolute left-[80px] top-[60px]\\" />"}\n' + card.slice(4),
      [LAB]: board(`${importOf('Card')}// @sq-page-name Lab\n`, COPY),
    });
  });

  it('last use on the board', async () => {
    expect((await plan({ [CARD]: card, [LAB]: labOneMain }, { components: [CARD] })).files).toEqual({ [CARD]: null, [LAB]: emptyLab });
  });

  it('a component used on the site leaves a board that held only its main', async () => {
    expect((await plan({ [CARD]: card, [LAB]: labOneMain, [INDEX]: index }, { components: [CARD] })).files)
      .toEqual({ [CARD]: marked(card, MAIN), [LAB]: emptyLab });
  });

  const frame = '<div data-sq-set="Button" class="absolute w-[100px]">\n    <Button variant="Version1" />\n    <Button variant="Version2" />\n    <Button variant="Version3" />\n  </div>';
  it('a set', async () => {
    const files = { [BUTTON]: tag, [LAB]: board(`${importOf('Button')}// @sq-main Button\n`, frame, '<p>Button</p>'),
      [INDEX]: `---\n${importOf('Button')}---\n<Button />\n` };
    expect((await plan(files, { components: [BUTTON] })).files).toEqual({ [BUTTON]: marked(tag, frame), [LAB]: board('', '<p>Button</p>') });
  });

  it('judged together', async () => {
    const files = { [A]: tag, [B]: "---\nimport A from './A.astro';\n---\n<b><A /></b>\n" };
    expect((await plan(files, { components: [A, B] })).files).toEqual({ [A]: null, [B]: null });
  });

  it('another name', async () => {
    const files = { [CARD]: card, [INDEX]: `---\n${importOf('Btn', 'Card')}---\n<Btn />\n` };
    expect((await plan(files, { components: [CARD] })).files).toEqual({ [CARD]: marked(card, null) });
  });

  it('a post', async () => {
    const files = { [CARD]: card, 'src/content/blog/a.mdx': "---\ntitle: A\n---\nimport Card from '../../components/Card.astro';\n\n<Card />\n" };
    expect((await plan(files, { components: [CARD] })).files).toEqual({ [CARD]: marked(card, null) });
  });

  it('a page goes', async () => {
    const files = { [CARD]: card, [TAG]: tag, [INDEX]: index,
      [LAB]: board(`${importOf('Card')}${importOf('Tag')}// @sq-main Card\n// @sq-main Tag\n`, MAIN, '<Tag />') };
    expect((await plan(files, { components: [], pages: [LAB] })).files).toEqual({ [CARD]: marked(card, MAIN), [TAG]: null, [LAB]: null });
  });

  it('already taken', async () => {
    const files = { [CARD]: card, [LAB]: board(importOf('Card'), COPY) };
    expect((await plan(files, { components: [CARD], taken: new Map([[CARD, { page: LAB, markup: MAIN }]]) })).files)
      .toEqual({ [CARD]: marked(card, MAIN) });
  });

  it('already taken: the page loses its mark line, and the import nothing else there uses', async () => {
    const taken = new Map([[CARD, { page: LAB, markup: MAIN }]]);
    const fm = `${importOf('Card')}// @sq-page-name Lab\n// @sq-main Card\n`;
    expect((await plan({ [CARD]: card, [LAB]: board(fm, COPY) }, { components: [CARD], taken })).files)
      .toEqual({ [CARD]: marked(card, MAIN), [LAB]: board(`${importOf('Card')}// @sq-page-name Lab\n`, COPY) });
    expect((await plan({ [CARD]: card, [LAB]: board(fm), [INDEX]: index }, { components: [CARD], taken })).files)
      .toEqual({ [CARD]: marked(card, MAIN), [LAB]: emptyLab });
  });

  it('a component the stored markup of another names stays imported on the page', async () => {
    const outer = '<Card class="absolute"><Tag /></Card>';
    const files = { [CARD]: card, [TAG]: tag, [INDEX]: `---\n${importOf('Card')}${importOf('Tag')}---\n<Card /><Tag />\n`,
      [LAB]: board(`${importOf('Card')}${importOf('Tag')}// @sq-main Card\n// @sq-main Tag\n`, outer) };
    expect((await plan(files, { components: [CARD] })).files)
      .toEqual({ [CARD]: marked(card, outer), [TAG]: marked(tag, '<Tag />'), [LAB]: board(importOf('Tag')) });
  });

  it('Windows line endings', async () => {
    const { files } = await plan({ [CARD]: crlf(card), [LAB]: crlf(lab) }, { components: [CARD] });
    expect(files).toEqual({ [CARD]: crlf(marked(card, MAIN)), [LAB]: crlf(board(`${importOf('Card')}// @sq-page-name Lab\n`, COPY)) });
    for (const text of Object.values(files)) expect(text).not.toMatch(/[^\r]\n/);
  });

  it('a set with Windows line endings is stored as it was written', async () => {
    const { files } = await plan({ [BUTTON]: crlf(tag), [LAB]: crlf(board(`${importOf('Button')}`, frame, '<Button />')) }, { components: [BUTTON] });
    expect(files).toEqual({ [BUTTON]: marked(crlf(tag), crlf(frame)), [LAB]: crlf(board(importOf('Button'), '<Button />')) });
  });

  it('T2.1 used only inside another deleted one that stays: both stay, marked', async () => {
    const b = "---\nimport A from './A.astro';\n---\n<b><A /></b>\n";
    const files = { [A]: tag, [B]: b, [INDEX]: `---\n${importOf('B')}---\n<B />\n` };
    for (const components of [[A, B], [B, A]]) {
      expect((await plan(files, { components })).files).toEqual({ [A]: marked(tag, null), [B]: marked(b, null) });
    }
  });

  it('T2.2 two that import only each other both go', async () => {
    const files = { [A]: "---\nimport B from './B.astro';\n---\n<B />\n", [B]: "---\nimport A from './A.astro';\n---\n<A />\n" };
    expect((await plan(files, { components: [A, B] })).files).toEqual({ [A]: null, [B]: null });
  });

  it('T2.3 a board that only imports an unused component loses the import', async () => {
    const files = { [CARD]: card, [LAB]: labOneMain, [LAB2]: board(`${importOf('Card')}// @sq-page-name Card\n`, '<p>Card</p>') };
    expect((await plan(files, { components: [CARD] })).files)
      .toEqual({ [CARD]: null, [LAB]: emptyLab, [LAB2]: board('// @sq-page-name Card\n', '<p>Card</p>') });
  });

  it.each([
    ['the frontmatter', board(`${importOf('Card')}const all = [Card];\n// @sq-main Card\n`, MAIN), board(`${importOf('Card')}const all = [Card];\n`)],
    ['an expression', board(`${importOf('Card')}// @sq-main Card\n`, MAIN, '{[Card].map(C => <C />)}'), board(importOf('Card'), '{[Card].map(C => <C />)}')],
    ['an attribute', board(`${importOf('Card')}// @sq-main Card\n`, MAIN, '<List of={Card} />'), board(importOf('Card'), '<List of={Card} />')],
  ])('T2.4 a reference in %s counts as used', async (_, before, after) => {
    expect((await plan({ [CARD]: card, [LAB]: before }, { components: [CARD] })).files).toEqual({ [CARD]: marked(card, MAIN), [LAB]: after });
  });

  it.each([
    ['a ternary', '{on ? <Card /> : <b>Off</b>}'],
    ['a list', '{[<i />, <Card />, <b />]}'],
    ['a fragment', '{on && <><Card /> text</>}'],
    ['a text for the other case', '{on ? <Card /> : "Coming soon"}'],
    ['a text in a list', '{["Intro", <Card />]}'],
    ['a variable for the other case', '{on ? <Card /> : fallback}'],
    ['a text before it', "{off ? 'Coming soon' : <Card />}"],
    ['a template text', '{on ? <Card /> : `${left} left`}'],
    ['a fallback of a guard', '{(on && <Card />) || "Coming soon"}'],
    ['a value it stands in for', '{title ?? <Card />}'],
    ['a fragment for the other case', '{on ? <Card /> : <>Coming soon</>}'],
    ['a return of its function', '{items.map((i) => { if (i.off) { return "Coming soon"; } return <Card />; })}'],
    ['a later return', '{items.map((i) => { if (i.on) return <Card />; return i.name; })}'],
    ['a call with a text', '{pick("Coming soon", () => <Card />)}'],
    ['a text in the inner expression of a fragment', '{a && <>{b ? <Card /> : "Coming soon"}</>}'],
  ])('T2.6 a main that shares %s stays on the page, and the component is marked', async (_, layer) => {
    const files = { [CARD]: card, [LAB]: board(`${importOf('Card')}// @sq-main Card\n`, layer) };
    expect((await plan(files, { components: [CARD] })).files).toEqual({ [CARD]: marked(card, null) });
  });

  it.each(['{on && <Card />}', '{items.map((item) => (\n    <Card title={item} />\n  ))}', '{on ? <Card /> : null}', '{<Card />}', '{items.map((i) => { return <Card />; })}',
    '{on ? <Card /> : ""}', '{off ? undefined : (<Card />)}', '{a ? b ? <Card /> : null : null}', '{user?.tags[0] === "a b" && (a || b) && <Card />}',
    '{items.length > 0 && items.map((i) => i.on && <Card />)}', '{Array.from({ length: 3 }, (_, i) => <Card n={i} />)}',
    '{items?.filter((i) => { return i.on; }).map(function (i) { if (!i) { return null; } return (<Card />); }).slice(0, 3)}',
    '{groups.map(({ items }) => items.map(i => <Card />))}', '{on && <><Card /></>}', '{/* a "note" */ on && <Card />}', '{[<Card />]}'])(
    'a main alone in %s goes with the whole expression', async (layer) => {
      const files = { [CARD]: card, [INDEX]: index, [LAB]: board(`${importOf('Card')}// @sq-main Card\n`, layer, '<b />') };
      expect((await plan(files, { components: [CARD] })).files).toEqual({ [CARD]: marked(card, layer), [LAB]: board('', '<b />') });
    });

  it.each([
    ['{a && <>{b && <Card />}</>}', '{b && <Card />}', '{a && <></>}'],
    ['{a && <>Text (<b /> {x}) {b && <Card />}<i /></>}', '{b && <Card />}', '{a && <>Text (<b /> {x}) <i /></>}'],
    ['{a.map((i) => { return <>{i.on ? <Card /> : null} text</>; })}', '{i.on ? <Card /> : null}', '{a.map((i) => { return <> text</>; })}'],
  ])('a main alone in an inner expression of a fragment: only that one goes from %s', async (layer, markup, rest) => {
    const files = { [CARD]: card, [INDEX]: index, [LAB]: board(`${importOf('Card')}// @sq-main Card\n`, '{on ? "Yes" : "No"}', layer) };
    expect((await plan(files, { components: [CARD] })).files)
      .toEqual({ [CARD]: marked(card, markup), [LAB]: board('', '{on ? "Yes" : "No"}', rest) });
  });

  it('T2.7 layers below the cut and in the component stay the same layers', async () => {
    const { changes } = await plan({ [CARD]: card, [LAB]: lab, [INDEX]: index }, { components: [CARD] });
    expect(changes.map(c => c.file).sort()).toEqual([LAB, CARD].sort());
    const maps = (file: string) => changes.find(c => c.file === file)!.identityMaps!;
    const at = (file: string, line: number, column: number) => projectCoordinate({ file, line, column }, maps(file));
    expect(at(LAB, 6, 1)).toMatchObject({ line: 5, column: 1 });
    expect(at(LAB, 7, 3)).toBeNull();
    expect(at(LAB, 8, 3)).toMatchObject({ line: 6, column: 3 });
    expect(at(CARD, 4, 1)).toMatchObject({ line: 5, column: 1 });
  });

  it('a blank line before the frontmatter: marked, and its layers are followed', async () => {
    const source = `\n${card}`;
    const { changes } = await plan({ [CARD]: source, [LAB]: lab }, { components: [CARD] });
    const own = changes.find(c => c.file === CARD)!;
    expect(own.afterSource).toBe(marked(source, MAIN));
    expect(projectCoordinate({ file: CARD, line: 5, column: 1 }, own.identityMaps!)).toMatchObject({ line: 6, column: 1 });
  });

  it('T2.8 a failing importers call rejects', async () => {
    const io = { ...memory({ [CARD]: card }), importers: () => Promise.reject(new Error('offline')) };
    await expect(planDeleteComponents(io, { components: [CARD] })).rejects.toThrow('offline');
  });

  it('a main inside the removed one is deleted with it', async () => {
    const outer = '<Card class="absolute"><Tag /></Card>';
    const files = { [CARD]: card, [TAG]: tag, [INDEX]: `---\n${importOf('Tag')}---\n<Tag />\n`,
      [LAB]: board(`${importOf('Card')}${importOf('Tag')}// @sq-main Card\n// @sq-main Tag\n`, outer) };
    expect((await plan(files, { components: [CARD] })).files).toEqual({ [CARD]: null, [TAG]: marked(tag, '<Tag />'), [LAB]: board('') });
  });

  it('two mains on one line leave no empty line', async () => {
    const files = { [CARD]: card, [TAG]: tag, [LAB]: board(`${importOf('Card')}${importOf('Tag')}// @sq-main Card\n// @sq-main Tag\n`, '<Card /> <Tag />', '<b />') };
    expect((await plan(files, { components: [CARD, TAG] })).files).toEqual({ [CARD]: null, [TAG]: null, [LAB]: board('', '<b />') });
  });

  it('mains on two boards: the first is taken, the other stays and counts', async () => {
    const files = { [CARD]: card, [LAB]: labOneMain, [LAB2]: labOneMain };
    expect((await plan(files, { components: [CARD] })).files).toEqual({ [CARD]: marked(card, MAIN), [LAB]: emptyLab });
  });

  it('deleting it again changes nothing, and removes it once nothing uses it', async () => {
    const own = marked(card, MAIN);
    expect((await plan({ [CARD]: own, [INDEX]: index }, { components: [CARD] })).files).toEqual({});
    expect((await plan({ [CARD]: own }, { components: [CARD] })).files).toEqual({ [CARD]: null });
  });

  it('judges by what it reads: a stale importer and a component of the same name elsewhere do not count', async () => {
    const files: Files = { [CARD]: card, [INDEX]: '<main />\n', 'src/pages/b.astro': "---\nimport Card from '../ui/Card.astro';\n---\n<Card />\n" };
    const io = { ...memory(files), importers: async () => [INDEX, 'src/pages/b.astro', 'src/pages/gone.astro'] };
    expect(await planDeleteComponents(io, { components: [CARD] })).toEqual([{ file: CARD, beforeSource: card, afterSource: null }]);
  });

  it('an import shape the plan cannot take apart keeps the file', async () => {
    const files = { [CARD]: card, [LAB]: board("import Card, { sizes } from '../components/Card.astro';\n// @sq-main Card\n", MAIN) };
    expect((await plan(files, { components: [CARD] })).files)
      .toEqual({ [CARD]: marked(card, MAIN), [LAB]: board("import Card, { sizes } from '../components/Card.astro';\n") });
  });
});

describe('T2.5 mainsIn', () => {
  const frame = '<div data-sq-set="Btn">\n    <Btn variant="A" />\n    <Btn variant="B" />\n  </div>';
  const holder = `<section>${MAIN}<Tag /></section>`;
  const source = board(`${importOf('Btn', 'Button')}${importOf('Card')}${importOf('Tag')}// @sq-main Btn\n// @sq-main Card\n// @sq-main Tag\n`,
    '<Btn />', frame, holder, COPY);
  const spanOf = (text: string, src = source) => ({ start: src.indexOf(text), end: src.indexOf(text) + text.length });
  const found = (component: string, text: string, src = source) => ({ component, main: { page: LAB, markup: text }, span: spanOf(text, src) });

  it('gives the frame of a set, whatever name the page uses, and every other main', () => {
    // The <Btn /> above the frame is a copy, although it comes first.
    expect(mainsIn(LAB, source)).toEqual([found(BUTTON, frame), found(CARD, MAIN), found(TAG, '<Tag />')]);
  });

  it('only those inside the span', () => {
    expect(mainsIn(LAB, source, spanOf(frame))).toEqual([found(BUTTON, frame)]);
    expect(mainsIn(LAB, source, spanOf('<Btn variant="A" />'))).toEqual([]);
    expect(mainsIn(LAB, source, spanOf(holder))).toEqual([found(CARD, MAIN), found(TAG, '<Tag />')]);
    expect(mainsIn(LAB, source, spanOf(COPY))).toEqual([]);
  });

  it('keeps the offsets of a file with Windows line endings', () => {
    const text = crlf(source);
    expect(mainsIn(LAB, text)[0]).toEqual(found(BUTTON, crlf(frame), text));
  });

  it('the element picked inside an expression is found, with the text that goes', () => {
    const guarded = board(`${importOf('Card')}// @sq-main Card\n`, '{on && <Card />}');
    expect(mainsIn(LAB, guarded, spanOf('<Card />', guarded))).toEqual([found(CARD, '{on && <Card />}', guarded)]);
  });

  it('nothing on a site page', () => {
    expect(mainsIn(INDEX, source)).toEqual([]);
  });

  it('those of the layer at a place, as they were written', () => {
    const text = crlf(source), line = text.slice(0, text.indexOf('<div data-sq-set')).split('\n').length;
    expect(mainsAt(text, { file: LAB, line, column: 3 })).toEqual([[BUTTON, { page: LAB, markup: crlf(frame) }]]);
    expect(mainsAt(text, { file: INDEX, line, column: 3 })).toEqual([]);
  });
});

describe('planRestoreComponent', () => {
  const frame = '<div data-sq-set="Button" class="absolute w-[100px]">\n    <Button variant="Version1" />\n    <Button variant="Version2">Hi</Button>\n    <Button variant="Version3" />\n  </div>';
  const restore = async (files: Files, component = CARD) => checked(files, await planRestoreComponent(memory(files), component));
  const apply = (files: Files, changes: Record<string, string | null>) =>
    Object.fromEntries(Object.entries({ ...files, ...changes }).filter((e): e is [string, string] => e[1] !== null));
  const afterDelete = async (files: Files, component = CARD) => apply(files, (await plan(files, { components: [component] })).files);
  const roundTrip = async (files: Files, component = CARD) => {
    const deleted = await afterDelete(files, component);
    expect(deleted).not.toEqual(files);
    return apply(deleted, (await restore(deleted, component)).files);
  };
  /** Card deleted, Lab as given. */
  const markedWith = (page: string, markup = MAIN): Files => ({ [CARD]: marked(card, markup), [LAB]: page });
  const lines = (text: string) => text.split('\n').sort();

  it.each<[string, Files, string]>([
    ['used on a site page only', { [CARD]: card, [INDEX]: index }, CARD],
    ['used on its board', { [CARD]: card, [LAB]: lab }, CARD],
    ['used on the site, its main alone on the board', { [CARD]: card, [LAB]: labOneMain, [INDEX]: index }, CARD],
    ['used on both', { [CARD]: card, [LAB]: lab, [INDEX]: index }, CARD],
    ['imported under another name', { [CARD]: card, [INDEX]: `---\n${importOf('Btn', 'Card')}---\n<Btn />\n` }, CARD],
    ['another name on its board', { [CARD]: card, [LAB]: board(`${importOf('Btn', 'Card')}// @sq-page-name Lab\n// @sq-main Btn\n`, '<Btn class="a" />', '<Btn />') }, CARD],
    ['used in a post', { [CARD]: card, 'src/content/blog/a.mdx': "---\ntitle: A\n---\nimport Card from '../../components/Card.astro';\n\n<Card />\n" }, CARD],
    ['no frontmatter of its own', { [CARD]: '<p>Card</p>\n', [LAB]: lab }, CARD],
    ['Windows line endings', { [CARD]: crlf(card), [LAB]: crlf(lab), [INDEX]: crlf(index) }, CARD],
    ['a guard around the main', { [CARD]: card, [INDEX]: index, [LAB]: board(`${importOf('Card')}// @sq-main Card\nconst on = true;\n`, '<b />', '{on && <Card />}') }, CARD],
  ])('T5.1 delete, then restore gives every byte back: %s', async (_, files, component) => {
    expect(await roundTrip(files, component)).toEqual(files);
  });

  it('T5.1 only the place of the main differs when others stood behind it', async () => {
    const files = { [CARD]: card, [INDEX]: index, [LAB]: board(`${importOf('Card')}// @sq-page-name Lab\n// @sq-main Card\n`, MAIN, '<b />') };
    const back = await roundTrip(files);
    expect(back[LAB]).toBe(board(`${importOf('Card')}// @sq-page-name Lab\n// @sq-main Card\n`, '<b />', MAIN));
    expect({ ...back, [LAB]: lines(back[LAB]) }).toEqual({ ...files, [LAB]: lines(files[LAB]) });
  });

  it.each([
    ['beside other layers', ['<b />', COPY, '<i />'], ['<b />', MAIN, COPY, '<i />']],
    ['inside a layer', ['<b />', '<section><p>{on && <Card />}</p></section>'], ['<b />', MAIN, '<section><p>{on && <Card />}</p></section>']],
    ['inside an expression', ['{list.map((item) => { const o = { item }; return <b><Card /></b>; })}'], [MAIN, '{list.map((item) => { const o = { item }; return <b><Card /></b>; })}']],
  ])('T5.2 the main comes before the first copy left: %s', async (_, layers, expected) => {
    const files = markedWith(board(importOf('Card'), ...layers));
    const { files: changed } = await restore(files);
    expect(changed).toEqual({ [CARD]: card, [LAB]: board(`${importOf('Card')}// @sq-main Card\n`, ...expected) });
    const page = changed[LAB]!;
    expect(mainUsageOf(page, 'Card')).toMatchObject({ line: page.slice(0, page.indexOf('<Card')).split('\n').length, column: 3 });
  });

  it('T5.3 the page is gone, or was no component page: only the mark goes', async () => {
    expect((await restore({ [CARD]: marked(card, MAIN) })).files).toEqual({ [CARD]: card });
    expect((await restore({ [CARD]: marked(card, MAIN, INDEX), [INDEX]: index })).files).toEqual({ [CARD]: card });
  });

  it('T5.3 the page already holds a main of it: only the mark goes', async () => {
    expect((await restore(markedWith(lab))).files).toEqual({ [CARD]: card });
    expect((await restore(markedWith(board(importOf('Card'), '<div data-sq-set="Card"><Card /></div>')))).files).toEqual({ [CARD]: card });
  });

  it('T5.4 the page uses the name for something else: a free one', async () => {
    const other = "import Card from '../ui/Card.astro';\n";
    expect((await restore(markedWith(board(`${other}// @sq-page-name Lab\n`, '<Card />'), '<Card class="a">Card<Card /></Card>'))).files).toEqual({ [CARD]: card,
      [LAB]: board(`${importOf('Card2', 'Card')}${other}// @sq-page-name Lab\n// @sq-main Card2\n`, '<Card />', '<Card2 class="a">Card<Card2 /></Card2>') });
    const files = { [BUTTON]: marked(tag, frame), [LAB]: board('const Button = 1;\n') };
    expect((await restore(files, BUTTON)).files).toEqual({ [BUTTON]: tag,
      [LAB]: board(`${importOf('Button2', 'Button')}// @sq-main Button2\nconst Button = 1;\n`, frame.replace(/<(\/?)Button/g, '<$1Button2').replace('set="Button"', 'set="Button2"')) });
  });

  it('T5.4 the page imports it under another name by now: that one', async () => {
    expect((await restore(markedWith(board(importOf('Btn', 'Card'), '<Btn />')))).files)
      .toEqual({ [CARD]: card, [LAB]: board(`${importOf('Btn', 'Card')}// @sq-main Btn\n`, MAIN.replace('Card', 'Btn'), '<Btn />') });
  });

  it.each([['LF', (t: string) => t], ['CRLF', crlf]])('T5.5 a set comes back as the same frame, %s', async (_, endings) => {
    const files = { [BUTTON]: endings(tag), [INDEX]: `---\n${importOf('Button')}---\n<Button />\n`,
      [LAB]: endings(board(`${importOf('Button')}// @sq-main Button\n`, '<p>Button</p>', frame, '<Button />')) };
    expect(await roundTrip(files, BUTTON)).toEqual(files);
  });

  it.each([
    ['a tag inside', '<Card><Tag /></Card>'],
    ['a tag in an attribute', '<Card icon={<Tag />} />'],
    ['a value', '<Card icon={Tag} />'],
    ['a tag in the markup of an attribute', '<Card icon={<p>Hello<Tag>(new)</Tag></p>} />'],
    ['a value the browser has too', '<Card icon={Image} />'],
    ['another value the browser has too', '<Card as={Text} />'],
    ['a name used for something else by now', '<Card icon={Card} />'],
  ])('T5.6 the markup names a component the page no longer imports, %s: only the mark goes', async (_, markup) => {
    const page = board(!markup.includes('{Card}') ? importOf('Card') : "import Card from '../ui/Card.astro';\n", '<Card />');
    expect((await restore(markedWith(page, markup))).files).toEqual({ [CARD]: card });
  });

  it.each([
    ['a variable', '<Card title={title} />'],
    ['a variable a browser has too', '<Card title={event.name} />'],
    ['a shorthand', '<Card {title} />'],
    ...['open', 'close', 'stop', 'find', 'print', 'name', 'document', 'as', 'of', 'get'].map(name => [`\`${name}\``, `<Card v={${name}} />`]),
    ['a cast variable', '<Card v={title as string} />'],
    ['a negated `as`', '<Card v={!as} />'],
    ['a variable in a template text', '<Card v={`a ${title} b`} />'],
    ['a variable in a branch', '<Card v={{ a: 1 ? title : 2 }} />'],
    ['a variable in a method', '<Card v={{ fn() { return title; } }} />'],
    ['a variable a method is called with', '<Card v={[1, String(title)]} />'],
    ['a variable after a pattern', "<Card v={'a'.replace(/b/g, title)} />"],
    ['a variable in a fragment', '<Card>{1 && <>Hello {title}</>}</Card>'],
    ['a variable after a typed function', '<Card v={[1].map((a: number, b: number) => b, title)} />'],
    ['a variable it compares', '<Card v={1 < title && title > 2} />'],
  ])('T5.6 the markup reads %s the page does not have, such as that of the loop it stood in: only the mark goes', async (_, markup) => {
    const inLoop = board(`${importOf('Card')}// @sq-main Card\n`, `{[1].map((title, event, open, close, stop, find, print, name, document, as, of, get) => <section>${markup}</section>)}`);
    const files = await afterDelete({ [CARD]: card, [INDEX]: index, [LAB]: inLoop });
    expect(files[CARD]).toBe(marked(card, markup));
    expect((await restore(files)).files).toEqual({ [CARD]: card });
  });

  it.each([
    "v={'a' as const}", 'v={x as any}', 'v={x as string[]}', 'v={{a:1} satisfies Foo}', "v={s.replace(/foo bar/g, '')}", 'v={import.meta.env.DEV}',
    "v={{ 'a': 1, fn() { return 1; } }}",
    'v={x! as unknown as Foo.Bar | null}', "v={x as 'big' | 'small'}", 'v={x as { size: Size; pick: (a: Foo) => Bar }}', 'v={(x as Foo).size}', 'v={x as keyof typeof sizes}',
    'v={x as Array<Item>}', 'v={x as Record<string, Array<Item>>}', 'v={new Map<string, Item>()}', 'as={as} of={of}',
    'v={list.map((item: Item, i?: number): Out => item.id + i)}', 'v={list.map(({ id, size: big = 1 }: Item) => id + big)}', 'v={async function pick(a: Foo): Bar { const b: Foo = a; return b; }}',
    'v={{ async load(a) { return a; }, get size() { return 1; }, of: 1, name: x ? 1 : 2 }}', 'v={() => { for (const one of list) { try { one(); } catch (error) { throw error; } } }}',
    "v={s.split(/<br>/g).filter(p => /^[a-z ]+$/i.test(p))}", 'v={s /* some words */ + `a ${x ?? "b c"} d`}', 'v={typeof x === "string" && !(x instanceof Date) ? Math.max(1, 2) : Number.NaN}',
    'v={structuredClone(x)} w={encodeURIComponent(new URL(s).href)} u={undefined}', 'icon={<p>Hello World{x}</p>}', 'v={x < 3 && list.length > 2}', "v={typeof window === 'undefined' ? 1 : window.innerWidth}",
    'v={list.map((item, i: number) => i)}', 'v={list.sort((a: Item, b: Item) => a.n - b.n)}', 'v={list.reduce((sum: number, i: Item) => sum + i.n, 0)}',
    'v={list.map(({ id }: Item, n: number) => n)}', 'v={{ f(a: string, b: string) { return b; } }}', 'v={list.map(([key, { a: one }]: Pair, ...rest: Item[]) => [key, one, rest])}',
    '>{list.map((item: any, i: number) => <li>{i}</li>)}</Card>',
    '>{x && (\n    <!-- Big title, is it -->\n    <p>a</p>)}</Card>', '>{x && <><!-- Big title --><p>a</p></>}</Card>',
    '>{x && <>Hello world</>}</Card>', '>{x && <><p>a</p> Hello</>}</Card>', "icon={x && <>It is {s} <b>new</b> here</>}", '><Astro.self /></Card>',
  ])('T5.6 nothing is missing, so every byte comes back: %s', async (attrs) => {
    const main = attrs.startsWith('>') ? `<Card${attrs}` : `<Card ${attrs} />`;
    const files = { [CARD]: card, [INDEX]: index,
      [LAB]: board(`${importOf('Card')}// @sq-main Card\nconst x = 1, s = '', list = [];\n${attrs.startsWith('as=') ? 'const as = 1, of = 2;\n' : ''}`, main, COPY) };
    expect(await roundTrip(files)).toEqual(files);
  });

  it('T5.6 names the page binds, the markup declares or every file knows are fine', async () => {
    const markup = '<Card n={Math.max(1, parseInt("2"))} on={typeof icons === "object" ? !icons : undefined} {...Astro.props}><Tag /><Fragment slot="a">{icons.map(({ Icon }) => <Icon />)}</Fragment></Card>';
    expect((await restore(markedWith(board(`${importOf('Tag')}const icons = [];\n`), markup))).files)
      .toEqual({ [CARD]: card, [LAB]: board(`${importOf('Card')}${importOf('Tag')}// @sq-main Card\nconst icons = [];\n`, markup) });
  });

  it('T5.7 attributes come back as they were written', async () => {
    const main = `<Card title="Q&A &amp; <b> {x} $& $1 --- 'q'" sub='say "hi"' text={\`a { "b" } <Tag \${1}\`} />`;
    for (const endings of [(t: string) => t, crlf]) {
      const files = { [CARD]: endings(card), [INDEX]: index, [LAB]: endings(board(`${importOf('Card')}// @sq-page-name Lab\n// @sq-main Card\n`, main, COPY)) };
      expect(await roundTrip(files)).toEqual(files);
    }
  });

  it('a page without one artboard: before the layer that holds the first copy, else at the end', async () => {
    const page = (...layers: string[]) => `---\n${importOf('Card')}---\n${layers.map(l => `${l}\n`).join('')}`;
    const restored = (...layers: string[]) => `---\n${importOf('Card')}// @sq-main Card\n---\n${layers.map(l => `${l}\n`).join('')}`;
    expect((await restore(markedWith(page('<b />', '<p><Card /></p>')))).files[LAB]).toBe(restored('<b />', MAIN, '<p><Card /></p>'));
    expect((await restore(markedWith(page('<b />', '<i />')))).files[LAB]).toBe(restored('<b />', '<i />', MAIN));
    expect((await restore(markedWith(page('<Card>x</Card>')))).files[LAB]).toBe(restored(MAIN, '<Card>x</Card>'));
    expect((await restore(markedWith(page('<div />')))).files[LAB]).toBe(restored('<div />', MAIN));
    expect((await restore(markedWith('<b />\n<i />'))).files[LAB]).toBe(`${restored('<b />', '<i />', MAIN)}`);
  });

  it('an artboard on one line, and one with styles beside it', async () => {
    const style = '<style>\n  p { color: red }\n</style>\n';
    expect((await restore(markedWith(`---\n---\n<div class="a"></div>\n${style}`))).files[LAB])
      .toBe(`---\n${importOf('Card')}// @sq-main Card\n---\n<div class="a">${MAIN}</div>\n${style}`);
  });

  it('the main last in the artboard lines up with the layers, not with what a loop holds', async () => {
    const layers = ['<b />', '{[1].map(() => (\n    <i />\n  ))}'];
    expect((await restore(markedWith(board('', ...layers)))).files[LAB]).toBe(board(`${importOf('Card')}// @sq-main Card\n`, ...layers, MAIN));
  });

  it('other layers stay the same layers', async () => {
    const files = await afterDelete({ [CARD]: card, [LAB]: lab, [INDEX]: index });
    const { changes } = await restore(files);
    const at = (file: string, line: number, column: number) => projectCoordinate({ file, line, column }, changes.find(c => c.file === file)!.identityMaps!);
    expect(at(LAB, 5, 1)).toMatchObject({ line: 6, column: 1 });
    expect(at(LAB, 6, 3)).toMatchObject({ line: 8, column: 3 });
    expect(at(CARD, 5, 1)).toMatchObject({ line: 4, column: 1 });
  });

  it('a component without a mark changes nothing; one without a file rejects', async () => {
    expect((await restore({ [CARD]: card, [LAB]: lab })).files).toEqual({});
    await expect(planRestoreComponent(memory({}), CARD)).rejects.toThrow();
  });
});

describe('planCleanup', () => {
  const clean = async (files: Files, paths: string[], io = memory(files)) =>
    Object.fromEntries((await planCleanup(io, paths)).map(c => [c.file, [c.beforeSource, c.afterSource]]));
  const used = (name: string, file = name) => `---\n${importOf(name, file)}---\n<${name} />\n`;

  it('T6.2 a marked file nobody imports goes; one still imported is not in the result', async () => {
    const files = { [CARD]: marked(card, MAIN), [TAG]: marked(tag, null), [INDEX]: index };
    expect(await clean(files, [CARD, TAG])).toEqual({ [TAG]: [files[TAG], null] });
  });

  it('T6.2 a component page and a deleted component that stays are users too', async () => {
    const files = { [A]: marked(used('B').replace('../components', '.'), null), [B]: marked(tag, null), [CARD]: marked(card, null),
      [INDEX]: used('A'), [LAB]: board(importOf('Card'), COPY) };
    expect(await clean(files, [A, B, CARD])).toEqual({});
  });

  it('R10 used only by a marked component that goes: goes with it, in any order', async () => {
    const files = { [A]: marked(used('B').replace('../components', '.'), null), [B]: marked(tag, null) };
    for (const paths of [[A, B], [B, A]]) expect(await clean(files, paths)).toEqual({ [A]: [files[A], null], [B]: [files[B], null] });
  });

  it('T6.2 a file unmarked meanwhile, or gone, is left alone and counts as a user', async () => {
    const files = { [A]: used('B').replace('../components', '.'), [B]: marked(tag, null) };
    expect(await clean(files, [A, B, CARD])).toEqual({});
  });

  it('T6.2 rejects when the imports cannot be read', async () => {
    const files = { [CARD]: marked(card, null) };
    await expect(planCleanup({ ...memory(files), importers: async () => { throw new Error('offline'); } }, [CARD])).rejects.toThrow('offline');
  });
});
