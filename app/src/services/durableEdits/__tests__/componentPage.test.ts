import { describe, expect, it } from 'vitest';
import { COMPONENT_PAGES_DIR, componentPageScaffold, mainUsageOf, isComponentPageFile, planDetachComponent, planMakeComponentFromSource } from '../componentPage';
import { componentPageDisplayName, componentPageFileName } from '@/utils/componentPages';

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

describe('planDetachComponent', () => {
  const source = '---\n---\n<section class="p-4">\n  <p>Card</p>\n</section>\n<p>Plain</p>\n';

  const made = () => {
    const plan = planMakeComponentFromSource({ pageFile: PAGE, pageSource: source, tag: 'section', existingNames: [] });
    return {
      pageSource: plan.files.find(f => f.file === PAGE)!.afterSource!,
      componentSource: plan.files.find(f => f.file === plan.componentPath)!.afterSource!,
    };
  };

  it('round trip: make then detach returns the page bytes and deletes the component', () => {
    const { pageSource, componentSource } = made();
    const plan = planDetachComponent({
      pageFile: PAGE, pageSource, componentName: 'Section',
      componentPath: 'src/components/Section.astro', componentSource, importedElsewhere: false,
    });
    expect(plan.componentDeleted).toBe(true);
    expect(plan.files.find(f => f.file === PAGE)).toEqual({ file: PAGE, beforeSource: pageSource, afterSource: source });
    expect(plan.files.find(f => f.file === 'src/components/Section.astro'))
      .toEqual({ file: 'src/components/Section.astro', beforeSource: componentSource, afterSource: null });
  });

  it('keeps the component file when another file imports it', () => {
    const { pageSource, componentSource } = made();
    const plan = planDetachComponent({
      pageFile: PAGE, pageSource, componentName: 'Section',
      componentPath: 'src/components/Section.astro', componentSource, importedElsewhere: true,
    });
    expect(plan.componentDeleted).toBe(false);
    expect(plan.files.map(f => f.file)).toEqual([PAGE]);
    expect(plan.files[0].afterSource).toBe(source);
  });

  it('detaches one usage of several and keeps the import for the rest', () => {
    const componentSource = '---\n---\n<span>Tag</span>\n';
    const pageSource = "---\nimport Tag from '../components/Tag.astro';\n---\n<Tag />\n<p>Mid</p>\n<Tag />\n";
    const plan = planDetachComponent({
      pageFile: PAGE, pageSource, componentName: 'Tag',
      componentPath: 'src/components/Tag.astro', componentSource, importedElsewhere: false,
      line: 4, column: 1,
    });
    expect(plan.files[0].afterSource).toBe("---\nimport Tag from '../components/Tag.astro';\n---\n<span>Tag</span>\n<p>Mid</p>\n<Tag />\n");
    expect(plan.componentDeleted).toBe(false);
  });

  it('refuses a page that does not use the component', () => {
    expect(() => planDetachComponent({
      pageFile: PAGE, pageSource: '<div />\n', componentName: 'Section',
      componentPath: 'src/components/Section.astro', componentSource: '---\n---\n<div />\n', importedElsewhere: false,
    })).toThrow(/not used/);
  });

  it('refuses a file that is not a component page', () => {
    expect(() => planDetachComponent({
      pageFile: 'src/pages/index.astro', pageSource: '<Section />\n', componentName: 'Section',
      componentPath: 'src/components/Section.astro', componentSource: '---\n---\n<div />\n', importedElsewhere: false,
    })).toThrow(/component page/);
  });
});

describe('planMakeComponentFromSource', () => {
  it('moves one element into a new component file and leaves the rest of the page alone', () => {
    const source = '---\n---\n<section class="p-4">\n  <p>Card</p>\n</section>\n<p>Plain</p>\n';
    const plan = planMakeComponentFromSource({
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
    const plan = planMakeComponentFromSource({ pageFile: PAGE, pageSource: source, tag: 'div', existingNames: [] });
    const page = plan.files.find(f => f.file === PAGE)!;
    expect(page.afterSource).toBe("---\n// @sq-main Div\nimport Div from '../components/Div.astro';\nconst x = 1;\n---\n<Div />\n");
  });

  it('keeps siblings before and after the extracted element', () => {
    const source = '<p>Before</p>\n<div id="a">Mid</div>\n<p>After</p>\n';
    const plan = planMakeComponentFromSource({
      pageFile: PAGE, pageSource: source, tag: 'div', existingNames: [], line: 2, column: 1,
    });
    const page = plan.files.find(f => f.file === PAGE)!;
    expect(page.afterSource).toBe("---\n// @sq-main Div\nimport Div from '../components/Div.astro';\n---\n<p>Before</p>\n<Div />\n<p>After</p>\n");
  });

  it('marks a drawn main after the page name and writes it directly in the artboard', () => {
    const source = '---\n// @sq-page-name Page 1\n---\n<div>\n  <p class="w-4 absolute left-[473px] top-[301px]">Hi</p>\n</div>\n';
    const made = planMakeComponentFromSource({ pageFile: PAGE, pageSource: source, tag: 'p', existingNames: [] });
    const page = made.files[1].afterSource!;
    expect(page).toBe('---\nimport P from \'../components/P.astro\';\n// @sq-page-name Page 1\n// @sq-main P\n---\n<div>\n  <P class="absolute left-[473px] top-[301px]" />\n</div>\n');
    expect(planDetachComponent({ pageFile: PAGE, pageSource: page, componentName: 'P', componentPath: made.componentPath, componentSource: made.files[0].afterSource!, importedElsewhere: false }).files[0].afterSource).toBe(source);
  });

  it('Make component leaves a frameless usage at the same place', () => {
    const page = '---\n---\n<p class="w-[100px] absolute left-[40px] top-[60px]">Hi</p>\n';
    const plan = planMakeComponentFromSource({ pageFile: PAGE, pageSource: page, tag: 'p', existingNames: [], rendered: { width: 100, height: 40 } });
    const name = plan.componentName;
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe([
      '---', `// @sq-main ${name}`, `import ${name} from '../components/${name}.astro';`, '---',
      `<${name} class="absolute left-[40px] top-[60px]" />`, '',
    ].join('\n'));
  });

  it('a flow element gets a frameless usage without class', () => {
    const page = '---\n---\n<div class="flex">\n  <p class="w-[100px]">Hi</p>\n</div>\n';
    const plan = planMakeComponentFromSource({ pageFile: PAGE, pageSource: page, tag: 'p', existingNames: [], line: 4, column: 3, rendered: { width: 100, height: 40 } });
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe(
      "---\n// @sq-main P\nimport P from '../components/P.astro';\n---\n<div class=\"flex\">\n  <P />\n</div>\n");
    const comp = plan.files.find(f => f.file !== PAGE)!;
    const back = planDetachComponent({ pageFile: PAGE, pageSource: plan.files.find(f => f.file === PAGE)!.afterSource!, componentName: 'P', componentPath: comp.file, componentSource: comp.afterSource!, importedElsewhere: false });
    expect(back.files.find(f => f.file === PAGE)!.afterSource).toBe(page);
  });

  it('Detach removes the section and puts the element back where it stood', () => {
    const made = planMakeComponentFromSource({ pageFile: PAGE, pageSource: '---\n---\n<p class="w-[100px] absolute left-[40px] top-[60px]">Hi</p>\n', tag: 'p', existingNames: [], rendered: { width: 100, height: 40 } });
    const page = made.files.find(f => f.file === PAGE)!.afterSource!;
    const comp = made.files.find(f => f.file !== PAGE)!;
    const plan = planDetachComponent({ pageFile: PAGE, pageSource: page, componentName: made.componentName, componentPath: comp.file, componentSource: comp.afterSource!, importedElsewhere: false });
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe('---\n---\n<p class="w-[100px] absolute left-[40px] top-[60px]">Hi</p>\n');
  });

  it('Detach keeps a section that holds other layers and replaces only the usage', () => {
    const page = "---\nimport P from '../components/P.astro';\n---\n<div data-sq-set=\"P\" class=\"absolute left-[24px] top-[44px]\">\n  <P class=\"absolute left-[16px] top-[16px]\" />\n  <span>Note</span>\n</div>\n";
    const plan = planDetachComponent({ pageFile: PAGE, pageSource: page, componentName: 'P', componentPath: 'src/components/P.astro', componentSource: '---\nconst { class: className } = Astro.props;\n---\n<p class:list={["w-4", className]}>Hi</p>\n', importedElsewhere: false });
    expect(plan.files.find(f => f.file === PAGE)!.afterSource).toBe("---\n---\n<div data-sq-set=\"P\" class=\"absolute left-[24px] top-[44px]\">\n  <p class=\"w-4 absolute left-[16px] top-[16px]\">Hi</p>\n  <span>Note</span>\n</div>\n");
  });

  it('names around existing components', () => {
    const plan = planMakeComponentFromSource({
      pageFile: PAGE, pageSource: '<div />\n', tag: 'div', existingNames: ['Div', 'Div2'],
    });
    expect(plan.componentName).toBe('Div3');
  });

  it('refuses a location in another file and a component usage tag', () => {
    expect(() => planMakeComponentFromSource({
      pageFile: PAGE, pageSource: '<div />\n', tag: 'div', existingNames: [], file: 'src/components/Card.astro',
    })).toThrow(/another file/);
    expect(() => planMakeComponentFromSource({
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
});
