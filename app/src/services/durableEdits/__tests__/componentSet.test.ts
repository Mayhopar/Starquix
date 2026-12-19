import { describe, it, expect } from 'vitest';
import { planAddVariant, variantNames, variantRootNames } from '../componentSet';

const PAGE = 'src/component-pages/Page1.astro';
const COMP = 'src/components/P.astro';
const plain = '---\nconst { class: className } = Astro.props;\n---\n<p class:list={["w-[100px] h-[40px]", className]}>Type here</p>\n';
const page = "---\nimport P from '../components/P.astro';\n---\n<P class=\"absolute left-[40px] top-[60px]\" />\n<p>Note</p>\n";
const rendered = { x: 40, y: 60, width: 100, height: 40 };

describe('planAddVariant', () => {
  const first = () => planAddVariant({ pageFile: PAGE, pageSource: page, componentName: 'P', componentPath: COMP, componentSource: plain, usage: { file: PAGE, line: 4, column: 1 }, rendered });

  it('makes a set from a plain main component, as Figma does', () => {
    const plan = first();
    expect(plan.added).toBe('Variant2');
    expect(plan.files.find(f => f.file === COMP)!.afterSource).toBe([
      '---',
      'interface Props {',
      "  variant?: 'Default' | 'Variant2';",
      '  class?: string;',
      '}',
      "const { variant = 'Default', class: className } = Astro.props;",
      '---',
      `{variant === 'Default' && <p class:list={["w-[100px] h-[40px]", className]}>Type here</p>}`,
      `{variant === 'Variant2' && <p class:list={["w-[100px] h-[40px]", className]}>Type here</p>}`,
      '',
    ].join('\n'));
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe([
      '---',
      "import P from '../components/P.astro';",
      '---',
      '<div data-sq-set="P" class="w-[132px] h-[128px] absolute left-[24px] top-[44px]">',
      '  <P variant="Default" class="absolute left-[16px] top-[16px]" />',
      '  <P variant="Variant2" class="absolute left-[16px] top-[72px]" />',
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
      '  <P variant="Default" class="absolute left-[16px] top-[16px]" />',
      '  <P variant="Variant2" class="absolute left-[16px] top-[72px]" />',
      '</div>', '',
    ].join('\n'));
  });

  it('adds a copy of the selected variant below it and grows the frame', () => {
    const set = first();
    const componentSource = set.files.find(f => f.file === COMP)!.afterSource!;
    const pageSource = set.files.find(f => f.file === PAGE)!.afterSource!;
    const plan = planAddVariant({ pageFile: PAGE, pageSource, componentName: 'P', componentPath: COMP, componentSource,
      usage: { file: PAGE, line: 6, column: 3 }, rendered: { x: 16, y: 72, width: 100, height: 40 } });
    expect(plan.added).toBe('Variant3');
    const after = plan.files.find(f => f.file === COMP)!.afterSource!;
    expect(variantNames(after)).toEqual(['Default', 'Variant2', 'Variant3']);
    expect(after).toContain("  variant?: 'Default' | 'Variant2' | 'Variant3';");
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe([
      '---',
      "import P from '../components/P.astro';",
      '---',
      '<div data-sq-set="P" class="w-[132px] h-[184px] absolute left-[24px] top-[44px]">',
      '  <P variant="Default" class="absolute left-[16px] top-[16px]" />',
      '  <P variant="Variant2" class="absolute left-[16px] top-[72px]" />',
      '  <P variant="Variant3" class="absolute left-[16px] top-[128px]" />',
      '</div>',
      '<p>Note</p>',
      '',
    ].join('\n'));
  });

  it('copies the variant that was selected, edits included', () => {
    const componentSource = first().files.find(f => f.file === COMP)!.afterSource!.replace("'Variant2' && <p class:list={[\"w-[100px] h-[40px]\"", "'Variant2' && <p class:list={[\"w-[100px] h-[40px] bg-black\"");
    const pageSource = first().files.find(f => f.file === PAGE)!.afterSource!;
    const plan = planAddVariant({ pageFile: PAGE, pageSource, componentName: 'P', componentPath: COMP, componentSource,
      usage: { file: PAGE, line: 6, column: 3 }, rendered: { x: 16, y: 72, width: 100, height: 40 } });
    expect(plan.files.find(f => f.file === COMP)!.afterSource).toContain(`{variant === 'Variant3' && <p class:list={["w-[100px] h-[40px] bg-black", className]}>Type here</p>}`);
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
