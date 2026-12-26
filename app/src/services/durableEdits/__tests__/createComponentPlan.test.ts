import { describe, expect, it } from 'vitest';
import { planMakeComponentFromSource, planDetachComponent } from '../componentPage';
import { planAddVariant } from '../componentSet';
import { borrowedBy } from '../templateScope';
import { projectCoordinate } from '@/vite-plugin/source-transform-identity';

const SITE = 'src/pages/blog/index.astro';
const LAB = 'src/component-pages/Lab.astro';
/** Plan for the first element whose opening tag starts with `open`. */
function make(source: string, open: string, pageFile = SITE, existingNames: string[] = []) {
  const offset = source.indexOf(open);
  const before = source.slice(0, offset).replace(/\r\n/g, '\n');
  const plan = planMakeComponentFromSource({ pageFile, pageSource: source, existingNames,
    line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') });
  return { ...plan, component: plan.files[0].afterSource!, page: plan.files[1].afterSource! };
}
const page = (frontmatter: string, body: string) => `---\n${frontmatter}\n---\n${body}\n`;

describe('Create component carries what the layer uses', () => {
  it('a component inside the layer keeps its import; the page drops the one it no longer uses', () => {
    const made = make(page("import Icon from '../components/Icon.astro';\n// @sq-page-name Lab",
      '<div class="relative w-full min-h-screen">\n  <button class="p-2"><Icon /> Go</button>\n</div>'), '<button', LAB);
    expect(made.component).toBe("---\nimport Icon from './Icon.astro';\nconst { class: className } = Astro.props;\n---\n<button class:list={[\"p-2\", className]}><Icon /> Go</button>\n");
    expect(made.page).toBe("---\nimport Button from '../components/Button.astro';\n// @sq-page-name Lab\n// @sq-main Button\n---\n<div class=\"relative w-full min-h-screen\">\n  <Button />\n</div>\n");
  });

  it('keeps an import another layer still uses, and the mark of a main still on the page', () => {
    const made = make(page("import Icon from '../components/Icon.astro';\n// @sq-main Icon", '<Icon />\n<a><Icon /></a>'), '<a', LAB);
    expect(made.page).toContain("import Icon from '../components/Icon.astro';");
    expect(made.page).toContain('// @sq-main Icon');
  });

  it('a main that moved inside is a main no more', () => {
    const made = make(page("import Icon from '../components/Icon.astro';\n// @sq-page-name Lab\n// @sq-main Icon", '<a><Icon class="absolute left-[4px] top-[4px]" /></a>'), '<a', LAB);
    expect(made.page).not.toContain('Icon');
    expect(made.component).toContain('<Icon class="absolute left-[4px] top-[4px]" />');
  });

  it('rewrites import paths from the page folder to src/components, aliases stay', () => {
    const made = make(page("import hero from '../../assets/hero.png';\nimport { format as f, parse } from '@/lib/date';\nimport * as ui from '../../ui';",
      '<section><img src={hero.src} /><ui.Badge>{f(1)}</ui.Badge></section>'), '<section');
    expect(made.component).toContain("import hero from '../assets/hero.png';\n");
    expect(made.component).toContain("import { format as f } from '@/lib/date';\n");
    expect(made.component).toContain("import * as ui from '../ui';\n");
    expect(made.component).not.toContain('parse');
  });

  it('page variables and loop variables become props', () => {
    const made = make(page("const { title } = Astro.props;\nconst posts = [], base = '/blog';",
      '<ul>\n  {posts.map((post, i) => (\n    <li class="py-2" data-n={i}><a href={`${base}/${post.slug}`}>{title}: {post.title}</a></li>\n  ))}\n</ul>'), '<li');
    expect(made.component).toBe('---\nconst { class: className } = Astro.props;\nconst { i, base, post, title } = Astro.props;\n---\n<li class:list={["py-2", className]} data-n={i}><a href={`${base}/${post.slug}`}>{title}: {post.title}</a></li>\n');
    expect(made.page).toContain('{posts.map((post, i) => (\n    <Li i={i} base={base} post={post} title={title} />\n  ))}');
  });

  it('its own loop variable, object keys and globals are not props', () => {
    const { names } = borrowedBy(page('const items = [];\nconst color = 1;', '<ul style={{ color: "red", width: Math.max(1, 2) }}>{items.map((item) => <li>{item.a ? item.b : item.c}</li>)}</ul>'),
      { start: page('const items = [];\nconst color = 1;', '').length - 1, end: 1e4 });
    expect(names).toEqual(['items']);
  });

  it('Astro.props read in the layer is passed on', () => {
    const made = make(page('', '<div><p>{Astro.props.label}</p></div>'), '<p', 'src/components/Card.astro');
    expect(made.page).toContain('<P label={Astro.props.label} />');
    expect(make(page('', '<div><p {...Astro.props}>x</p></div>'), '<p', 'src/components/Card.astro').page).toContain('<P {...Astro.props} />');
  });

  it('takes the scoped styles that dress the layer, not the others', () => {
    const made = make('<main><p class="lead">Hi</p></main>\n<style>\n  .lead { color: red; }\n</style>\n<style>\n  .other { color: blue; }\n</style>\n<style is:global>\n  .lead { margin: 0 }\n</style>\n', '<p');
    expect(made.component).toContain('<style>\n  .lead { color: red; }\n</style>');
    expect(made.component).not.toMatch(/other|is:global/);
  });

  it('a slot the layer fills moves to the usage, a slot it holds is fed through', () => {
    expect(make(page("import Card from '../../components/Card.astro';", '<Card><p slot="footer" class="x">Hi</p></Card>'), '<p').page).toContain('<Card><P slot="footer" /></Card>');
    const made = make('<div><main class="p-4"><slot /><slot name="aside" /></main></div>\n', '<main', 'src/layouts/Base.astro');
    expect(made.page).toContain('<Main><slot /><slot name="aside" slot="aside" /></Main>');
    expect(made.component).toContain('<slot /><slot name="aside" />');
  });
});

describe('Create component on any page', () => {
  it('a site page gets an instance: no main mark', () => {
    const made = make("---\nimport Layout from '../../layouts/Layout.astro';\n---\n<Layout>\n  <h1 class=\"text-4xl\">Hi</h1>\n</Layout>\n", '<h1');
    expect(made.page).toBe("---\nimport H1 from '../../components/H1.astro';\nimport Layout from '../../layouts/Layout.astro';\n---\n<Layout>\n  <H1 />\n</Layout>\n");
  });

  it('a name the page already uses for something else is not taken', () => {
    expect(make(page("import P from '../../sections/P.astro';\nconst P2 = 1;", '<P /><p>Hi</p>'), '<p>').componentName).toBe('P3');
  });

  it('a custom element gets a valid component name', () => {
    expect(make('<my-card>Hi</my-card>\n', '<my-card').componentName).toBe('MyCard');
  });

  it('keeps Windows line endings', () => {
    const made = make('---\r\n---\r\n<div>\r\n  <p>Hi</p>\r\n</div>\r\n', '<p');
    expect(made.page).toBe("---\r\nimport P from '../../components/P.astro';\r\n---\r\n<div>\r\n  <P />\r\n</div>\r\n");
  });

  it('the other layers and the new usage keep their identity for a gesture made before the canvas refreshed', () => {
    const source = page('', '<div>\n  <p>One</p>\n  <p>Two</p>\n</div>');
    const made = make(source, '<p>One');
    const at = (line: number, column: number) => projectCoordinate({ file: SITE, line, column }, made.files[1].identityMaps!);
    expect(at(6, 3)).toMatchObject({ line: 7, column: 3 }); // Two
    expect(at(5, 3)).toMatchObject({ line: 6, column: 3 }); // One → <P />
  });
});

describe('a root that holds placed layers', () => {
  const source = page('// @sq-page-name Lab', '<div class="relative w-full min-h-screen">\n  <div class="w-[300px] absolute left-[80px] top-[60px]">\n    <p class="absolute left-[4px] top-[4px]">Hi</p>\n  </div>\n</div>');
  it('still holds them in a copy placed without a position', () => {
    const made = make(source, '<div class="w-[300px]', LAB);
    expect(made.component).toContain(`class:list={["w-[300px]", className ?? 'relative']}`);
    expect(made.page).toContain('<Div class="absolute left-[80px] top-[60px]" />');
  });
  it('detaches back to the same page and takes a variant', () => {
    const made = make(source, '<div class="w-[300px]', LAB);
    const detached = planDetachComponent({ pageFile: LAB, pageSource: made.page, componentName: 'Div', componentPath: made.componentPath, componentSource: made.component, importedElsewhere: false });
    expect(detached.files[0].afterSource).toBe(source);
    const set = planAddVariant({ pageFile: LAB, pageSource: made.page, componentName: 'Div', componentPath: made.componentPath, componentSource: made.component,
      usage: { file: LAB, line: made.usageLine, column: 3 }, rendered: { x: 80, y: 60, width: 300, height: 40 } });
    expect(set.files[0].afterSource!.match(/className \?\? 'relative'/g)).toHaveLength(2);
  });
});

it('two edits at one offset: an element right at the start of a page without frontmatter keeps its identity', () => {
  const made = make('<p>One</p>\n<p>Two</p>\n', '<p>One');
  const at = (line: number) => projectCoordinate({ file: SITE, line, column: 1 }, made.files[1].identityMaps!);
  expect([at(1), at(2)]).toMatchObject([{ line: 4 }, { line: 5 }]);
});

it('Detach brings the imports back', () => {
  const source = page("import Icon from '../components/Icon.astro';\n// @sq-page-name Lab", '<div>\n  <a class="p-2"><Icon /></a>\n</div>');
  const made = make(source, '<a', LAB);
  const detached = planDetachComponent({ pageFile: LAB, pageSource: made.page, componentName: 'A', componentPath: made.componentPath, componentSource: made.component, importedElsewhere: false });
  expect(detached.files[0].afterSource).toBe(source);
  expect(detached.componentDeleted).toBe(true);
});
