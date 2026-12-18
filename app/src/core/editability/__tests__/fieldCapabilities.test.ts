import { expect, it } from 'vitest';
import { analyzeTag } from '../../../../../preview-template/src/plugins/sq-editable-capabilities.js';
const analyze = (source: string, start = 0) => analyzeTag(start, { file: 'src/components/X.astro', source });
it('allows literal alt while dynamic src is locked', async () => {
  const { fields } = await analyze('<img src={lookup(user)} alt="Portrait" />');
  expect(fields.alt).toMatchObject({ writable: true });
  expect(fields.src).toMatchObject({ writable: false, code: 'dynamic-expression' });
});
it('does not infer structural permission from a writable class', async () => {
  const source = '{items.map(item => <div class="p-4">{item.name}</div>)}';
  const result = await analyze(source, source.indexOf('<div'));
  expect(result.fields.classes).toMatchObject({ writable: true });
  // Whole-expression wrap/move stay available (the writer widens the loop as
  // one unit); per-instance delete/duplicate/replace stay locked.
  expect(result.operations.insert).toMatchObject({ writable: true });
  expect(result.operations.move).toMatchObject({ writable: true });
  for (const op of ['delete', 'duplicate', 'replace'] as const) expect(result.operations[op]).toMatchObject({ writable: false, code: 'loop-structure' });
});
it('allows classes on conditional authored icons', async () => {
  const source = '{show && <svg class="w-4" />}';
  expect((await analyze(source, source.indexOf('<svg'))).fields.classes).toMatchObject({ writable: true });
});
it.each(['<p>Hello</p>', '<p>Hello <strong>there</strong></p>', '<p>{Astro.props.label ?? "Button"}</p>'])('preserves supported text: %s', async source => {
  expect((await analyze(source)).fields.text).toMatchObject({ writable: true });
});
it('locks props separately and preserves typed literals', async () => {
  const fields = (await analyze('<Button size="s" count={2} wide={false} title={compute()} />')).fields;
  for (const name of ['size','count','wide']) expect(fields[`prop:${name}`]).toMatchObject({ writable: true });
  expect(fields['prop:title']).toMatchObject({ writable: false });
});
it('locks ambiguous attribute spreads', async () => {
  expect((await analyze('<img {...props} alt="A" />')).fields.alt).toMatchObject({ writable: false, code: 'ambiguous-source' });
});
it('rejects stale node offsets without granting independent fields', async () => {
  const result = await analyze('<p>Hello</p>', 2);
  expect(Object.values(result.fields).every(c => !c.writable)).toBe(true);
});

import { fieldCatalog } from '../../../../../preview-template/src/plugins/sq-editable-catalog.js';
import { updateClassAttribute, updateTextContent, updateImageAttribute, updateAttribute } from '@/vite-plugin/ast-updater';
import { setTagProp } from '@/utils/propOverrides';
it.each(fieldCatalog)('$id $field writer round trip', async fixture => {
  const { fields } = await analyze(fixture.source);
  expect(fields[fixture.field]).toMatchObject(fixture.expectedCapability);
  const loc = { file: fixture.file, line: 1, column: 1 };
  const after = fixture.field.startsWith('variable:') ? await updateClassAttribute(fixture.source, fixture.file, loc, String(fixture.requestedValue))
    : fixture.field === 'text' ? await updateTextContent(fixture.source, fixture.file, loc, String(fixture.requestedValue))
    : fixture.field.startsWith('prop:') ? await setTagProp(fixture.source, loc, fixture.field.slice(5), fixture.requestedValue)
    : fixture.field === 'href' ? await updateAttribute(fixture.source, fixture.file, loc, 'href', String(fixture.requestedValue))
    : await updateImageAttribute(fixture.source, fixture.file, loc, fixture.field as 'src' | 'alt', String(fixture.requestedValue));
  expect(after).toBe(fixture.expectedWrittenSource);
});
it('locates component tags and authored children across Unicode and CRLF', async () => {
  const source = '<div>🌍</div>\r\n<Button count={2}><span>Hi</span></Button>';
  expect((await analyze(source, source.indexOf('<Button'))).fields['prop:count']).toMatchObject({ writable: true });
  expect((await analyze(source, source.indexOf('<span'))).fields.text).toMatchObject({ writable: true });
});
it('traverses the positionless html wrapper with Unicode and CRLF', async () => {
  const source = '<html>\r\n<head><title>世界</title></head>\r\n<body><p>Привет</p></body></html>';
  expect((await analyze(source, source.indexOf('<p>'))).fields.text).toMatchObject({ writable: true });
});

import { instanceOverrideCapability } from '@/utils/propOverrides';
it('keeps instance class overrides available over a dynamic master without unlocking master writes', async () => {
  const source = '<div class={types[type]}>Text</div>';
  expect((await analyze(source)).fields.classes).toMatchObject({ writable: false });
  expect(instanceOverrideCapability(source, { file: 'Card.astro', line: 1, column: 1 }, 'class')).toMatchObject({ writable: true, writer: 'instance-fallback' });
});
it('does not claim component prop expression fallbacks are editable settings', async () => {
  expect((await analyze('<Button size={Astro.props.size ?? "s"} />')).fields['prop:size']).toMatchObject({ writable: false });
});
