/** Executable class grammar inventory. Markup/output pairs below retain parity-test bytes.
 * Frontmatter supplies deterministic fixture values; it is never evaluated by the checker.
 */
const frontmatter = "---\nconst variant = 'flex gap-4';\nconst size = 'lg';\nconst types = { primary: 'flex gap-4' };\nconst type = 'primary';\n---\n";
const fixture = (id, markup, output, requestedValue, writer, baseline, rendered = requestedValue) => ({
  id, field: 'classes', file: 'src/components/Fixture.astro', source: frontmatter + markup,
  selectedNode: { start: frontmatter.length, tagName: 'div' }, baseline, requestedValue,
  expectedCapability: { writable: true, writer, grammar: id }, expectedWrittenSource: frontmatter + output,
  expectedRendered: { classes: rendered.split(/\s+/).filter(Boolean) },
});
export const editableCatalog = [
  fixture('class-missing', '<div />', '<div class="px-12" />', 'px-12', 'literal'),
  fixture('class-literal', '<div class="px-4">x</div>\n', '<div class="px-12 flex">x</div>\n', 'px-12 flex', 'literal'),
  fixture('class-braced', "<div class={'px-4'} />", '<div class="px-12" />', 'px-12', 'literal'),
  fixture('class-list-literal', "<div class:list={['px-4']}>x</div>\n", "<div class:list={['px-12 flex']}>x</div>\n", 'px-12 flex', 'literal'),
  fixture('class-leading-concat', "<div class={'px-4 py-3 ' + variant}>x</div>\n", "<div class={'px-12 py-3 ' + variant}>x</div>\n", 'px-12 py-3 flex gap-4', 'partial-literal', 'px-4 py-3 flex gap-4'),
  fixture('class-fused-prefix', "<div class={'text-' + size}>x</div>\n", "<div class={'font-bold text-' + size}>x</div>\n", 'text-lg font-bold', 'partial-literal', 'text-lg'),
  fixture('class-leading-list', "<div class:list={['px-4 py-2', variant]}>x</div>\n", "<div class:list={['px-12 py-2', variant]}>x</div>\n", 'px-12 py-2 flex gap-4', 'partial-literal', 'px-4 py-2 flex gap-4'),
  fixture('class-plus-list', '<div class="px-4" class:list={[variant]}>x</div>\n', '<div class="px-12" class:list={[variant]}>x</div>\n', 'px-12 flex gap-4', 'partial-literal', 'px-4 flex gap-4'),
  fixture('class-instance-fallback', '<div class:list={Astro.props.buttonClass ?? [\'px-4\', types[type]]} />', '<div class:list={Astro.props.buttonClass ?? ([\'px-12\', types[type]])} />', 'px-12 flex gap-4', 'instance-fallback', 'px-4 flex gap-4'),
];
export const classRefusalFixtures = [
  ['dynamic-expression', '<div class={calculate(user)} />', 'class is a dynamic expression (class={…}) — edit it in the source file'],
  ['dynamic-expression', '<div class={`p-${size}`} />', 'class is a dynamic expression (class={…}) — edit it in the source file'],
  ['dynamic-expression', '<div class:list={[variant]} />', 'class:list has no editable leading literal — edit it in the source file'],
  ['ambiguous-source', '<div {...props} class="p-4" />', 'A spread may supply classes — edit it in the source file'],
].map(([code, markup, reason], index) => ({
  id: `class-refusal-${index}`, field: 'classes', file: 'src/components/Fixture.astro',
  source: frontmatter + markup, selectedNode: { start: frontmatter.length, tagName: 'div' },
  baseline: undefined, requestedValue: 'p-8', expectedCapability: { writable: false, code, reason },
  expectedRefusal: reason, expectedRendered: { unchanged: true },
}));
/** Documentation is a projection of executable fixture sources. */
export function generateEditableGuide() {
  return [...editableCatalog, ...classRefusalFixtures].map(f => `### ${f.id}\n\n\`\`\`astro\n${f.source}\n\`\`\`\n\n${f.expectedCapability.writable ? `Writer: ${f.expectedCapability.writer}.` : f.expectedRefusal}\n`).join('\n');
}
