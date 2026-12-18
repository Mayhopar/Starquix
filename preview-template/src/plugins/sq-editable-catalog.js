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
/** Field-level negative fixtures: the field's own control locks, and the CLI/
 *  agent checker reports the same reason, without evaluating any expression. */
export const fieldRefusalFixtures = [
  { id: 'media-dynamic-src', field: 'src', file: 'src/components/Fixture.astro',
    source: "---\nconst user = {};\nconst lookup = (u) => '/a.png';\n---\n<img src={lookup(user)} alt=\"A\" />",
    selectedNode: { start: 0, tagName: 'img' }, baseline: undefined, requestedValue: '/b.png',
    expectedCapability: { writable: false, code: 'dynamic-expression' }, expectedRefusal: 'src is a dynamic expression — edit it in the Source tab.', expectedRendered: { unchanged: true } },
  { id: 'media-dynamic-alt', field: 'alt', file: 'src/components/Fixture.astro',
    source: "---\nconst altText = 'A';\n---\n<img src='/a.png' alt={altText} />",
    selectedNode: { start: 0, tagName: 'img' }, baseline: undefined, requestedValue: 'Portrait',
    expectedCapability: { writable: false, code: 'dynamic-expression' }, expectedRefusal: 'alt is a dynamic expression — edit it in the Source tab.', expectedRendered: { unchanged: true } },
  { id: 'link-dynamic', field: 'href', file: 'src/components/Fixture.astro',
    source: "---\nconst route = '/about';\n---\n<a href={route}>About</a>",
    selectedNode: { start: 0, tagName: 'a' }, baseline: undefined, requestedValue: '/team',
    expectedCapability: { writable: false, code: 'dynamic-expression' }, expectedRefusal: 'href is a dynamic expression — edit it in the Source tab.', expectedRendered: { unchanged: true } },
  { id: 'text-dynamic', field: 'text', file: 'src/components/Fixture.astro',
    source: "---\nconst label = 'Hello';\n---\n<p>{label}</p>",
    selectedNode: { start: 0, tagName: 'p' }, baseline: undefined, requestedValue: 'New',
    expectedCapability: { writable: false, code: 'dynamic-expression' }, expectedRefusal: 'text is a dynamic expression ({…}) — edit it in the Source tab', expectedRendered: { unchanged: true } },
];

/** Field fixtures exercise the existing source/prop writers, with no expression evaluation. */
const fieldFixture = (id, field, source, requestedValue, output, writer = 'literal') => ({
  id, field, file: 'src/components/Fixture.astro', source,
  selectedNode: { start: 0, tagName: /^<([\w]+)/.exec(source)[1] }, requestedValue,
  expectedCapability: { writable: true, writer, grammar: id }, expectedWrittenSource: output,
  expectedRendered: { [field]: requestedValue },
});
export const fieldCatalog = [
  fieldFixture('variable-control', 'variable:--ink', '<p class="text-[var(--ink)]">Text</p>', 'text-[var(--accent)]', '<p class="text-[var(--accent)]">Text</p>', 'variable'),
  fieldFixture('text-literal', 'text', '<p>Hello</p>', 'Welcome', '<p>Welcome</p>'),
  fieldFixture('text-inline', 'text', '<p>Hello <strong>there</strong></p>', 'Hello <strong>friend</strong>', '<p>Hello <strong>friend</strong></p>'),
  fieldFixture('text-instance-fallback', 'text', '<p>{Astro.props.label ?? "Button"}</p>', 'Next', '<p>{Astro.props.label ?? "Next"}</p>', 'instance-fallback'),
  fieldFixture('media-literal', 'src', '<img src="/a.png" alt="A" />', '/b.png', '<img src="/b.png" alt="A" />'),
  fieldFixture('media-literal', 'alt', '<img src={lookup(user)} alt="A" />', 'Portrait', '<img src={lookup(user)} alt="Portrait" />'),
  fieldFixture('media-instance-fallback', 'src', '<img src={Astro.props.src ?? "/a.png"} />', '/b.png', '<img src={Astro.props.src ?? "/b.png"} />', 'instance-fallback'),
  fieldFixture('link-literal', 'href', '<a href="/about">About</a>', '/team', '<a href="/team">About</a>'),
  fieldFixture('component-prop', 'prop:count', '<Button count={2} wide={false} />', 3, '<Button count={3} wide={false} />', 'component-prop'),
];

/** A conditional authored node: its presence is a guard, never a reason to lock
 *  styling the existing node (the fieldCatalog sources all start with '<'). */
export const conditionalFixtures = [
  { id: 'conditional-icon', field: 'classes', file: 'src/components/Fixture.astro', source: '{true && <svg class="w-4" />}',
    selectedNode: { start: 8, tagName: 'svg' }, requestedValue: 'w-6',
    expectedCapability: { writable: true, writer: 'literal', grammar: 'conditional-icon' },
    expectedWrittenSource: '{true && <svg class="w-6" />}', expectedRendered: { classes: 'w-6' } },
];

/** Supporting files a fixture needs to execute — the guide and Electron suite
 *  import the same bytes, never a hand-rolled copy in the test. */
const fixtureDependencies = {
  'prop:count': {
    'src/components/Button.astro': "---\ninterface Props {\n  count?: 2 | 3;\n  wide?: boolean;\n}\nconst { count = 2 } = Astro.props;\n---\n<button>{Astro.props.count ?? 2}</button>",
  },
};

/** Public executable inputs: guide and Electron tests consume the same bytes. */
export const editableFixtures = [...editableCatalog, ...fieldCatalog, ...conditionalFixtures, ...classRefusalFixtures, ...fieldRefusalFixtures].map(f => {
  const id = f.id === 'media-literal' ? `${f.id}-${f.field}` : f.id;
  let source = f.source, expectedSource = f.expectedWrittenSource ?? null;
  // Supply runtime dependencies without asking the analyzer to evaluate anything.
  const prefix = f.field === 'prop:count' ? "---\nimport Button from './Button.astro';\n---\n" : '';
  if (f.field === 'alt') {
    source = source.replace('src={lookup(user)}', 'src="/a.png"');
    if (expectedSource !== null) expectedSource = expectedSource.replace('src={lookup(user)}', 'src="/a.png"');
  }
  if (id.startsWith('class-refusal-')) {
    const declarations = "const user = {};\nconst props = {};\nconst calculate = () => 'p-4';\n";
    source = source.replace('---\n', '---\n' + declarations);
  }
  source = prefix + source;
  expectedSource = expectedSource === null ? null : prefix + expectedSource;
  const nodeOffset = source.indexOf('<', source.startsWith('---') ? source.indexOf('---', 3) + 3 : 0);
  const selector = f.field === 'prop:count' ? 'button' : f.selectedNode.tagName;
  const attribute = f.field === 'classes' || f.field.startsWith('variable:') ? 'class' : ['src', 'alt', 'href'].includes(f.field) ? f.field : undefined;
  const value = String(f.requestedValue);
  return { id, source, field: f.field, nodeOffset, baseline: f.baseline, value, expectedSource,
    ...(f.expectedCapability.writable ? {} : { expectedReason: f.expectedCapability.code, expectedRefusal: f.expectedRefusal }),
    rendered: expectedSource === null ? [] : [{ selector, ...(attribute ? { attribute } : {}), value: f.id === 'text-inline' ? 'Hello friend' : value }],
    ...(fixtureDependencies[f.field] ? { dependencies: fixtureDependencies[f.field] } : {}),
  };
});
export function renderEditableGuide() {
  return '# Editable Astro formats\n\nGenerated from executable editor fixtures. Never make one file per variant. Keep one component source and typed props with defaults.\n\nAfter writing Astro files, run `starquix check <changed .astro files>`. Fix reported unsupported authored markup in the same turn. The checker reports unsupported fields; it does not undo external writes. Partial class edits need the observed rendered baseline and must preserve every dynamic token.\n\n' + editableFixtures.map(f =>
    `### ${f.id}\n\n\`\`\`astro\n${f.source}\n\`\`\`\n\n${f.expectedSource === null ? `Unsupported ${f.field}: ${f.expectedReason}. Edit this field in source.` : `Editable field: ${f.field}. Example requested value: ${JSON.stringify(f.value)}.`}\n`
  ).join('\n');
}
export const generateEditableGuide = renderEditableGuide;
