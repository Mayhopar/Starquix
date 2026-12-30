import { describe, it, expect, vi } from 'vitest';

// The gestures read through the projected source and accept one batch; the
// planners below are pure and never touch these.
const io = vi.hoisted(() => ({ sources: new Map<string, string>(), importers: [] as string[], accepted: [] as unknown[] }));
vi.mock('../projectedSource', () => ({ readProjectedSourceState: vi.fn(async (_project: string, file: string) => io.sources.get(file) ?? null) }));
vi.mock('../fileAcceptance', () => ({
  acceptFileChanges: vi.fn(async (_folder: string, input: unknown) => {
    // A gesture plans inside the slot: the files come from a function. An empty plan accepts nothing.
    const files = typeof input === 'function' ? await input() : input;
    if ((files as unknown[]).length) io.accepted.push(files);
    return { revision: 1, projectId: 'p' };
  }),
  finishAcceptedFiles: vi.fn(async () => ({ status: 'materialized' })),
}));
// No scan in this file: the scanned place is already the place in the source.
vi.mock('../sourceGesture', () => ({ prepareSourceGesture: () => ({ resolve: async (loc: unknown) => loc }) }));
vi.mock('@/utils/sqLocalBase', () => ({
  localFetch: vi.fn(async () => ({ ok: true, json: async () => ({ importers: io.importers }) })),
}));
import { planBindBoolean, planBindText, readComponentProperties } from '../componentProperties';
import { locationAt } from '../componentPageLayout';
import { projectCoordinate } from '@/vite-plugin/source-transform-identity';
import { planAddVariant, variantNames, variantRootNames } from '../componentSet';
import {
  readSetProperties, readSetVariants, readUsageValues, variantCollisions, nearestVariantWithValue,
  planRenameProperty, planRenamePropertyValue, planAddProperty, planRemoveProperty, planSetVariantValue,
  renamePropertyOnSet, renamePropertyValueOnSet, addPropertyOnSet, removePropertyOnSet, setVariantValueOnComponentPage,
} from '../componentSetProperties';

const PAGE = 'src/component-pages/Page1.astro';
const COMP = 'src/components/P.astro';
const plain = '---\nconst { class: className } = Astro.props;\n---\n<p class:list={["w-[100px] h-[40px]", className]}>Type here</p>\n';
const page = "---\nimport P from '../components/P.astro';\n---\n<P class=\"absolute left-[40px] top-[60px]\" />\n<p>Note</p>\n";
const rendered = { x: 40, y: 60, width: 100, height: 40 };

describe('planAddVariant', () => {
  const first = () => planAddVariant({ pageFile: PAGE, pageSource: page, componentName: 'P', componentPath: COMP, componentSource: plain, usage: { file: PAGE, line: 4, column: 1 }, rendered });

  it('keeps existing Default and Variant2 sets on their original naming scheme', () => {
    const plan = planAddVariant({ pageFile: PAGE, pageSource: page.replace('<P ', '<P variant="Variant2" '),
      componentName: 'P', componentPath: COMP, componentSource: ONE, usage: { file: PAGE, line: 4, column: 1 }, rendered });
    expect(plan.added).toBe('Variant3');
  });

  it('keeps editor-created fields and defaults when Variant is added last', () => {
    const source = plain.replace('const { class:', `// @sq-props
interface Props {
  class?: string;
  show?: boolean;
  label?: string;
}
const { label = 'Hello', show = true, class:`);
    const plan = planAddVariant({ pageFile: PAGE, pageSource: page, componentName: 'P', componentPath: COMP,
      componentSource: source, usage: { file: PAGE, line: 4, column: 1 }, rendered });
    const set = plan.files[0].afterSource!;
    expect(variantNames(set)).toEqual(['Version1', 'Version2']);
    expect(set).toContain("variant = 'Version1', label = 'Hello', show = true, class: className");
    expect(set).toContain('  show?: boolean;\n  label?: string;');
    expect(set.match(/interface Props/g)).toHaveLength(1);
  });

  it.each([false, true])('clones the complete placement with mixed bindings (existing frame %s)', framed => {
    const original = plain.replace('Type here', '<span>Welcome --- home</span>');
    const bind = (componentSource: string, planner: typeof planBindText, name: string) =>
      planner({ componentSource, componentPath: COMP, importers: [] },
        { ...locationAt(componentSource, componentSource.indexOf('<span>')), file: COMP }, name, true).files[0].afterSource!;
    const componentSource = bind(bind(original, planBindText, 'Label'), planBindBoolean, 'Show');
    const slot = '<b>My slot</b><!-- keep -->';
    const usage = `<P Label="Buy" Show={false} class="absolute left-[3px] bg-red-500">${slot}</P>`;
    const pageSource = `---\n// @sq-main P\n---\n${framed ? '<div data-sq-set="P" class="h-[72px]">' + usage + '</div>' : usage}`;
    const add = (pageSource: string, componentSource: string, needle: string) => planAddVariant({
      pageFile: PAGE, pageSource, componentName: 'P', componentPath: COMP, componentSource,
      usage: { ...locationAt(pageSource, pageSource.indexOf(needle)), file: PAGE }, rendered,
    });
    const [set, board] = add(pageSource, componentSource, usage).files;
    expect(readComponentProperties(set.afterSource!)).toEqual([
      { name: 'Label', kind: 'text', defaultValue: 'Welcome --- home' },
      { name: 'Show', kind: 'boolean', defaultValue: true },
    ]);
    expect(set.afterSource!.match(/\{Show && <span>\{Label\}<\/span>\}/g)).toHaveLength(2);
    const copy = (variant: string, dy: number) =>
      `<P variant="${variant}" Label="Buy" Show={false} class="bg-red-500 absolute left-[${framed ? 3 : 16}px] top-[${(framed ? 60 : 16) + dy}px]">${slot}</P>`;
    expect(board.afterSource).toContain(copy('Version1', 0));
    expect(board.afterSource).toContain(copy('Version2', 56));
    const next = add(board.afterSource!, set.afterSource!, copy('Version2', 56));
    expect(next.files[1].afterSource).toContain(copy('Version3', 112));
  });

  it.each(['<Panel />', '<P class={classes} />', '<P {...props} />', '<P variant="Other" />',
    '<P class:list={classes} />', '<P class="one" class="two" />'])('refuses ambiguous first placement %s', tag => {
    expect(() => planAddVariant({ pageFile: PAGE, pageSource: tag, componentName: 'P', componentPath: COMP,
      componentSource: plain, usage: { file: PAGE, line: 1, column: 1 }, rendered })).toThrow();
  });

  it('the layers there were stay the same ones: the main, what its slot holds, and the layers of the component', () => {
    const at = (source: string, needle: string, from = 0) => ({ ...locationAt(source, source.indexOf(needle, from)), file: '' });
    const component = plain.replace('Type here', '<b>Type</b>'), board = page.replace(' />', '>\n  <C /><i>x</i>\n</P>');
    const [set, frame] = planAddVariant({ pageFile: PAGE, pageSource: board, componentName: 'P', componentPath: COMP, componentSource: component, usage: { file: PAGE, line: 4, column: 1 }, rendered }).files;
    for (const [change, before, needles] of [[set, component, ['<p ', '<b>']], [frame, board, ['<P ', '<C ', '<i>', '<p>']]] as const) for (const needle of needles)
      expect(projectCoordinate(at(before, needle), change.identityMaps!), needle).toMatchObject({ line: at(change.afterSource!, needle).line, column: at(change.afterSource!, needle).column });
    const next = planAddVariant({ pageFile: PAGE, pageSource: frame.afterSource!, componentName: 'P', componentPath: COMP, componentSource: set.afterSource!,
      usage: { ...at(frame.afterSource!, '<P variant="Version1"'), file: PAGE }, rendered }).files;
    expect(projectCoordinate(at(set.afterSource!, '<b>'), next[0].identityMaps!)).toMatchObject({ line: at(next[0].afterSource!, '<b>').line });
    const second = '<P variant="Version2"';
    expect(projectCoordinate(at(frame.afterSource!, second), next[1].identityMaps!)).toMatchObject({ line: at(next[1].afterSource!, second).line });
  });

  it('keeps the main marker when building the first frame', () => {
    const marked = page.replace('---\n', '---\n// @sq-main P\n');
    const plan = planAddVariant({ pageFile: PAGE, pageSource: marked, componentName: 'P', componentPath: COMP, componentSource: plain, usage: { file: PAGE, line: 5, column: 1 }, rendered });
    expect(plan.files[1].afterSource).toBe(first().files[1].afterSource!.replace('---\n', '---\n// @sq-main P\n'));
  });

  it('makes a set from a plain main component, as Figma does', () => {
    const plan = first();
    expect(plan.added).toBe('Version2');
    expect(plan.addedUsage).toEqual({ file: PAGE, line: 6, column: 3 });
    expect(plan.files.find(f => f.file === COMP)!.afterSource).toBe([
      '---',
      '// @sq-versions',
      'interface Props {',
      "  variant?: 'Version1' | 'Version2';",
      '  class?: string;',
      '}',
      "const { variant = 'Version1', class: className } = Astro.props;",
      '---',
      `{variant === 'Version1' && <p class:list={["w-[100px] h-[40px]", className]}>Type here</p>}`,
      `{variant === 'Version2' && <p class:list={["w-[100px] h-[40px]", className]}>Type here</p>}`,
      '',
    ].join('\n'));
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe([
      '---',
      "import P from '../components/P.astro';",
      '---',
      '<div data-sq-set="P" class="w-[132px] h-[128px] absolute left-[24px] top-[44px]">',
      '  <P variant="Version1" class="absolute left-[16px] top-[16px]" />',
      '  <P variant="Version2" class="absolute left-[16px] top-[72px]" />',
      '</div>',
      '<p>Note</p>',
      '',
    ].join('\n'));
  });

  it('adds the first variant inside the section the component already sits in', () => {
    const inFrame = "---\nimport P from '../components/P.astro';\n---\n<div data-sq-set=\"P\" class=\"w-[132px] h-[72px] absolute left-[24px] top-[44px]\">\n  <P class=\"absolute left-[16px] top-[16px]\" />\n</div>\n";
    const plan = planAddVariant({ pageFile: PAGE, pageSource: inFrame, componentName: 'P', componentPath: COMP, componentSource: plain, usage: { file: PAGE, line: 5, column: 3 }, rendered: { x: 16, y: 16, width: 100, height: 40 } });
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe([
      '---', "import P from '../components/P.astro';", '---',
      '<div data-sq-set="P" class="w-[132px] h-[128px] absolute left-[24px] top-[44px]">',
      '  <P variant="Version1" class="absolute left-[16px] top-[16px]" />',
      '  <P variant="Version2" class="absolute left-[16px] top-[72px]" />',
      '</div>', '',
    ].join('\n'));
  });

  it('adds a copy of the selected variant below it and grows the frame', () => {
    const set = first();
    const componentSource = set.files.find(f => f.file === COMP)!.afterSource!;
    const pageSource = set.files.find(f => f.file === PAGE)!.afterSource!;
    const plan = planAddVariant({ pageFile: PAGE, pageSource, componentName: 'P', componentPath: COMP, componentSource,
      usage: { file: PAGE, line: 6, column: 3 }, rendered: { x: 16, y: 72, width: 100, height: 40 } });
    expect(plan.added).toBe('Version3');
    expect(plan.addedUsage).toEqual({ file: PAGE, line: 7, column: 3 });
    const after = plan.files.find(f => f.file === COMP)!.afterSource!;
    expect(variantNames(after)).toEqual(['Version1', 'Version2', 'Version3']);
    expect(after).toContain("  variant?: 'Version1' | 'Version2' | 'Version3';");
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe([
      '---',
      "import P from '../components/P.astro';",
      '---',
      '<div data-sq-set="P" class="w-[132px] h-[184px] absolute left-[24px] top-[44px]">',
      '  <P variant="Version1" class="absolute left-[16px] top-[16px]" />',
      '  <P variant="Version2" class="absolute left-[16px] top-[72px]" />',
      '  <P variant="Version3" class="absolute left-[16px] top-[128px]" />',
      '</div>',
      '<p>Note</p>',
      '',
    ].join('\n'));
  });

  it('copies the variant that was selected, edits included', () => {
    const componentSource = first().files.find(f => f.file === COMP)!.afterSource!.replace("'Version2' && <p class:list={[\"w-[100px] h-[40px]\"", "'Version2' && <p class:list={[\"w-[100px] h-[40px] bg-black\"");
    const pageSource = first().files.find(f => f.file === PAGE)!.afterSource!;
    const plan = planAddVariant({ pageFile: PAGE, pageSource, componentName: 'P', componentPath: COMP, componentSource,
      usage: { file: PAGE, line: 6, column: 3 }, rendered: { x: 16, y: 72, width: 100, height: 40 } });
    expect(plan.files.find(f => f.file === COMP)!.afterSource).toContain(`{variant === 'Version3' && <p class:list={["w-[100px] h-[40px] bg-black", className]}>Type here</p>}`);
  });

  it('refuses a component with its own props, a site page and a multi-root component', () => {
    const base = { pageFile: PAGE, pageSource: page, componentName: 'P', componentPath: COMP, usage: { file: PAGE, line: 4, column: 1 }, rendered };
    expect(() => planAddVariant({ ...base, componentSource: "---\ninterface Props { label?: string }\n---\n<p>x</p>\n" })).toThrow(/own properties/);
    expect(() => planAddVariant({ ...base, componentSource: '---\n---\n<p>a</p>\n<p>b</p>\n' })).toThrow(/one top layer/);
    expect(() => planAddVariant({ ...base, componentSource: plain, pageFile: 'src/pages/index.astro' })).toThrow();
  });
});

describe('variantRootNames', () => {
  it('names each variant by where its root layer opens', () => {
    const set = "---\ninterface Props {\n  variant?: 'Default' | 'Variant2';\n}\n---\n{variant === 'Default' && <p>a</p>}\n{variant === 'Variant2' && <p>b</p>}\n";
    expect([...variantRootNames(set)]).toEqual([['6:27', 'Default'], ['7:28', 'Variant2']]);
  });
});

// ── Variant properties (plan 2026-12-20, tasks 3.1 to 3.4) ──────────────────

const TWO = [
  '---',
  'interface Props {',
  "  style?: 'Primary' | 'Plain';",
  "  size?: 'Medium' | 'Large';",
  '  class?: string;',
  '}',
  "const { style = 'Primary', size = 'Medium', class: className } = Astro.props;",
  '---',
  '{style === \'Primary\' && size === \'Medium\' && <p class:list={["a", className]}>A</p>}',
  '{style === \'Primary\' && size === \'Large\' && <p class:list={["b", className]}>B</p>}',
  '{style === \'Plain\' && size === \'Medium\' && <p class:list={["c", className]}>C</p>}',
  '',
].join('\n');
const ONE = [
  '---',
  'interface Props {',
  "  variant?: 'Default' | 'Variant2';",
  '  class?: string;',
  '}',
  "const { variant = 'Default', class: className } = Astro.props;",
  '---',
  "{variant === 'Default' && <p class:list={[\"a\", className]}>A</p>}",
  "{variant === 'Variant2' && <p class:list={[\"b\", className]}>B</p>}",
  '',
].join('\n');
/** TWO's component page: one usage tag per variant, in a section. */
const PAGE2 = [
  '---',
  "import P from '../components/P.astro';",
  '---',
  '<div data-sq-set="P" class="w-[132px] h-[184px] absolute left-[24px] top-[44px]">',
  '  <P style="Primary" size="Medium" class="absolute left-[16px] top-[16px]" />',
  '  <P style="Primary" size="Large" class="absolute left-[16px] top-[72px]" />',
  '  <P style="Plain" size="Medium" class="absolute left-[16px] top-[128px]" />',
  '</div>',
  '',
].join('\n');
const SITE_FILE = 'src/pages/index.astro';
/** A site page that imports the set under another name. */
const SITE = "---\nimport Btn from '../components/P.astro';\n---\n<Btn style=\"Primary\" size=\"Large\" class=\"w-full\" />\n";
const setInput = () => ({ componentPath: COMP, componentSource: TWO, importers: [{ file: PAGE, source: PAGE2 }, { file: SITE_FILE, source: SITE }] });
const gestureArgs = { projectId: 'p', projectPath: '/tmp/p', componentPath: COMP };
const loadProject = () => {
  io.sources = new Map([[COMP, TWO], [PAGE, PAGE2], [SITE_FILE, SITE]]);
  io.importers = [PAGE, SITE_FILE];
  io.accepted.length = 0;
};

describe('3.1 readSetProperties and readSetVariants', () => {
  it("reads today's one prop set as one property named variant", () => {
    expect(readSetProperties(ONE)).toEqual([{ name: 'variant', values: ['Default', 'Variant2'], defaultValue: 'Default' }]);
    expect(readSetVariants(ONE).map(v => v.name)).toEqual(['Default', 'Variant2']);
  });

  it('reads two properties in file order, with their defaults', () => {
    expect(readSetProperties(TWO)).toEqual([
      { name: 'style', values: ['Primary', 'Plain'], defaultValue: 'Primary' },
      { name: 'size', values: ['Medium', 'Large'], defaultValue: 'Medium' },
    ]);
  });

  it('reads each variant by its value per property and its root', () => {
    expect(readSetVariants(TWO).map(v => v.name)).toEqual(['Primary, Medium', 'Primary, Large', 'Plain, Medium']);
    expect(readSetVariants(TWO)[1].values).toEqual({ style: 'Primary', size: 'Large' });
    expect(readSetVariants(TWO)[2].root).toEqual({ file: '', line: 11, column: 44 });
  });

  it('reads no property and no variant from a plain component', () => {
    expect(readSetProperties(plain)).toEqual([]);
    expect(readSetVariants(plain)).toEqual([]);
    expect(variantNames(plain)).toEqual([]);
  });

  it('names each variant root in a two property set', () => {
    expect([...variantRootNames(TWO).values()]).toEqual(['Primary, Medium', 'Primary, Large', 'Plain, Medium']);
  });

  it('reads a test inside a variant as markup, not as another variant', () => {
    const nested = TWO.replace('>A</p>}', ">{size === 'Large' && <b>A</b>}</p>}");
    expect(readSetVariants(nested).map(v => v.name)).toEqual(['Primary, Medium', 'Primary, Large', 'Plain, Medium']);
    expect(planRemoveProperty({ ...setInput(), componentSource: nested, importers: [] }, 'style').files[0].afterSource)
      .toContain(">{size === 'Large' && <b>A</b>}</p>}");
  });

  it('reads the values a usage tag sets, and refuses a tag that sets one in code', () => {
    const properties = readSetProperties(TWO);
    expect(readUsageValues('<P style="Plain" size="Large" class="absolute" />', properties)).toEqual({ style: 'Plain', size: 'Large' });
    expect(readUsageValues('<P class="absolute" />', properties)).toEqual({ style: 'Primary', size: 'Medium' });
    expect(readUsageValues('<P style="Plain" size={x} />', properties)).toBeNull();
    expect(readUsageValues('<P {...rest} />', properties)).toBeNull();
  });
});

describe('variantCollisions (3.3) and nearestVariantWithValue (for 3.8)', () => {
  const FOUR = [
    '---',
    'interface Props {',
    "  style?: 'Primary' | 'Plain';",
    "  size?: 'Medium' | 'Large';",
    '}',
    "const { style = 'Primary', size = 'Medium' } = Astro.props;",
    '---',
    "{style === 'Primary' && size === 'Medium' && <p>A</p>}",
    "{style === 'Primary' && size === 'Large' && <p>B</p>}",
    "{style === 'Plain' && size === 'Medium' && <p>C</p>}",
    "{style === 'Plain' && size === 'Large' && <p>D</p>}",
    '',
  ].join('\n');

  it('lists each group of variants that hold the same values, with their roots', () => {
    expect(variantCollisions(TWO)).toEqual([]);
    expect(variantCollisions(FOUR)).toEqual([]);
    const same = FOUR.replace("{style === 'Plain' && size === 'Large' && <p>D</p>}", "{style === 'Primary' && size === 'Medium' && <p>D</p>}");
    const groups = variantCollisions(same);
    expect(groups.map(g => g.map(v => `${v.name}@${v.root.line}`))).toEqual([['Primary, Medium@8', 'Primary, Medium@11']]);
  });

  it('returns the nearest variant that holds the picked value', () => {
    const two = [
      '---',
      'interface Props {',
      "  style?: 'Primary' | 'Plain';",
      "  size?: 'Medium' | 'Large';",
      '}',
      "const { style = 'Primary', size = 'Medium' } = Astro.props;",
      '---',
      "{style === 'Primary' && size === 'Medium' && <p>A</p>}",
      "{style === 'Plain' && size === 'Large' && <p>B</p>}",
      '',
    ].join('\n');
    expect(nearestVariantWithValue(two, { style: 'Primary', size: 'Medium' }, 'size', 'Large')).toEqual({ style: 'Plain', size: 'Large' });
    expect(nearestVariantWithValue(two, { style: 'Plain', size: 'Large' }, 'style', 'Primary')).toEqual({ style: 'Primary', size: 'Medium' });
    expect(nearestVariantWithValue(two, { style: 'Primary', size: 'Medium' }, 'size', 'Huge')).toBeNull();
    // Most other values kept wins: Plain/Large keeps the usage's Large.
    expect(nearestVariantWithValue(FOUR, { style: 'Primary', size: 'Large' }, 'style', 'Plain')).toEqual({ style: 'Plain', size: 'Large' });
    // Equal counts: file order decides.
    const tie = [
      '---',
      'interface Props {',
      "  style?: 'Primary' | 'Plain';",
      "  size?: 'Medium' | 'Small' | 'Huge';",
      '}',
      "const { style = 'Primary', size = 'Medium' } = Astro.props;",
      '---',
      "{style === 'Primary' && size === 'Medium' && <p>A</p>}",
      "{style === 'Plain' && size === 'Huge' && <p>B</p>}",
      "{style === 'Plain' && size === 'Small' && <p>C</p>}",
      '',
    ].join('\n');
    expect(nearestVariantWithValue(tie, { style: 'Primary', size: 'Medium' }, 'style', 'Plain')).toEqual({ style: 'Plain', size: 'Huge' });
  });
});

describe('3.2 rename a property, rename a value', () => {
  it('renames a property in the component, the component page and every importing file', () => {
    const plan = planRenameProperty(setInput(), 'style', 'tone');
    expect(plan.reason).toBeUndefined();
    expect(plan.files.map(f => f.file)).toEqual([COMP, PAGE, SITE_FILE]);
    expect(plan.files[0].afterSource).toBe(TWO.replaceAll('style', 'tone'));
    expect(plan.files[1].afterSource).toBe(PAGE2.replaceAll('<P style=', '<P tone='));
    expect(plan.files[2].afterSource).toBe(SITE.replace('<Btn style=', '<Btn tone='));
    // One undo restores every byte of every file.
    expect(plan.files.map(f => f.beforeSource)).toEqual([TWO, PAGE2, SITE]);
  });

  it('renames the second attribute in place', () => {
    const plan = planRenameProperty(setInput(), 'size', 'scale');
    expect(plan.files[1].afterSource).toBe(PAGE2.replaceAll(' size=', ' scale='));
    expect(plan.files[0].afterSource).toBe(TWO.replace('  size?:', '  scale?:').replace("size = 'Medium'", "scale = 'Medium'").replaceAll('size ===', 'scale ==='));
  });

  it('leaves a usage tag that sets the property in code or by a spread as it is', () => {
    const code = "---\nimport P from '../components/P.astro';\n---\n<P style={s} size=\"Large\" />\n<P {...rest} />\n<P size={x} style=\"Primary\" />\n";
    const plan = planRenameProperty({ ...setInput(), importers: [{ file: PAGE, source: code }] }, 'style', 'tone');
    expect(plan.files.map(f => f.file)).toEqual([COMP, PAGE]);
    expect(plan.files[1].afterSource).toBe(code.replace('<P size={x} style=', '<P size={x} tone='));
    // The first tag sets style in code, but its size is a literal: it follows the rename.
    const valuePlan = planRenamePropertyValue({ ...setInput(), importers: [{ file: PAGE, source: code }] }, 'size', 'Large', 'Huge');
    expect(valuePlan.files[1].afterSource).toBe(code.replace('size="Large"', 'size="Huge"'));
  });

  it('renames a value in the union, the default, every branch test and every usage tag holding it', () => {
    const plan = planRenamePropertyValue(setInput(), 'size', 'Medium', 'Regular');
    expect(plan.reason).toBeUndefined();
    expect(plan.files.map(f => f.file)).toEqual([COMP, PAGE]);
    expect(plan.files[0].afterSource).toBe(TWO.replaceAll("'Medium'", "'Regular'"));
    expect(plan.files[1].afterSource).toBe(PAGE2.replaceAll('size="Medium"', 'size="Regular"'));
    const large = planRenamePropertyValue(setInput(), 'size', 'Large', 'Huge');
    expect(large.files[0].afterSource).toBe(TWO.replaceAll("'Large'", "'Huge'"));
    expect(large.files[2].afterSource).toBe(SITE.replace('size="Large"', 'size="Huge"'));
  });

  it('refuses an invalid or taken name and an invalid value, with a reason and no change', () => {
    for (const name of ['has space', 'has-dash', 'class', '2big', '', 'default', 'size', 'className', 'id']) {
      const plan = planRenameProperty(setInput(), 'style', name);
      expect(plan.files).toEqual([]);
      expect(plan.reason).toEqual(expect.any(String));
    }
    expect(planRenameProperty(setInput(), 'nope', 'tone').reason).toEqual(expect.any(String));
    expect(planRenameProperty(setInput(), 'style', 'style')).toEqual({ files: [] });
    for (const value of ["Lar'ge", 'Lar"ge', 'Lar\nge', 'a\\b', 'a&b', 'a{b}', '', '  ']) {
      const plan = planRenamePropertyValue(setInput(), 'size', 'Large', value);
      expect(plan.files).toEqual([]);
      expect(plan.reason).toEqual(expect.any(String));
    }
    expect(planRenamePropertyValue(setInput(), 'size', 'Large', 'Medium').reason).toEqual(expect.any(String));
    expect(planRenamePropertyValue(setInput(), 'size', 'Huge', 'Huger').reason).toEqual(expect.any(String));
  });

  it('is ONE accepted batch per gesture, and a refusal accepts nothing', async () => {
    loadProject();
    expect(await renamePropertyOnSet(gestureArgs, 'style', 'tone')).toEqual({ ok: true });
    expect(io.accepted).toHaveLength(1);
    expect((io.accepted[0] as Array<{ file: string }>).map(f => f.file)).toEqual([COMP, PAGE, SITE_FILE]);
    expect(await renamePropertyOnSet(gestureArgs, 'style', 'not a name')).toEqual({ ok: false, reason: expect.any(String) });
    expect(io.accepted).toHaveLength(1);
    expect(await renamePropertyValueOnSet(gestureArgs, 'size', 'Large', 'Huge')).toEqual({ ok: true });
    expect(io.accepted).toHaveLength(2);
  });
});

describe('3.3 add a property, remove a property', () => {
  const WITH_THEME = [
    '---',
    'interface Props {',
    "  style?: 'Primary' | 'Plain';",
    "  size?: 'Medium' | 'Large';",
    "  theme?: 'Light';",
    '  class?: string;',
    '}',
    "const { style = 'Primary', size = 'Medium', theme = 'Light', class: className } = Astro.props;",
    '---',
    '{style === \'Primary\' && size === \'Medium\' && theme === \'Light\' && <p class:list={["a", className]}>A</p>}',
    '{style === \'Primary\' && size === \'Large\' && theme === \'Light\' && <p class:list={["b", className]}>B</p>}',
    '{style === \'Plain\' && size === \'Medium\' && theme === \'Light\' && <p class:list={["c", className]}>C</p>}',
    '',
  ].join('\n');

  it('adds a typed prop with one value, its default and its test in every branch; usage tags stay', () => {
    const plan = planAddProperty(setInput(), 'theme', 'Light');
    expect(plan.reason).toBeUndefined();
    expect(plan.files).toEqual([{ file: COMP, beforeSource: TWO, afterSource: WITH_THEME }]);
    expect(readSetProperties(WITH_THEME).map(p => p.name)).toEqual(['style', 'size', 'theme']);
  });

  it('removes it again: the file returns to its bytes', () => {
    const plan = planRemoveProperty({ ...setInput(), componentSource: WITH_THEME }, 'theme');
    expect(plan.files).toEqual([{ file: COMP, beforeSource: WITH_THEME, afterSource: TWO }]);
  });

  it('removes a property from every file and keeps every variant, listing the ones that collide', () => {
    const plan = planRemoveProperty(setInput(), 'size');
    expect(plan.files.map(f => f.file)).toEqual([COMP, PAGE, SITE_FILE]);
    const component = plan.files[0].afterSource!;
    expect(component).toBe([
      '---',
      'interface Props {',
      "  style?: 'Primary' | 'Plain';",
      '  class?: string;',
      '}',
      "const { style = 'Primary', class: className } = Astro.props;",
      '---',
      '{style === \'Primary\' && <p class:list={["a", className]}>A</p>}',
      '{style === \'Primary\' && <p class:list={["b", className]}>B</p>}',
      '{style === \'Plain\' && <p class:list={["c", className]}>C</p>}',
      '',
    ].join('\n'));
    expect(plan.files[1].afterSource).toBe(PAGE2.replace(/ size="\w+"/g, ''));
    expect(plan.files[2].afterSource).toBe(SITE.replace(' size="Large"', ''));
    expect(variantCollisions(component).map(g => g.map(v => v.root.line))).toEqual([[8, 9]]);
  });

  it('removes the first property of the Astro.props line', () => {
    const plan = planRemoveProperty({ ...setInput(), importers: [] }, 'style');
    expect(plan.files[0].afterSource).toContain("const { size = 'Medium', class: className } = Astro.props;");
    expect(plan.files[0].afterSource).toContain('{size === \'Medium\' && <p class:list={["a", className]}>A</p>}');
  });

  it('leaves a usage tag that sets the property in code as it is', () => {
    const code = "---\nimport P from '../components/P.astro';\n---\n<P style=\"Plain\" size={x} />\n";
    expect(planRemoveProperty({ ...setInput(), importers: [{ file: PAGE, source: code }] }, 'size').files.map(f => f.file)).toEqual([COMP]);
  });

  it('refuses an invalid or taken name, an invalid value and the last property, with a reason and no change', () => {
    for (const name of ['class', 'style', 'size', 'has space', 'className', 'default', '']) {
      const plan = planAddProperty(setInput(), name, 'Light');
      expect(plan.files).toEqual([]);
      expect(plan.reason).toEqual(expect.any(String));
    }
    for (const value of ["it's", '', 'a\nb']) expect(planAddProperty(setInput(), 'theme', value).reason).toEqual(expect.any(String));
    expect(planRemoveProperty({ ...setInput(), componentSource: ONE }, 'variant').reason).toEqual(expect.any(String));
    expect(planRemoveProperty(setInput(), 'nope').reason).toEqual(expect.any(String));
  });

  it('is ONE accepted batch per gesture', async () => {
    loadProject();
    expect(await addPropertyOnSet(gestureArgs, 'theme', 'Light')).toEqual({ ok: true });
    expect(io.accepted).toEqual([[{ file: COMP, beforeSource: TWO, afterSource: WITH_THEME, identityMaps: [expect.anything()] }]]);
    expect(await removePropertyOnSet(gestureArgs, 'size')).toEqual({ ok: true });
    expect((io.accepted[1] as Array<{ file: string }>).map(f => f.file)).toEqual([COMP, PAGE, SITE_FILE]);
  });
});

describe('3.4 change one variant value, add a variant to a set with several properties', () => {
  const plainMedium = { file: PAGE, line: 7, column: 3 };
  const primaryLarge = { file: PAGE, line: 6, column: 3 };
  const input = (usage = plainMedium) => ({ ...setInput(), pageFile: PAGE, usage });

  it('moves one variant from size Medium to Large: its branch and its usage tag change, Medium stays in use', () => {
    const plan = planSetVariantValue(input(), 'size', 'Large');
    expect(plan.reason).toBeUndefined();
    // Primary/Medium still tests Medium, so the union and the default keep it.
    expect(plan.files).toEqual([
      { file: COMP, beforeSource: TWO, afterSource: TWO.replace("{style === 'Plain' && size === 'Medium'", "{style === 'Plain' && size === 'Large'") },
      { file: PAGE, beforeSource: PAGE2, afterSource: PAGE2.replace('<P style="Plain" size="Medium"', '<P style="Plain" size="Large"') },
    ]);
  });

  it('a placed copy on a site page follows its variant, and the unused old value leaves the union', () => {
    const plan = planSetVariantValue(input(primaryLarge), 'size', 'Huge');
    expect(plan.files.map(f => f.file)).toEqual([COMP, PAGE, SITE_FILE]);
    expect(plan.files[0].afterSource).toBe(TWO
      .replace("size?: 'Medium' | 'Large';", "size?: 'Medium' | 'Huge';")
      .replace("{style === 'Primary' && size === 'Large'", "{style === 'Primary' && size === 'Huge'"));
    expect(plan.files[1].afterSource).toBe(PAGE2.replace('<P style="Primary" size="Large"', '<P style="Primary" size="Huge"'));
    expect(plan.files[2].afterSource).toBe(SITE.replace('size="Large"', 'size="Huge"'));
  });

  it('leaves copies of a combination another variant still holds', () => {
    const twice = TWO.replace('>C</p>}\n', '>C</p>}\n{style === \'Primary\' && size === \'Large\' && <p class:list={["d", className]}>D</p>}\n');
    const plan = planSetVariantValue({ ...input(primaryLarge), componentSource: twice }, 'size', 'Huge');
    expect(plan.files.map(f => f.file)).toEqual([COMP, PAGE]);
    expect(plan.files[0].afterSource).toBe(twice
      .replace("size?: 'Medium' | 'Large';", "size?: 'Medium' | 'Large' | 'Huge';")
      .replace("{style === 'Primary' && size === 'Large' && <p class:list={[\"b\"", "{style === 'Primary' && size === 'Huge' && <p class:list={[\"b\""));
    expect(plan.files[1].afterSource).toBe(PAGE2.replace('<P style="Primary" size="Large"', '<P style="Primary" size="Huge"'));
  });

  it('leaves a copy that sets a property in code or by a spread', () => {
    const code = "---\nimport P from '../components/P.astro';\n---\n<P style=\"Primary\" size={s} />\n<P {...rest} />\n<P style={t} size=\"Large\" />\n<P style=\"Primary\" size=\"Large\" />\n";
    const plan = planSetVariantValue({ ...input(primaryLarge), importers: [{ file: PAGE, source: PAGE2 }, { file: SITE_FILE, source: code }] }, 'size', 'Huge');
    expect(plan.files[2].afterSource).toBe(code.replace('<P style="Primary" size="Large" />', '<P style="Primary" size="Huge" />'));
  });

  it('moves the default with the variant when its old value leaves', () => {
    const page1 = "---\nimport P from '../components/P.astro';\n---\n<P variant=\"Default\" class=\"absolute\" />\n<P variant=\"Variant2\" class=\"absolute\" />\n";
    const site = "---\nimport P from '../components/P.astro';\n---\n<P />\n<P variant=\"Variant2\" />\n";
    const plan = planSetVariantValue({ componentPath: COMP, componentSource: ONE, importers: [{ file: PAGE, source: page1 }, { file: SITE_FILE, source: site }],
      pageFile: PAGE, usage: { file: PAGE, line: 4, column: 1 } }, 'variant', 'Main');
    expect(plan.files[0].afterSource).toBe(ONE.replaceAll("'Default'", "'Main'"));
    expect(readSetProperties(plan.files[0].afterSource!)).toEqual([{ name: 'variant', values: ['Main', 'Variant2'], defaultValue: 'Main' }]);
    expect(plan.files[1].afterSource).toBe(page1.replace('variant="Default"', 'variant="Main"'));
    // The copy that took the default gets the new value written out.
    expect(plan.files[2].afterSource).toBe(site.replace('<P />', '<P variant="Main" />'));
  });

  it('adds a typed new value to the union', () => {
    const plan = planSetVariantValue(input(), 'size', 'Huge');
    expect(plan.files[0].afterSource).toBe(TWO
      .replace("size?: 'Medium' | 'Large';", "size?: 'Medium' | 'Large' | 'Huge';")
      .replace("{style === 'Plain' && size === 'Medium'", "{style === 'Plain' && size === 'Huge'"));
  });

  it('writes nothing for the same value, and a reason for an unknown property, a bad value or a tag in code', () => {
    expect(planSetVariantValue(input(), 'size', 'Medium')).toEqual({ files: [] });
    expect(planSetVariantValue(input(), 'nope', 'Large')).toEqual({ files: [], reason: expect.any(String) });
    expect(planSetVariantValue(input(), 'size', "it's")).toEqual({ files: [], reason: expect.any(String) });
    const code = PAGE2.replace('<P style="Plain" size="Medium"', '<P style="Plain" size={s}');
    expect(planSetVariantValue({ ...input(), importers: [{ file: PAGE, source: code }] }, 'size', 'Large')).toEqual({ files: [], reason: expect.any(String) });
  });

  it('Variant copies the selected variant with a new value in the first property', () => {
    const plan = planAddVariant({ pageFile: PAGE, pageSource: PAGE2, componentName: 'P', componentPath: COMP, componentSource: TWO,
      usage: plainMedium, rendered: { x: 16, y: 128, width: 100, height: 40 } });
    expect(plan.added).toBe('Variant2');
    expect(plan.files.find(f => f.file === COMP)!.afterSource).toBe(TWO
      .replace("style?: 'Primary' | 'Plain';", "style?: 'Primary' | 'Plain' | 'Variant2';")
      .replace('>C</p>}\n', '>C</p>}\n{style === \'Variant2\' && size === \'Medium\' && <p class:list={["c", className]}>C</p>}\n'));
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe(PAGE2
      .replace('h-[184px]', 'h-[240px]')
      .replace('top-[128px]" />\n', 'top-[128px]" />\n  <P style="Variant2" size="Medium" class="absolute left-[16px] top-[184px]" />\n'));
  });

  it('is ONE accepted batch', async () => {
    loadProject();
    expect(await setVariantValueOnComponentPage({ ...gestureArgs, pageFile: PAGE, usage: plainMedium }, 'size', 'Large')).toEqual({ ok: true });
    expect((io.accepted as Array<Array<{ file: string }>>).map(batch => batch.map(f => f.file))).toEqual([[COMP, PAGE]]);
  });
});
