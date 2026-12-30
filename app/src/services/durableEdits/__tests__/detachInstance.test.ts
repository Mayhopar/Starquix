import { describe, expect, it } from 'vitest';
import { projectCoordinate } from '@/vite-plugin/source-transform-identity';
import { withDeletedMark } from '../deletedMark';
import { planDetachInstance, type DetachPlanInput } from '../detachInstance';
import { planMakeComponentFromSource } from '../componentPage';
import { planAddTextProperty, planBindBoolean, planBindText } from '../componentProperties';

const SITE = 'src/pages/index.astro', LAB = 'src/component-pages/Lab.astro';
const page = (frontmatter: string, body: string) => `---\n${frontmatter}\n---\n${body}\n`;
const crlf = (text: string) => text.replace(/\n/g, '\r\n');
const importOf = (name: string, file = name) => `import ${name} from '../components/${file}.astro';`;

/** Line and column of the nth `needle`. */
function place(source: string, needle: string, nth = 0) {
  const text = source.replace(/\r\n/g, '\n');
  let at = -1;
  for (let i = 0; i <= nth; i++) at = text.indexOf(needle, at + 1);
  expect(at).toBeGreaterThanOrEqual(0);
  const before = text.slice(0, at);
  return { line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') };
}

/** Detach the nth `<Name` of the page. The result by file, and what stands at each of its places. */
function detach(pageSource: string, componentSource: string, { tag, nth, file = 'Button', ...rest }:
  Partial<DetachPlanInput> & { tag?: string; nth?: number; file?: string } = {}) {
  const input = { pageFile: SITE, pageSource, ...place(pageSource, `<${tag ?? file}`, nth), componentPath: `src/components/${file}.astro`, componentSource, ...rest };
  const given = JSON.stringify(input);
  const plan = planDetachInstance(input);
  expect(JSON.stringify(input)).toBe(given);
  if (!plan) return null;
  const changed = plan.files.find(f => f.file === input.pageFile)!;
  expect(changed.beforeSource).toBe(pageSource);
  const after = changed.afterSource!, lines = after.replace(/\r\n/g, '\n').split('\n');
  expect(changed.identityMaps).toHaveLength(1);
  expect(plan.at.every(l => l.file === input.pageFile)).toBe(true);
  // The tag goes on as the first of its layers.
  const own = projectCoordinate({ file: input.pageFile, line: input.line, column: input.column }, changed.identityMaps!);
  expect(own).toMatchObject({ line: plan.at[0].line, column: plan.at[0].column });
  return {
    page: after,
    files: Object.fromEntries(plan.files.filter(f => f !== changed).map(f => [f.file, f.afterSource])),
    at: plan.at.map(l => /^<[\w.]+/.exec(lines[l.line - 1].slice(l.column - 1))?.[0]),
    moved: (needle: string, n = 0) => {
      const to = projectCoordinate({ file: input.pageFile, ...place(pageSource, needle, n) }, changed.identityMaps!);
      return to && lines[to.line - 1].slice(to.column - 1);
    },
  };
}

const BUTTON = "---\nconst { label = 'Buy', class: className } = Astro.props;\n---\n<button class:list={[\"p-2\", className]}>\n  <b>{label}</b>\n</button>\n";
const POSTS = "---\nimport { getCollection } from 'astro:content';\nconst posts = await getCollection('blog');\n---\n<ul>{posts.map(p => <li>{p.id}</li>)}</ul>\n";
const HEAD = importOf('Button');

describe('plain layers on a site page', () => {
  it('stand where the tag stood; the unused import goes', () => {
    const result = detach(page(HEAD, '<main>\n  <Button label="Go" />\n  <p>Button</p>\n</main>'), BUTTON)!;
    expect(result.page).toBe('---\n---\n<main>\n  <button class="p-2">\n    <b>Go</b>\n  </button>\n  <p>Button</p>\n</main>\n');
    expect(result).toMatchObject({ files: {}, at: ['<button'] });
  });

  const plain = '<button class="p-2">\n  <b>Buy</b>\n</button>';
  it.each([
    ['another tag', HEAD, '<Button />'],
    ['a tag beside an apostrophe', HEAD, "{on && <>Don't <Button />\n</>}"],
    ['a value in the page', HEAD, '<List item={Button} />'],
    ['code of the page', `${HEAD}\nconst all = [Button];`, ''],
    ['a list in the page', HEAD, '{[Button].map(B => <B />)}'],
    ['a tag of its parts', HEAD, '<Button.Icon />'],
  ])('the import stays: %s', (_, head, rest) => {
    expect(detach(page(head, `<Button />\n${rest}`), BUTTON)!.page).toBe(page(head, `${plain}\n${rest}`));
  });
  it.each([
    ['a comment', '<!-- <Button /> -->'],
    ['raw text', '<textarea><Button /></textarea>'],
    ['a text beside code', '<p>{x} Button</p>'],
  ])('the import goes: %s', (_, rest) => {
    expect(detach(page(HEAD, `<Button />\n${rest}`), BUTTON)!.page).toBe(`---\n---\n${plain}\n${rest}\n`);
  });

  it('new imports come once, and one the page has is not repeated', () => {
    const card = `---\nimport Icon from './Icon.astro';\nimport { a, b } from '../lib/x';\n---\n<div><Icon /><Icon />{a}{b}</div>\n`;
    expect(detach(page(importOf('Card'), '<Card />'), card, { file: 'Card' })!.page)
      .toBe(page("import Icon from '../components/Icon.astro';\nimport { a } from '../lib/x';\nimport { b } from '../lib/x';", '<div><Icon /><Icon />{a}{b}</div>'));
    const has = `${importOf('Icon')}\nimport { a, b } from '../lib/x';`;
    expect(detach(page(`${importOf('Card')}\n${has}`, '<Card /><Icon />'), card, { file: 'Card' })!.page)
      .toBe(page(has, '<div><Icon /><Icon />{a}{b}</div><Icon />'));
  });

  it('⌥⌘K and back gives the exact page', () => {
    const source = page("// @sq-page-name Lab\nconst posts = [];", '<ul>\n    {posts.map((post) => (\n      <li class="py-2">\n        <a>{post.title}</a>\n      </li>\n    ))}\n</ul>');
    for (const pageFile of [SITE, LAB]) {
      const made = planMakeComponentFromSource({ pageFile, pageSource: source, existingNames: [], ...place(source, '<li') });
      const result = detach(made.files[1].afterSource!, made.files[0].afterSource!, { file: 'Li', pageFile, ...(pageFile === LAB && { main: { usedElsewhere: false } }) })!;
      expect(result.page).toBe(source);
      expect(result.files).toEqual(pageFile === LAB ? { 'src/components/Li.astro': null } : {});
    }
  });

  it.each([
    ['pre', '<div>\n  <pre>a\n b</pre>\n</div>'],
    ['textarea', '<div>\n  <textarea>a\n b</textarea>\n</div>'],
    ['is:raw', '<div>\n  <p is:raw>a\n b</p>\n</div>'],
    ['a class that shows spaces', '<div class="whitespace-pre-line">\n  <p>a</p>\n</div>'],
    ['a text in code', '<div>\n  <p>{`a\n b`}</p>\n</div>'],
  ])('lines do not shift where that shows: %s', (_, markup) => {
    expect(detach(page(HEAD, `<main>\n  <Button />\n</main>`), `${markup}\n`)!.page).toBe(`---\n---\n<main>\n  ${markup}\n</main>\n`);
  });
  it('a deeper component shifts back, empty lines stay empty', () => {
    expect(detach(page(HEAD, `<main>\n  <Button />\n</main>`), '    <div>\n\n      <p>a</p>\n    </div>\n')!.page)
      .toBe('---\n---\n<main>\n  <div>\n\n    <p>a</p>\n  </div>\n</main>\n');
  });
});

describe('no Detach', () => {
  it.each([
    ['data of its own', page(importOf('LatestPosts'), '<LatestPosts />'), 0],
    ['one of two, with content', page(importOf('LatestPosts'), '<main>\n  <LatestPosts />\n  <LatestPosts class="mt-4"><p slot="x">LatestPosts</p></LatestPosts>\n</main>'), 1],
  ])('for %s', (_, source, nth) => {
    for (const component of [POSTS, withDeletedMark(POSTS, null), crlf(POSTS)]) expect(detach(source, component, { file: 'LatestPosts', nth })).toBeNull();
    expect(detach(crlf(source), POSTS, { file: 'LatestPosts', nth })).toBeNull();
  });
});

// Astro loads styles in the order of the imports, and the last of two equal rules wins.
describe('the order of the styles', () => {
  const LAYOUT = importOf('Layout'), TITLE = importOf('Title');
  const box = "---\nimport Icon from './Icon.astro';\nimport Title from './Title.astro';\n---\n<div><Icon /><Title /></div>\n";
  const icons = `${importOf('Icon')}\n${TITLE}`;

  it.each([
    ['new ones', `${LAYOUT}\n${importOf('Box')}\nimport '../late.css';`, `${LAYOUT}\n${icons}\nimport '../late.css';`],
    ['one the page has before', `${TITLE}\n${LAYOUT}\n${importOf('Box')}`, `${TITLE}\n${LAYOUT}\n${importOf('Icon')}`],
    ['one the page has after others', `${importOf('Box')}\n${LAYOUT}\nimport '../late.css';\n${TITLE}\nconst a = 1;`, `${icons}\n${LAYOUT}\nimport '../late.css';\nconst a = 1;`],
    ['those the page has in another order', `${LAYOUT}\n${importOf('Box')}\n${TITLE}\n${importOf('Icon')}`, `${LAYOUT}\n${icons}`],
  ])('what the layers use is imported where the component was: %s', (_, head, after) => {
    expect(detach(page(head, '<Layout><Box /></Layout>'), box, { file: 'Box' })!.page).toBe(page(after, '<Layout><div><Icon /><Title /></div></Layout>'));
  });
  it('nothing moves while the component is still imported', () => {
    const head = `${importOf('Box')}\n${LAYOUT}\n${icons}`;
    expect(detach(page(head, '<Box /><Box />'), box, { file: 'Box' })!.page).toBe(page(head, '<div><Icon /><Title /></div><Box />'));
  });
});

describe('component pages', () => {
  const BOARD = `${HEAD}\n// @sq-page-name Lab\n// @sq-main Button`;
  it('one layer that takes the place becomes plain, and the main stays', () => {
    const result = detach(page(BOARD, '<Button class="absolute left-[1px]" />\n<Button class="absolute left-[9px]" />'), BUTTON, { nth: 1, pageFile: LAB })!;
    expect(result.page).toBe(page(BOARD, '<Button class="absolute left-[1px]" />\n<button class="p-2 absolute left-[9px]">\n  <b>Buy</b>\n</button>'));
  });
  it.each([
    ['a layer that takes no class', '<p>x</p>\n'],
    ['one inside takes it', '---\nconst { class: className } = Astro.props;\n---\n<div><p class={className}>x</p></div>\n'],
    ['two layers', '---\nconst { class: className } = Astro.props;\n---\n<p class={className}>x</p>\n<p>y</p>\n'],
  ])('null: %s', (_, component) => {
    for (const attr of ['', ' class="absolute"']) {
      expect(detach(page(BOARD, `<Button />\n<Button${attr} />`), component, { nth: 1, pageFile: LAB })).toBeNull();
    }
    expect(detach(page(HEAD, '<Button />'), component)).not.toBeNull();
  });
  it('never makes another component inside it the main', () => {
    const head = `${HEAD}\n${importOf('Icon')}\n// @sq-main Button\n// @sq-main Icon`;
    const component = "---\nimport Icon from './Icon.astro';\nconst { class: className } = Astro.props;\n---\n<p class={className}><Icon /></p>\n";
    expect(detach(page(head, '<Button />\n<Button />\n<Icon />'), component, { nth: 1, pageFile: LAB })).toBeNull();
    expect(detach(page(head, '<Button />\n<Icon />\n<Button />'), component, { nth: 1, pageFile: LAB })).not.toBeNull();
    expect(detach(page(head, '<Button />\n<Icon />'), component, { pageFile: LAB, main: { usedElsewhere: false } })).toBeNull();
  });
});

describe('a post card in a blog list', () => {
  const card = '---\nconst { post } = Astro.props;\n---\n<h2>{post.title}</h2>\n';
  const list = (inner: string) => page(`import { getCollection } from 'astro:content';\nimport BlogSlot from '../components/BlogSlot.astro';\n${importOf('BlogCard')}\nconst posts = (await getCollection('blog'));`,
    `<BlogSlot>\n  <Fragment slot="posts">\n    ${inner}\n  </Fragment>\n</BlogSlot>`);
  it.each([
    ['as the plan writes it', '{posts.map((post) => (<BlogCard post={post} />))}'],
    ['with its link', '{posts.map((post) => <a href={`/blog/${post.id}`} class="block" data-sq-post-slug={post.id}><BlogCard post={post} /></a>)}'],
    ['written by hand', '{posts.length > 0 ? posts.filter(Boolean).map((post, i) => { return <li><BlogCard n={i} post={post}></BlogCard></li>; }) : <p>None</p>}'],
  ])('null: %s', (_, inner) => {
    expect(detach(list(inner), card, { file: 'BlogCard' })).toBeNull();
  });
  it('the same card outside the list is plain', () => {
    const source = page(`${importOf('BlogCard')}\nconst posts = [];`, '{posts.map((post) => (<BlogCard post={post} />))}');
    expect(detach(source, card, { file: 'BlogCard' })!.page).toBe(page('const posts = [];', '{posts.map((post) => (<h2>{post.title}</h2>))}'));
  });
});

describe('the tag that is meant', () => {
  it('imported under another name', () => {
    const source = page(importOf('Btn', 'Button'), '<Btn label="Go" />');
    expect(detach(source, BUTTON, { tag: 'Btn' })!.page).toBe('---\n---\n<button class="p-2">\n  <b>Go</b>\n</button>\n');
  });
  it('the second of two on one line', () => {
    const source = page(importOf('Tag'), '<Tag /><Tag />');
    expect(detach(source, '<i>x</i>\n', { file: 'Tag', nth: 1 })!.page).toBe(page(importOf('Tag'), '<Tag /><i>x</i>'));
  });
  it('from a file that names several', () => {
    const plain = '<button class="p-2">\n  <b>Buy</b>\n</button>', two = "import { Button, Card } from '../components';";
    expect(detach(page("import { Button } from '../components';", '<Button />'), BUTTON)!.page).toBe(`---\n---\n${plain}\n`);
    expect(detach(page(two, '<Button /><Card />'), BUTTON)!.page).toBe(page(two, `${plain}<Card />`));
  });
  it('nothing happens where another layer stands by now', () => {
    expect(detach(page('', '<button>x</button>'), BUTTON, { tag: 'button' })).toBeNull();
    expect(detach(page(importOf('Icon'), '<Icon />'), BUTTON, { tag: 'Icon' })).toBeNull();
    expect(detach(page(HEAD, '<Button />'), BUTTON, { line: 99, column: 1 })).toBeNull();
  });
});

describe('line endings and identity', () => {
  const source = page(HEAD, '<main>\n  <h1>A</h1>\n  <Button /><i>B</i>\n  <p><u>C</u></p>\n</main>');
  it.each([[true, false], [false, true], [true, true]])('Windows line endings: page %s, component %s', (onPage, inComponent) => {
    const ends = (text: string, windows: boolean) => windows ? crlf(text) : text;
    const plain = detach(ends(source, onPage), ends(BUTTON, inComponent))!;
    expect(plain.page).toBe(ends('---\n---\n<main>\n  <h1>A</h1>\n  <button class="p-2">\n    <b>Buy</b>\n  </button><i>B</i>\n  <p><u>C</u></p>\n</main>\n', onPage));
  });
  it('the layers around it stay the same layers', () => {
    const result = detach(source, BUTTON)!;
    for (const layer of ['<main>', '<h1>A', '<i>B', '<p><u>C', '<u>C']) expect(result.moved(layer)!.startsWith(layer)).toBe(true);
  });
});

describe('the main', () => {
  const gone = { main: { usedElsewhere: false }, pageFile: LAB }, kept = { main: { usedElsewhere: true }, pageFile: LAB };
  const head = `${HEAD}\n// @sq-page-name Lab\n// @sq-main Button`;
  const plain = '<button class="p-2 absolute left-[4px] top-[6px]">\n  <b>Buy</b>\n</button>';
  const tag = '<Button class="absolute left-[4px] top-[6px]" />';

  it('becomes plain, and its file goes when nothing uses it', () => {
    const after = page('// @sq-page-name Lab', plain);
    expect(detach(page(head, tag), BUTTON, gone)).toMatchObject({ page: after, files: { 'src/components/Button.astro': null }, at: ['<button'] });
    expect(detach(page(head, tag), BUTTON, kept)).toMatchObject({ page: after, files: {} });
  });
  it('its file stays while the page uses it', () => {
    const other = page(head, `${tag}\n<Button />`);
    expect(detach(other, BUTTON, gone)).toMatchObject({ page: page(`${HEAD}\n// @sq-page-name Lab`, `${plain}\n<Button />`), files: {} });
    const twice = page(`${head}\nimport Copy from '../components/Button.astro';`, `${tag}\n<Copy />`);
    expect(detach(twice, BUTTON, gone)!.files).toEqual({});
  });
  it.each([
    ['code', POSTS, '<Button />'],
    ['variants', "---\ninterface Props {\n  size?: 'S' | 'L';\n}\nconst { size = 'S', class: className } = Astro.props;\n---\n{size === 'S' && <p class={className}>s</p>}\n{size === 'L' && <p class={className}>l</p>}\n", '<Button />'],
    ['a place it does not take', '<p>x</p>\n', tag],
    ['a page without an end', BUTTON, `${tag}\n<!-- open`],
  ])('null: %s', (_, component, body) => expect(detach(page(head, body), component, gone)).toBeNull());
  it('a layer that takes no class is plain when the tag passes none', () => {
    expect(detach(page(head, '<Button />'), '<p>x</p>\n', gone)!.page).toBe(page('// @sq-page-name Lab', '<p>x</p>'));
  });

  const framed = (inner: string) => page(HEAD, `<div>\n  <h1>A</h1>\n  <div data-sq-set="Button" class="absolute left-[20px] top-[40px] p-4">\n    ${inner}\n  </div>\n  <p>B</p>\n</div>`);
  it('a section that holds nothing else goes with it, the places added up', () => {
    const result = detach(framed(tag), BUTTON, gone)!;
    expect(result.page).toBe('---\n---\n<div>\n  <h1>A</h1>\n  <button class="p-2 absolute left-[24px] top-[46px]">\n    <b>Buy</b>\n  </button>\n  <p>B</p>\n</div>\n');
    expect(result.files).toEqual({ 'src/components/Button.astro': null });
    expect(result.moved('<h1>')).toMatch(/^<h1>A/);
    expect(result.moved('<p>B')).toMatch(/^<p>B/);
    expect(detach(framed('<Button />'), BUTTON, gone)!.page).toContain('<button class="p-2 absolute left-[20px] top-[40px]">');
    expect(detach(framed('<Button />'), '<p>x</p>\n', gone)).toBeNull();
  });
  it('a section in code stays, whatever stands in it', () => {
    const inCode = (inner: string) => `{on && <div data-sq-set="Button" class="flex">${inner}</div>}`;
    expect(detach(page(`${HEAD}\nconst on = true;`, inCode('<Button />')), '<p>x</p>\n<p>y</p>\n', gone)!.page).toBe(page('const on = true;', inCode('<p>x</p>\n<p>y</p>')));
  });
  it('a section that holds more stays', () => {
    expect(detach(framed(`${tag}<i>x</i>`), '<p>x</p>\n', gone)).toBeNull();
    expect(detach(framed(`${tag}<i>x</i>`), BUTTON, gone)!.page).toBe(`---\n---\n<div>\n  <h1>A</h1>\n  <div data-sq-set="Button" class="absolute left-[20px] top-[40px] p-4">\n    ${plain.replace(/\n/g, '\n    ')}<i>x</i>\n  </div>\n  <p>B</p>\n</div>\n`);
  });
});

describe('a page that does not scan completely', () => {
  it.each([
    ['a comment without an end', '<Button />\n<!-- open'],
    ['a layer without an end', '<div>\n  <Button label="a"></Button>'],
    ['a tag the scan does not see', "{on && <>Don't <Button>x</Button></>}"],
    ['the same with a line after it', "{on && <>Don't <Button>x</Button>\n</>}"],
    ['another tag the scan does not see', "<Button />\n{on && <>Don't <Button /></>}"],
  ])('null: %s', (_, body) => {
    expect(detach(page(HEAD, body), BUTTON)).toBeNull();
    expect(detach(page(HEAD, body), BUTTON, { pageFile: LAB, main: { usedElsewhere: false } })).toBeNull();
  });
  it('null: a plain result that does not', () => {
    const component = "---\nconst { class: className } = Astro.props;\nconst { list } = Astro.props;\n---\n<ul class={className}>{list.map(x => <>Don't</>)}</ul>\n";
    const source = page(`${HEAD}\nconst list = [];`, '<Button list={list} />');
    expect(detach(source, component)).toBeNull();
    expect(detach(source, component, { pageFile: LAB, main: { usedElsewhere: false } })).toBeNull();
  });
});

describe('where the result stands', () => {
  it('every outermost layer', () => {
    const result = detach(page(HEAD, '<main>\n  <Button />\n</main>'), "---\nimport Icon from './Icon.astro';\n---\n<h2>a<b>c</b></h2>\n<p>{on && <>x</>}</p><Icon />\n".replace('{on && <>x</>}', '{[1].map(() => <>x</>)}'))!;
    expect(result.at).toEqual(['<h2', '<p', '<Icon']);
  });
  it('in code of the page', () => {
    const result = detach(page(`${HEAD}\nconst on = true;`, '{on && (\n  <Button />\n)}'), BUTTON)!;
    expect(result.page).toBe(page('const on = true;', '{on && (\n  <button class="p-2">\n    <b>Buy</b>\n  </button>\n)}'));
    expect(result.at).toEqual(['<button']);
  });
});

// Moved from the planner the main had before; what gives nothing now asserts null.
describe('Create component, then Detach on its main', () => {
  const gone = { main: { usedElsewhere: false }, pageFile: LAB }, kept = { main: { usedElsewhere: true }, pageFile: LAB };
  const make = (source: string, needle: string, nth = 0) => {
    const { componentName: name, componentPath, files } = planMakeComponentFromSource({ pageFile: LAB, pageSource: source, existingNames: [], ...place(source, needle, nth) });
    return { name, componentPath, component: files[0].afterSource!, page: files[1].afterSource! };
  };
  const back = (made: ReturnType<typeof make>, over: Partial<DetachPlanInput> & { nth?: number } = gone) =>
    detach(made.page, made.component, { file: made.name, ...over });
  /** The component with the text of its `<p>` made a property. */
  const withText = (made: ReturnType<typeof make>) => ({ ...made, component: planBindText({ componentSource: made.component, componentPath: made.componentPath, importers: [] },
    { ...place(made.component, '<p'), file: made.componentPath }, 'Label', true).files[0].afterSource! });

  it.each([
    ['a layer beside another', '---\n---\n<section class="p-4">\n  <p>Card</p>\n</section>\n<p>Plain</p>\n', '<section'],
    ['a placed layer in the artboard', '---\n// @sq-page-name Page 1\n---\n<div>\n  <p class="w-4 absolute left-[473px] top-[301px]">Hi</p>\n</div>\n', '<p'],
    ['a layer in the flow', '---\n---\n<div class="flex">\n  <p class="w-[100px]">Hi</p>\n</div>\n', '<p'],
    ['a placed layer without an artboard', '---\n---\n<p class="w-[269px] h-[101px] absolute left-[40px] top-[60px]">Type here</p>\n', '<p'],
    ['one that holds placed layers', page('// @sq-page-name Lab', '<div class="relative w-full min-h-screen">\n  <div class="w-[300px] absolute left-[80px] top-[60px]">\n    <p class="absolute left-[4px] top-[4px]">Hi</p>\n  </div>\n</div>'), '<div class="w-[300px]'],
    ['one that uses an import', page(`${importOf('Icon')}\n// @sq-page-name Lab`, '<div>\n  <a class="p-2"><Icon /></a>\n</div>'), '<a'],
    ['one after a longer name and a comment', '---\n// @sq-page-name Board\n---\n<Panel /><!-- <P /> --><p>Hello</p>\n', '<p'],
  ])('gives the exact page back, and the component goes only when unused: %s', (_, source, needle) => {
    const made = make(source, needle);
    const nth = made.page.includes('<!-- <P /> -->') ? 2 : 0; // `<Panel`, the comment, the main
    expect(back(made, { ...gone, nth })).toMatchObject({ page: source, files: { [made.componentPath]: null } });
    expect(back(made, { ...kept, nth })).toMatchObject({ page: source, files: {} });
  });

  it.each([
    ['semicolon-free import', "import P from '../components/P.astro'", '', '', true],
    ['frontmatter reference', "import P from '../components/P.astro';", 'const widgets = [P];', '', false],
    ['template reference', "import P from '../components/P.astro';", '', '<Widget item={P} />', false],
    ['second binding', "import P from '../components/P.astro';", "import Copy from '../components/P.astro';", '<Copy />', false],
    ['dynamic dependency', "import P from '../components/P.astro';", '', "{import('../components/P.astro?raw')}", false],
  ] as const)('protects remaining dependencies after binding Text and detaching with a %s', (_, declaration, code, tail, deleted) => {
    const made = withText(make('---\n---\n<p>Welcome</p>\n', '<p'));
    const result = back({ ...made, page: made.page.replace("import P from '../components/P.astro';", [declaration, code].filter(Boolean).join('\n')).replace('<P />', `<P />${tail}`) })!;
    expect(result.page).toContain('<p>Welcome</p>' + tail);
    expect(result.page).not.toContain('@sq-main');
    if (code) expect(result.page).toContain(code);
    if (code.includes('[P]') || tail.includes('{P}')) expect(result.page).toContain(declaration);
    if (deleted) expect(result.page).not.toContain('P.astro');
    expect(result.files).toEqual(deleted ? { 'src/components/P.astro': null } : {});
  });

  it.each(['', "/*\nimport P from '../components/P.astro';\n*/\n"])('keeps the file without a verified import of this path (%s)', header => {
    expect(detach(`---\n// @sq-main P\n${header}---\n<P />`, '<p>Hello</p>', { file: 'P', ...gone }))
      .toMatchObject({ page: `---\n${header}---\n<p>Hello</p>`, files: {} });
  });
  it('null: the name is imported from another file', () => {
    expect(detach("---\n// @sq-main P\nimport P from '../other/P.astro';\n---\n<P />", '<p>Hello</p>', { file: 'P', ...gone })).toBeNull();
  });

  it('leaves an earlier instance alone when detaching a legacy framed main', () => {
    expect(detach('<P />\n<div data-sq-set="P"><P /></div>\n', '<p>Hello</p>', { file: 'P', nth: 1, ...gone })).toMatchObject({ page: '<P />\n<p>Hello</p>\n', files: {} });
  });
  it('keeps a section that holds other layers and replaces only the usage', () => {
    const framed = (inner: string) => `<div data-sq-set="P" class="absolute left-[24px] top-[44px]">\n  ${inner}\n  <span>Note</span>\n</div>\n`;
    expect(detach(`---\n${importOf('P')}\n---\n${framed('<P class="absolute left-[16px] top-[16px]" />')}`, '---\nconst { class: className } = Astro.props;\n---\n<p class:list={["w-4", className]}>Hi</p>\n', { file: 'P', ...gone })!.page)
      .toBe(`---\n---\n${framed('<p class="w-4 absolute left-[16px] top-[16px]">Hi</p>')}`);
  });

  const bound = ['---', '// @sq-props', 'interface Props {', '  class?: string;', '  show?: boolean;', '  label?: string;', '}',
    "const { label = 'A --- B & C', show = true, class: className } = Astro.props;", '---', '{show && <p class:list={["px-2", className]}>{label}</p>}', ''].join('\n');
  it('writes the defaults of its properties out', () => {
    expect(detach('---\n// @sq-main P\n---\n<P class="absolute" />\n', bound, { file: 'P', ...kept })).toMatchObject({ page: '---\n---\n<p class="px-2 absolute">A --- B &amp; C</p>\n', files: {} });
  });
  it('keeps literal overrides; null for a value the page does not have', () => {
    const component = "---\ninterface Props {\n  show?: boolean;\n  label?: string;\n}\nconst { label = 'Hello', show = true } = Astro.props;\n---\n<div>{show && <p>{label}</p>}</div>";
    const main = (attrs: string) => detach(`---\n// @sq-main P\n---\n<P ${attrs} />`, component, { file: 'P', ...gone });
    expect(main('show={false} label="Buy"')!.page).toBe('---\n---\n<div>{false && <p>Buy</p>}</div>');
    expect(main('label={title}')).toBeNull();
  });

  it('after a text and an on/off property the visible content stays', () => {
    const source = '---\n---\n<p class="text-xl absolute left-[3px]">Welcome &copy; --- &mdash; Sue</p>\n';
    const made = make(source, '<p');
    const input = (componentSource: string) => ({ componentSource, componentPath: made.componentPath, importers: [] });
    const p = (text: string) => ({ ...place(text, '<p'), file: made.componentPath });
    const added = planAddTextProperty(input(made.component), 'Label').files[0].afterSource!;
    const text = planBindText(input(added), p(added), 'Label').files[0].afterSource!;
    const component = planBindBoolean(input(text), p(text), 'Show', true).files[0].afterSource!;
    expect(back({ ...made, component })).toMatchObject({ page: source.replace('&copy;', '©').replace('&mdash;', '—'), files: { [made.componentPath]: null } });
  });

  describe('mixed bound content', () => {
    const source = ['---', '// @sq-props', 'interface Props {', '  class?: string;', '  Show?: boolean;', '  Label?: string;', '}',
      "const { Label = 'Welcome', Show = true, class: className } = Astro.props;", '---', '<div class:list={["px-2", className]}>{Show && <p>{Label}</p>}</div>'].join('\n');
    const main = (tag: string, component = source) => detach(page(`// @sq-main P\n${importOf('P')}`, tag), component, { file: 'P', ...gone });
    const plain = (inner: string, classes = 'px-2') => `---\n---\n<div class="${classes}">${inner}</div>\n`;
    it('is written out', () => {
      expect(main('<P />')).toMatchObject({ page: plain('<p>Welcome</p>'), files: { 'src/components/P.astro': null } });
      expect(main('<P Label="© Tom & Sue" class="bg-red-500" />')!.page).toBe(plain('<p>© Tom &amp; Sue</p>', 'px-2 bg-red-500'));
    });
    it.each([
      ['a character reference: Astro versions show it differently', '<P Label="&copy; Tom &amp; Sue" class="bg-red-500" />', source],
      ['a default from code', '<P />', source.replace("'Welcome'", 'getTitle()')],
      ['an on/off default from code', '<P />', source.replace('Show = true', 'Show = enabled')],
      ['a value the page does not have', '<P {Label} />', source],
      ['a spread', '<P {...props} />', source],
      ['classes from code', '<P class={styles} />', source],
    ])('null: %s', (_, tag, component) => expect(main(tag, component)).toBeNull());
    it.each([
      ['a property used in code', '<P />', source.replace('{Label}', '{Label.toUpperCase()}'), `<p>{"Welcome".toUpperCase()}</p>`],
      ['content it has no slot for', '<P>Slot</P>', source, '<p>Welcome</p>'],
      ['an attribute it never reads', '<P title="Keep" />', source, '<p>Welcome</p>'],
    ])('refused before, plain now: %s', (_, tag, component, inner) => expect(main(tag, component)!.page).toBe(plain(inner)));
  });

  it('keeps marker-like lines in bound text when removing the main', () => {
    // A text of several lines stays a string in code, so the P in it keeps the import and the file.
    expect(back(withText(make('---\n---\n<p>Example:\n// @sq-main P\nEnd</p>\n', '<p'))))
      .toMatchObject({ page: page(importOf('P'), '<p>{"Example:\\n// @sq-main P\\nEnd"}</p>'), files: {} });
  });

  const HEAD_P = `---\n// @sq-main P\n${importOf('P')}\n---\n`;
  it.each([
    '<textarea><script></textarea>', '<title><script></title>', '<textarea is:raw><!--</textarea>',
    '<pre is:raw><script></pre>', '<div is:raw><!--</div>', '<span>İstanbul İstanbul</span><style></style>',
  ])('keeps the import and the file when another usage follows %s', text => {
    expect(detach(`${HEAD_P}<P />${text}<P />`, '<p>Welcome</p>', { file: 'P', ...gone }))
      .toMatchObject({ page: `---\n${importOf('P')}\n---\n<p>Welcome</p>${text}<P />`, files: {} });
  });
  it.each(['<textarea>unfinished', '<script>unfinished', '<!-- unfinished'])('null: a page that ends in %s', text => {
    expect(detach(`${HEAD_P}<P />${text}<P />`, '<p>Welcome</p>', { file: 'P', ...gone })).toBeNull();
  });
  it.each(['Script', 'Style'])('keeps the import and the usage inside a %s component', wrapper => {
    const rest = `<${wrapper}><P /></${wrapper}>`, imports = `${importOf('P')}\n${importOf(wrapper)}`;
    expect(detach(`---\n// @sq-main P\n${imports}\n---\n<P />${rest}`, '<p>Welcome</p>', { file: 'P', ...gone }))
      .toMatchObject({ page: `---\n${imports}\n---\n<p>Welcome</p>${rest}`, files: {} });
  });

  it('never restores the place inside a raw example', () => {
    const component = '<pre is:raw><p class:list={["px-2", className]}>Example</p></pre>';
    expect(detach('<P />', component, { file: 'P', ...gone })).toBeNull(); // plain before: a name in it the component never declares
    expect(detach('<P class="absolute" />', component, { file: 'P', ...gone })).toBeNull();
  });
  it('detaches the real main after a text example and leaves the example unchanged', () => {
    const text = '<textarea><P /></textarea><pre is:raw><P /></pre>';
    expect(detach(`${HEAD_P}${text}<P />`, '<p>Welcome</p>', { file: 'P', nth: 2, ...gone }))
      .toMatchObject({ page: `---\n---\n${text}<p>Welcome</p>`, files: { 'src/components/P.astro': null } });
  });
  it('detaches one usage of several and keeps the import for the rest', () => {
    expect(detach(page(importOf('Tag'), '<Tag />\n<p>Mid</p>\n<Tag />'), '---\n---\n<span>Tag</span>\n', { file: 'Tag', ...gone }))
      .toMatchObject({ page: page(importOf('Tag'), '<span>Tag</span>\n<p>Mid</p>\n<Tag />'), files: {} });
  });
  it('null: a page that does not use the component', () => {
    expect(planDetachInstance({ pageFile: LAB, pageSource: '<div />\n', line: 1, column: 1, componentPath: 'src/components/Section.astro', componentSource: '<div />\n', ...gone })).toBeNull();
  });
});
