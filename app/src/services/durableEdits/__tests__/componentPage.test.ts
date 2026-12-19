import { describe, expect, it } from 'vitest';
import { COMPONENT_PAGES_DIR, isComponentPageFile, planMakeComponentFromSource } from '../componentPage';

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

describe('planMakeComponentFromSource', () => {
  it('moves one element into a new component file and leaves the rest of the page alone', () => {
    const source = '---\n---\n<section class="p-4">\n  <p>Card</p>\n</section>\n<p>Plain</p>\n';
    const plan = planMakeComponentFromSource({
      pageFile: PAGE, pageSource: source, tag: 'section', existingNames: [],
    });
    expect(plan.componentName).toBe('Section');
    expect(plan.componentPath).toBe('src/components/Section.astro');
    const created = plan.files.find(f => f.file === 'src/components/Section.astro')!;
    expect(created.beforeSource).toBeNull();
    expect(created.afterSource).toBe('---\n---\n<section class="p-4">\n  <p>Card</p>\n</section>\n');
    const page = plan.files.find(f => f.file === PAGE)!;
    expect(page.beforeSource).toBe(source);
    expect(page.afterSource).toBe("---\nimport Section from '../components/Section.astro';\n---\n<Section />\n<p>Plain</p>\n");
  });

  it('adds the import inside an existing frontmatter block', () => {
    const source = '---\nconst x = 1;\n---\n<div><span>Hi</span></div>\n';
    const plan = planMakeComponentFromSource({ pageFile: PAGE, pageSource: source, tag: 'div', existingNames: [] });
    const page = plan.files.find(f => f.file === PAGE)!;
    expect(page.afterSource).toBe("---\nimport Div from '../components/Div.astro';\nconst x = 1;\n---\n<Div />\n");
  });

  it('keeps siblings before and after the extracted element', () => {
    const source = '<p>Before</p>\n<div id="a">Mid</div>\n<p>After</p>\n';
    const plan = planMakeComponentFromSource({
      pageFile: PAGE, pageSource: source, tag: 'div', existingNames: [], line: 2, column: 1,
    });
    const page = plan.files.find(f => f.file === PAGE)!;
    expect(page.afterSource).toBe("---\nimport Div from '../components/Div.astro';\n---\n<p>Before</p>\n<Div />\n<p>After</p>\n");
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
