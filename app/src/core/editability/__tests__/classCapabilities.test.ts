import { describe, expect, it } from 'vitest';
import { analyzeTag } from '../../../../../preview-template/src/plugins/sq-editable-capabilities.js';
import { replaceOrAddClassAttribute } from '../../../../../preview-template/src/plugins/sq-class-ownership.js';
describe('class ownership', () => {
  it.each([
    ['<div class="p-4" />', 'literal'],
    ["<div class:list={['p-4', tone]} />", 'partial-literal'],
    ["<div class={'p-4 ' + tone} />", 'partial-literal'],
  ])('%s has an explicit writer', async (source, writer) => {
    const result = await analyzeTag(0, { file: 'src/components/X.astro', source, baseClasses: 'p-4 text-red-500' });
    expect(result.fields.classes).toMatchObject({ writable: true, writer });
  });
  it('refuses arbitrary code at the actual writer boundary', async () => {
    const source = '<div class={calculate(user)} />';
    expect((await analyzeTag(0, { file: 'X.astro', source })).fields.classes).toMatchObject({ writable: false, code: 'dynamic-expression' });
    expect(() => replaceOrAddClassAttribute(source, 'X.astro', 'p-8')).toThrow('class is a dynamic expression');
  });
});

import { checkEditableFiles, fieldReason } from '../../../../../preview-template/src/plugins/sq-editable-capabilities.js';
import { editableCatalog, classRefusalFixtures } from '../../../../../preview-template/src/plugins/sq-editable-catalog.js';
import { scanEditableSource } from '../../../../../preview-template/src/plugins/sq-editable-scan.js';
it.each([...editableCatalog, ...classRefusalFixtures])('$id catalog capability and source round trip', async fixture => {
  const result = await analyzeTag(fixture.selectedNode.start, { file: fixture.file, source: fixture.source, baseClasses: fixture.baseline });
  expect(result.fields.classes).toMatchObject(fixture.expectedCapability);
  expect(fieldReason(result.fields.classes!)).toBe(fixture.expectedRefusal ?? null);
  const tag = (await scanEditableSource(fixture.source)).tags.find(t => t.start === fixture.selectedNode.start)!;
  const write = () => fixture.source.slice(0, tag.start) + replaceOrAddClassAttribute(fixture.source.slice(tag.start, tag.end), fixture.file, fixture.requestedValue, fixture.baseline) + fixture.source.slice(tag.end);
  if (fixture.expectedRefusal) expect(write).toThrow(fixture.expectedRefusal);
  else expect(write()).toBe(fixture.expectedWrittenSource);
});
it('requires a rendered baseline at write time but checks partial source shapes without one', async () => {
  const source = "<div class={'p-4 ' + tone} />";
  expect((await analyzeTag(0, { file: 'X.astro', source })).fields.classes).toMatchObject({ writable: false, code: 'missing-baseline' });
  expect(() => replaceOrAddClassAttribute(source, 'X.astro', 'p-8')).toThrow('Reload the preview');
  expect(await checkEditableFiles([{ file: 'X.astro', source }])).toEqual([]);
});
it('does not select class-like strings in unrelated attribute values', async () => {
  const source = `<div title='class="p-4"' class={calculate(user)} />`;
  expect((await analyzeTag(0, { file: 'X.astro', source })).fields.classes).toMatchObject({ writable: false, code: 'dynamic-expression' });
  expect(() => replaceOrAddClassAttribute(source, 'X.astro', 'p-8')).toThrow('dynamic expression');
  expect(replaceOrAddClassAttribute(`<div title='class="p-4"' class="p-2" />`, 'X.astro', 'p-8')).toBe(`<div title='class="p-4"' class="p-8" />`);
});
it.each([`<div className='p-4' />`, '<div class={`p-4`} />', '<div class:list="p-4" />', "<div class:list={'p-4'} />", '<div class={Astro.props.rootClass ?? "p-4"} />'])('retains existing literal and fallback support: %s', async source => {
  expect((await analyzeTag(0, { file: 'X.astro', source })).fields.classes).toMatchObject({ writable: true });
  expect(replaceOrAddClassAttribute(source, 'X.astro', 'p-8')).toContain('p-8');
});
it('rejects dropping a dynamic token with real writer evidence', () => {
  expect(() => replaceOrAddClassAttribute("<div class={'p-4 ' + tone} />", 'X.astro', 'p-8', 'p-4 text-red-500')).toThrow('text-red-500 is produced by a dynamic part');
});
it('never treats class-shaped text nested inside class code as a literal owner', () => {
  expect(() => replaceOrAddClassAttribute(`<div class={calculate('class="p-4"')} />`, 'X.astro', 'p-8')).toThrow('dynamic expression');
});
it('preserves regular-expression and division tails supported by the existing writer', () => {
  for (const tail of ['/}/.test(value)', 'width / 2']) {
    const source = `<div class={'p-4 ' + ${tail}} />`;
    expect(replaceOrAddClassAttribute(source, 'X.astro', 'p-8 dynamic', 'p-4 dynamic')).toBe(`<div class={'p-8 ' + ${tail}} />`);
  }
});
it('returns full-source UTF-16 attribute spans and diagnostics', async () => {
  const source = '🙂\r\n<div class="p-4" />';
  const capability = (await analyzeTag(source.indexOf('<div'), { file: 'X.astro', source })).fields.classes!;
  expect(capability.writable).toBe(true);
  if (capability.writable) expect(capability.spans.map(s => source.slice(s.start, s.end))).toEqual(['class="p-4"']);
  expect(await checkEditableFiles([{ file: 'X.astro', source: '🙂\r\n<div class={calculate(user)} />' }])).toMatchObject([{ file: 'X.astro', line: 2, column: 1, field: 'classes', code: 'dynamic-expression' }]);
});
it.each(['class=p-4', 'class', 'className=p-4', 'className', 'class:list=p-4', 'class:list'])('refuses a present unsupported owner instead of treating %s as absent', async attribute => {
  const source = `<div ${attribute} />`;
  expect((await analyzeTag(0, { file: 'X.astro', source })).fields.classes).toMatchObject({ writable: false, code: 'dynamic-expression' });
  expect(await checkEditableFiles([{ file: 'X.astro', source }])).toMatchObject([{ field: 'classes', code: 'dynamic-expression' }]);
  expect(() => replaceOrAddClassAttribute(source, 'X.astro', 'p-8')).toThrow('unsupported class attribute');
});
it.each(['/* comment */ ', '// comment\n', '/* first */ /* second */ '])('preserves a supported class with a regex after comments: %s', async comment => {
  const source = `<div title={${comment}/}/.test(value)} class="p-4" />`;
  expect((await analyzeTag(0, { file: 'X.astro', source })).fields.classes).toMatchObject({ writable: true, writer: 'literal' });
  expect(await checkEditableFiles([{ file: 'X.astro', source }])).toEqual([]);
  expect(replaceOrAddClassAttribute(source, 'X.astro', 'p-8')).toBe(source.replace('class="p-4"', 'class="p-8"'));
});
