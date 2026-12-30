import { describe, expect, it } from 'vitest';
import { isMainAt } from '../deleteComponents';
import { COMPONENT_PAGES_DIR, componentPageScaffold, mainUsageOf, isComponentPageFile, planMakeComponentFromSource } from '../componentPage';
import { locationAt } from '../componentPageLayout';
import { componentPageDisplayName, componentPageFileName } from '@/utils/componentPages';

/** Plan for the first `tag` of the page (or the one at line / column), as a user's selection names it. */
const planByTag = ({ tag, ...input }: { pageFile: string; pageSource: string; existingNames: string[]; tag: string; line?: number; column?: number }) =>
  planMakeComponentFromSource({ ...locationAt(input.pageSource, input.pageSource.search(new RegExp(`<${tag}[\\s>/]`))), ...input });

const PAGE = 'src/component-pages/ComponentPage1.astro';

describe('component page storage', () => {
  it('recognises only files under src/component-pages', () => {
    expect(COMPONENT_PAGES_DIR).toBe('src/component-pages');
    expect(isComponentPageFile(PAGE)).toBe(true);
    expect(isComponentPageFile('src/components/Card.astro')).toBe(false);
    expect(isComponentPageFile('src/pages/index.astro')).toBe(false);
    expect(isComponentPageFile(null)).toBe(false);
  });
});

describe('componentPageScaffold', () => {
  it('starts with the page name and one artboard div', () => {
    expect(componentPageScaffold('Page 1')).toBe(
      '---\n// @sq-page-name Page 1\n---\n<div class="relative w-full min-h-screen"></div>\n');
  });
});

describe('component page names', () => {
  it('keeps the file name space-free and the display name as typed', () => {
    expect(componentPageFileName('Page 1')).toBe('Page1');
    expect(componentPageFileName('Hero Section')).toBe('HeroSection');
    expect(componentPageDisplayName('---\n// @sq-page-name Page 1\n---\n', 'Page1')).toBe('Page 1');
    expect(componentPageDisplayName('---\n---\n', 'Page1')).toBe('Page1');
  });
});

describe('planMakeComponentFromSource', () => {
  it('moves one element into a new component file and leaves the rest of the page alone', () => {
    const source = '---\n---\n<section class="p-4">\n  <p>Card</p>\n</section>\n<p>Plain</p>\n';
    const plan = planByTag({
      pageFile: PAGE, pageSource: source, tag: 'section', existingNames: [],
    });
    expect(plan.componentName).toBe('Section');
    expect(plan.componentPath).toBe('src/components/Section.astro');
    expect(plan.usageLine).toBe(5);
    const created = plan.files.find(f => f.file === 'src/components/Section.astro')!;
    expect(created.beforeSource).toBeNull();
    expect(created.afterSource).toBe('---\nconst { class: className } = Astro.props;\n---\n<section class:list={["p-4", className]}>\n  <p>Card</p>\n</section>\n');
    const page = plan.files.find(f => f.file === PAGE)!;
    expect(page.beforeSource).toBe(source);
    expect(page.afterSource).toBe("---\n// @sq-main Section\nimport Section from '../components/Section.astro';\n---\n<Section />\n<p>Plain</p>\n");
  });

  it('adds the import inside an existing frontmatter block', () => {
    const source = '---\nconst x = 1;\n---\n<div><span>Hi</span></div>\n';
    const plan = planByTag({ pageFile: PAGE, pageSource: source, tag: 'div', existingNames: [] });
    const page = plan.files.find(f => f.file === PAGE)!;
    expect(page.afterSource).toBe("---\n// @sq-main Div\nimport Div from '../components/Div.astro';\nconst x = 1;\n---\n<Div />\n");
  });

  it('keeps siblings before and after the extracted element', () => {
    const source = '<p>Before</p>\n<div id="a">Mid</div>\n<p>After</p>\n';
    const plan = planByTag({
      pageFile: PAGE, pageSource: source, tag: 'div', existingNames: [], line: 2, column: 1,
    });
    const page = plan.files.find(f => f.file === PAGE)!;
    expect(page.afterSource).toBe("---\n// @sq-main Div\nimport Div from '../components/Div.astro';\n---\n<p>Before</p>\n<Div />\n<p>After</p>\n");
  });

  it('marks a drawn main after the page name and writes it directly in the artboard', () => {
    const source = '---\n// @sq-page-name Page 1\n---\n<div>\n  <p class="w-4 absolute left-[473px] top-[301px]">Hi</p>\n</div>\n';
    const made = planByTag({ pageFile: PAGE, pageSource: source, tag: 'p', existingNames: [] });
    const page = made.files[1].afterSource!;
    expect(page).toBe('---\nimport P from \'../components/P.astro\';\n// @sq-page-name Page 1\n// @sq-main P\n---\n<div>\n  <P class="absolute left-[473px] top-[301px]" />\n</div>\n');
  });

  it('Create component leaves a frameless usage at the same place', () => {
    const page = '---\n---\n<p class="w-[100px] absolute left-[40px] top-[60px]">Hi</p>\n';
    const plan = planByTag({ pageFile: PAGE, pageSource: page, tag: 'p', existingNames: [] });
    const name = plan.componentName;
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe([
      '---', `// @sq-main ${name}`, `import ${name} from '../components/${name}.astro';`, '---',
      `<${name} class="absolute left-[40px] top-[60px]" />`, '',
    ].join('\n'));
  });

  it('a flow element gets a frameless usage without class', () => {
    const page = '---\n---\n<div class="flex">\n  <p class="w-[100px]">Hi</p>\n</div>\n';
    const plan = planByTag({ pageFile: PAGE, pageSource: page, tag: 'p', existingNames: [], line: 4, column: 3 });
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe(
      "---\n// @sq-main P\nimport P from '../components/P.astro';\n---\n<div class=\"flex\">\n  <P />\n</div>\n");
  });

  it('names around existing components', () => {
    const plan = planByTag({
      pageFile: PAGE, pageSource: '<div />\n', tag: 'div', existingNames: ['Div', 'Div2'],
    });
    expect(plan.componentName).toBe('Div3');
  });

  it('refuses a component usage tag', () => {
    expect(() => planByTag({
      pageFile: PAGE, pageSource: '<Card />\n', tag: 'Card', existingNames: [],
    })).toThrow(/already a component/);
  });
});

describe('mainUsageOf', () => {
  it('uses the first exact usage with a frontmatter marker', () => {
    expect(mainUsageOf('---\n// @sq-main P\n---\n<Panel /><P />\n<P />', 'P')).toEqual({ file: '', line: 4, column: 10 });
  });
  it('finds the first legacy framed usage, skipping instances outside', () => {
    expect(mainUsageOf('<P />\n<div data-sq-set="P"><P /><P /></div>', 'P')).toEqual({ file: '', line: 2, column: 22 });
    expect(mainUsageOf('<P />', 'P')).toBeNull();
    expect(mainUsageOf('---\n// @sq-main P\n---\n<Panel />', 'P')).toBeNull();
  });
  it('of a set is in its frame, also when a copy stands above it and the page marks the main: as Delete sees it', () => {
    const page = `---\n// @sq-main P\nimport P from '../components/P.astro';\n---\n<P />\n<div data-sq-set="P">\n  <P />\n  <P size="L" />\n</div>\n`;
    const file = 'src/component-pages/Lab.astro', component = 'src/components/P.astro', at = mainUsageOf(page, 'P')!;
    expect(at).toEqual({ file: '', line: 7, column: 3 });
    expect(isMainAt(page, { ...at, file }, component)).toBe(true);
    expect(isMainAt(page, { file, line: 5, column: 1 }, component)).toBe(false);
  });
});
