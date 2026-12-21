import { describe, expect, it } from 'vitest';
import { COMPONENT_PAGES_DIR, componentPageScaffold, mainUsageOf, isComponentPageFile, planDetachComponent, planMakeComponentFromSource } from '../componentPage';
import { planAddTextProperty, planBindBoolean, planBindText } from '../componentProperties';
import { locationAt } from '../componentPageLayout';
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

  it.each([
    ['semicolon-free import', "import P from '../components/P.astro'", '', '', true],
    ['frontmatter reference', "import P from '../components/P.astro';", 'const widgets = [P];', '', false],
    ['template reference', "import P from '../components/P.astro';", '', '<Widget item={P} />', false],
    ['second binding', "import P from '../components/P.astro';", "import Copy from '../components/P.astro';", '<Copy />', false],
    ['dynamic dependency', "import P from '../components/P.astro';", '', "{import('../components/P.astro?raw')}", false],
  ] as const)('protects remaining dependencies after binding Text and detaching with a %s', (_, declaration, code, tail, deleted) => {
    const made = planMakeComponentFromSource({ pageFile: PAGE, pageSource: '---\n---\n<p>Welcome</p>\n', tag: 'p', existingNames: [] });
    const source = made.files[0].afterSource!;
    const bound = planBindText({ componentSource: source, componentPath: made.componentPath, importers: [] },
      { ...locationAt(source, source.indexOf('<p')), file: made.componentPath }, 'Label', true);
    const pageSource = made.files[1].afterSource!
      .replace("import P from '../components/P.astro';", [declaration, code].filter(Boolean).join('\n'))
      .replace('<P />', '<P />' + tail);
    const plan = planDetachComponent({ pageFile: PAGE, pageSource, componentSource: bound.files[0].afterSource!,
      componentName: 'P', componentPath: made.componentPath, importedElsewhere: false });
    const after = plan.files[0].afterSource!;
    expect(after).toContain('<p>Welcome</p>' + tail);
    expect(after).not.toContain('@sq-main');
    if (code) expect(after).toContain(code);
    if (code.includes('[P]') || tail.includes('{P}')) expect(after).toContain(declaration);
    if (deleted) expect(after).not.toContain('P.astro');
    expect(plan.componentDeleted).toBe(deleted);
    expect(plan.files).toHaveLength(deleted ? 2 : 1);
  });

  it.each(['', "import P from '../other/P.astro';\n", "/*\nimport P from '../components/P.astro';\n*/\n"])(
    'retains the file without a verified import of this path (%s)', header => {
      const pageSource = '---\n// @sq-main P\n' + header + '---\n<P />';
      const plan = planDetachComponent({ pageFile: PAGE, pageSource, componentName: 'P',
        componentPath: 'src/components/P.astro', componentSource: '<p>Hello</p>', importedElsewhere: false });
      expect(plan.componentDeleted).toBe(false);
      expect(plan.files).toHaveLength(1);
      expect(plan.files[0].afterSource).toBe('---\n' + header + '---\n<p>Hello</p>');
    },
  );

  it('detaches the exact marked main, ignoring tag examples and longer component names', () => {
    const source = '---\n// @sq-page-name Board\n---\n<Panel /><!-- <P /> --><p>Hello</p>\n';
    const made = planMakeComponentFromSource({ pageFile: PAGE, pageSource: source, tag: 'p', existingNames: [] });
    const pageSource = made.files[1].afterSource!;
    expect(mainUsageOf(pageSource, 'P')).toMatchObject({ line: 6, column: 24 });
    const plan = planDetachComponent({ pageFile: PAGE, pageSource, componentName: 'P',
      componentPath: made.componentPath, componentSource: made.files[0].afterSource!, importedElsewhere: false });
    expect(plan.files[0].afterSource).toBe(source);
    expect(plan.componentDeleted).toBe(true);
  });

  it('leaves an earlier instance alone when detaching a legacy framed main', () => {
    const pageSource = '<P />\n<div data-sq-set="P"><P /></div>\n';
    const plan = planDetachComponent({ pageFile: PAGE, pageSource, componentName: 'P',
      componentPath: 'src/components/P.astro', componentSource: '<p>Hello</p>', importedElsewhere: false });
    expect(plan.files[0].afterSource).toBe('<P />\n<p>Hello</p>\n');
    expect(plan.componentDeleted).toBe(false);
  });

  it('resolves bound defaults before discarding the component frontmatter', () => {
    const componentSource = [
      '---', '// @sq-props', 'interface Props {', '  class?: string;', '  show?: boolean;', '  label?: string;', '}',
      "const { label = 'A --- B & C', show = true, class: className } = Astro.props;", '---',
      '{show && <p class:list={["px-2", className]}>{label}</p>}', '',
    ].join('\n');
    const plan = planDetachComponent({ pageFile: PAGE, pageSource: '---\n// @sq-main P\n---\n<P class="absolute" />\n',
      componentName: 'P', componentPath: 'src/components/P.astro', componentSource, importedElsewhere: true });
    expect(plan.files[0].afterSource).toBe('---\n---\n<p class="px-2 absolute">A --- B &amp; C</p>\n');
    expect(plan.files).toHaveLength(1);
  });

  it('preserves literal overrides on detach and refuses dynamic ones', () => {
    const componentSource = [
      '---', 'interface Props {', '  show?: boolean;', '  label?: string;', '}',
      "const { label = 'Hello', show = true } = Astro.props;", '---',
      '<div>{show && <p>{label}</p>}</div>',
    ].join('\n');
    const detach = (attrs: string) => planDetachComponent({
      pageFile: PAGE, pageSource: `---\n// @sq-main P\n---\n<P ${attrs} />`,
      componentName: 'P', componentPath: 'src/components/P.astro', componentSource, importedElsewhere: false,
    });
    expect(detach('show={false} label="Buy"').files[0].afterSource).toBe('---\n---\n<div>{false && <p>Buy</p>}</div>');
    expect(() => detach('label={title}')).toThrow(/from code/);
  });

  it('detaches the last usage after Make, seeded Text and Boolean without losing the visible content', () => {
    const pageSource = '---\n---\n<p class="text-xl absolute left-[3px]">Welcome &copy; --- &mdash; Sue</p>\n';
    const made = planMakeComponentFromSource({ pageFile: PAGE, pageSource, tag: 'p', existingNames: [] });
    const input = (componentSource: string) => ({ componentSource, componentPath: made.componentPath, importers: [] });
    const at = (source: string) => ({ ...locationAt(source, source.indexOf('<p')), file: made.componentPath });
    const added = planAddTextProperty(input(made.files[0].afterSource!), 'Label').files[0].afterSource!;
    const text = planBindText(input(added), at(added), 'Label').files[0].afterSource!;
    const componentSource = planBindBoolean(input(text), at(text), 'Show', true).files[0].afterSource!;
    const plan = planDetachComponent({ pageFile: PAGE, pageSource: made.files[1].afterSource!, componentSource,
      componentName: made.componentName, componentPath: made.componentPath, importedElsewhere: false });
    expect(plan.files[0].afterSource).toBe(pageSource.replace('&copy;', '©').replace('&mdash;', '—'));
    expect(plan.files[1]).toEqual({ file: made.componentPath, beforeSource: componentSource, afterSource: null });
  });

  it('materializes the only copy of mixed bound content and refuses unresolved inputs', () => {
    const source = [
      '---', '// @sq-props', 'interface Props {', '  class?: string;', '  Show?: boolean;', '  Label?: string;', '}',
      "const { Label = 'Welcome', Show = true, class: className } = Astro.props;", '---',
      '<div class:list={["px-2", className]}>{Show && <p>{Label}</p>}</div>',
    ].join('\n');
    const detach = (tag: string, componentSource = source) => planDetachComponent({
      pageFile: PAGE, pageSource: `---\n// @sq-main P\nimport P from '../components/P.astro';\n---\n${tag}`,
      componentName: 'P', componentPath: 'src/components/P.astro', componentSource, importedElsewhere: false,
    });
    const plan = detach('<P />');
    expect(plan.files[0].afterSource).toBe('---\n---\n<div class="px-2"><p>Welcome</p></div>');
    expect(plan.files[1]).toMatchObject({ beforeSource: source, afterSource: null });
    expect(detach('<P Label="&copy; Tom &amp; Sue" class="bg-red-500" />').files[0].afterSource)
      .toContain('<div class="px-2 bg-red-500"><p>© Tom &amp; Sue</p></div>');
    expect(() => detach('<P />', source.replace("'Welcome'", 'getTitle()'))).toThrow();
    expect(() => detach('<P />', source.replace('Show = true', 'Show = enabled'))).toThrow();
    expect(() => detach('<P />', source.replace('{Label}', '{Label.toUpperCase()}'))).toThrow();
    for (const tag of ['<P {Label} />', '<P {...props} />', '<P>Slot</P>', '<P title="Keep" />', '<P class={styles} />']) {
      expect(() => detach(tag)).toThrow();
    }
  });

  it('keeps marker-like lines in bound text when removing the final main', () => {
    const text = 'Example:\n// @sq-main P\nEnd';
    const made = planMakeComponentFromSource({ pageFile: PAGE, pageSource: `---\n---\n<p>${text}</p>\n`, tag: 'p', existingNames: [] });
    const source = made.files[0].afterSource!;
    const bound = planBindText({ componentSource: source, componentPath: made.componentPath, importers: [] },
      { ...locationAt(source, source.indexOf('<p')), file: made.componentPath }, 'Label', true);
    const plan = planDetachComponent({ pageFile: PAGE, pageSource: made.files[1].afterSource!,
      componentSource: bound.files[0].afterSource!, componentName: made.componentName, componentPath: made.componentPath, importedElsewhere: false });
    expect(plan.files[0].afterSource).toBe(`---\n---\n<p>${text}</p>\n`);
  });

  it.each([
    '<textarea><script></textarea>', '<title><script></title>', '<textarea is:raw><!--</textarea>',
    '<pre is:raw><script></pre>', '<div is:raw><!--</div>', '<span>İstanbul İstanbul</span><style></style>',
    '<textarea>unfinished', '<script>unfinished', '<!-- unfinished',
  ])('retains the binding and file when another usage follows %s', text => {
    const pageSource = "---\n// @sq-main P\nimport P from '../components/P.astro';\n---\n<P />" + text + '<P />';
    const plan = planDetachComponent({ pageFile: PAGE, pageSource, componentName: 'P',
      componentPath: 'src/components/P.astro', componentSource: '<p>Welcome</p>', importedElsewhere: false });
    expect(plan.componentDeleted).toBe(false);
    expect(plan.files).toEqual([{ file: PAGE, beforeSource: pageSource, afterSource: pageSource.replace('<P />', '<p>Welcome</p>') }]);
  });

  it('never restores positioning classes inside raw examples', () => {
    const componentSource = '<pre is:raw><p class:list={["px-2", className]}>Example</p></pre>';
    const detach = (pageSource: string) => planDetachComponent({ pageFile: PAGE, pageSource, componentName: 'P',
      componentPath: 'src/components/P.astro', componentSource, importedElsewhere: false });
    expect(detach('<P />').files[0].afterSource).toBe(componentSource);
    expect(() => detach('<P class="absolute" />')).toThrow(/forward classes/);
  });

  it('detaches the real main after a text example and leaves the example unchanged', () => {
    const text = '<textarea><P /></textarea><pre is:raw><P /></pre>';
    const pageSource = "---\n// @sq-main P\nimport P from '../components/P.astro';\n---\n" + text + '<P />';
    const plan = planDetachComponent({ pageFile: PAGE, pageSource, componentName: 'P',
      componentPath: 'src/components/P.astro', componentSource: '<p>Welcome</p>', importedElsewhere: false });
    expect(plan.files[0].afterSource).toBe('---\n---\n' + text + '<p>Welcome</p>');
    expect(plan.componentDeleted).toBe(true);
  });

  it.each(['Script', 'Style'])('keeps the marker, import and nested usage inside a %s component', wrapper => {
    const pageSource = [
      '---', '// @sq-main P', "import P from '../components/P.astro';",
      `import ${wrapper} from '../components/${wrapper}.astro';`, '---', `<P /><${wrapper}><P /></${wrapper}>`,
    ].join('\n');
    const plan = planDetachComponent({ pageFile: PAGE, pageSource, componentName: 'P',
      componentPath: 'src/components/P.astro', componentSource: '<p>Welcome</p>', importedElsewhere: false });
    expect(plan.componentDeleted).toBe(false);
    expect(plan.files).toEqual([{ file: PAGE, beforeSource: pageSource, afterSource: pageSource.replace('<P />', '<p>Welcome</p>') }]);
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
