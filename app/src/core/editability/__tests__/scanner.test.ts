import { expect, it } from 'vitest';
import { scanEditableSource, openingTagAttributes } from '../../../../../preview-template/src/plugins/sq-editable-scan.js';
it('ignores code strings and styles while keeping authored expression children', async () => {
  const source = `---\nconst example = '<b class={x}>bad</b>';\n---\n<style>.x::after{content:'<i />'}</style>\n<script>const x = '<u/>';</script>\n{true && <span class="p-2">🙂</span>}`;
  const scan = await scanEditableSource(source);
  expect(scan.diagnostics).toEqual([]);
  expect(scan.tags.filter(t => t.name === 'span')).toHaveLength(1);
  expect(scan.tags.some(t => ['b', 'i', 'u'].includes(t.name))).toBe(false);
  const span = scan.tags.find(t => t.name === 'span')!;
  expect(source.slice(span.start, span.end)).toBe('<span class="p-2">');
});
it('maps multibyte text before, inside and after nodes across CRLF to UTF-16', async () => {
  const source = '🙂é\r\n<div title="🙂é">你好{true && <span class="p-2">🙂</span>}</div>終🙂\r\n<img alt="é" />';
  const scan = await scanEditableSource(source);
  expect(scan.diagnostics).toEqual([]);
  expect(scan.tags.map(t => source.slice(t.start, t.end))).toEqual(['<div title="🙂é">', '<span class="p-2">', '<img alt="é" />']);
});
it('inspects authored slots of components and skips editor scenery', async () => {
  const source = '<Card><b slot="heading">Hello</b></Card><div data-sq-scenery><i /></div>';
  expect((await scanEditableSource(source)).tags.map(t => t.name)).toEqual(['Card', 'b']);
});
it('reports parse errors', async () => {
  expect((await scanEditableSource('<div class={"unterminated} />')).diagnostics.length).toBeGreaterThan(0);
});
it('keeps comments, strings and balanced braces opaque in attribute bounds', () => {
  const source = '<div title={fn({ text: ">" /* } > */ })} class="p-4" />';
  const parsed = openingTagAttributes(source);
  expect(parsed.endOffset).toBe(source.length);
  expect(parsed.attributes.map(a => source.slice(a.start,a.end))).toEqual(['title={fn({ text: ">" /* } > */ })}', 'class="p-4"']);
});
it.each([
  '/* comment */ /}/.test(value)',
  'value /* comment */ / 2',
  'value ? /* comment */ /}/.test(value) : false',
])('uses significant tokens across comments to distinguish regex and division: %s', expression => {
  const source = `<div title={${expression}} class="p-4" />`;
  const parsed = openingTagAttributes(source);
  expect(parsed.endOffset).toBe(source.length);
  expect(parsed.attributes.map(a => source.slice(a.start, a.end))).toEqual([`title={${expression}}`, 'class="p-4"']);
});
// Owner 2026-12-19: nothing could be added to a new page ("Not saved. Could not parse element tag").
// The compiler reports a <meta> inside <head> two characters late; one unread tag locked the whole page.
it('reads every tag of a new page, the <meta> tags in its <head> included', async () => {
  const source = "---\nimport '../styles/sq-variables.css';\n---\n<html lang=\"en\">\n  <head>\n    <meta charset=\"utf-8\" />\n    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n    <title>New Page</title>\n  </head>\n  <body>\n    <main></main>\n  </body>\n</html>\n";
  const scan = await scanEditableSource(source);
  expect(scan.diagnostics).toEqual([]);
  expect(scan.tags.map(t => source.slice(t.start, t.end))).toEqual(['<html lang="en">', '<head>', '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />', '<title>', '<body>', '<main>']);
});
// Owner 2026-12-19: his own site opened with every control disabled. The compiler's hint about a
// <script> with an attribute was read as a parse error and locked the whole page.
it('keeps a page editable when the compiler only gives a hint', async () => {
  const source = '<html><head><script type="application/ld+json" set:html={"{}"}></script></head><body><main class="p-4">Hi</main></body></html>\n';
  const scan = await scanEditableSource(source);
  expect(scan.diagnostics).toEqual([]);
  expect(scan.tags.some(t => source.slice(t.start, t.end) === '<main class="p-4">')).toBe(true);
});
