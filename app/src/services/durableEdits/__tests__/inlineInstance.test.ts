import { describe, expect, it } from 'vitest';
import { scanTemplate, splitFrontmatter } from '@/store/seo/astroScan';
import { planMakeComponentFromSource, stylesReaching } from '../componentPage';
import { inlineInstance } from '../inlineInstance';

const C = (frontmatter: string, body: string) => (frontmatter ? `---\n${frontmatter}\n---\n${body}\n` : `${body}\n`);
const PAGE = "import Icon from '../components/Icon.astro';\nconst post = {}, page = {}, a = null, b = {}, i = 1, now = () => 1, posts = [], rating = 2, on = true;";

/** Detach the first component tag of `usage`; `around` puts it somewhere on the page. */
function inlined(component: string, usage: string, around = (tag: string) => tag, head = PAGE, inner?: ReadonlyMap<string, string>) {
  const pageSource = `---\n${head}\n---\n${around(usage)}\n`;
  const start = pageSource.indexOf(usage, splitFrontmatter(pageSource)!.templateStart);
  const tag = scanTemplate(pageSource, splitFrontmatter(pageSource)!.templateStart).tags.find(t => t.start === start)!;
  const before = JSON.stringify(tag);
  const result = inlineInstance({ componentPath: 'src/components/B.astro', componentSource: component, pageFile: 'src/pages/index.astro', pageSource, tag, inner });
  expect(JSON.stringify(tag)).toBe(before);
  return result;
}
/** The same for a component that imports nothing its markup uses. */
function detach(...args: Parameters<typeof inlined>) {
  const result = inlined(...args);
  if (result) expect(result.imports).toEqual([]);
  return result && result.markup;
}

const BUTTON = C("interface Props {\n  label?: string;\n}\nconst { label = 'Buy' } = Astro.props;", '<button class="p-2">{label}</button>');
const typed = (name: string, type = 'any') => `interface Props {\n  ${name}?: ${type};\n}\nconst { ${name} } = Astro.props;`;
const LABEL = 'const { label } = Astro.props;';

describe('an instance as plain markup', () => {
  const link = C('const { class: className } = Astro.props;', '<a class:list={["p-2", className]}>Go</a>');
  const heading = C('', '<h2 class={Astro.props.h2Class ?? "text-xl"}>{Astro.props.h2Text ?? "Hi"}</h2>');
  const item = C('const { post } = Astro.props;', '<li>{post.title}</li>');
  it.each([
    ['a default', BUTTON, '<B />', '<button class="p-2">Buy</button>'],
    ['a text with a bare &', BUTTON, '<B label="Pay & go" />', '<button class="p-2">Pay &amp; go</button>'],
    ['a text with signs', BUTTON, '<B label={"a < {b}"} />', '<button class="p-2">a &lt; &#123;b&#125;</button>'],
    ['a class passed on', link, '<A class="absolute left-[10px]" />', '<a class="p-2 absolute left-[10px]">Go</a>'],
    ['no class', link, '<A />', '<a class="p-2">Go</a>'],
    ['changes made on the instance', heading, '<H h2Class="text-4xl" />', '<h2 class="text-4xl">Hi</h2>'],
    ['an image', C('', '<img src={Astro.props.imgSrc ?? "/a.jpg"} alt="A" />'), '<I imgSrc="/b.jpg" />', '<img src="/b.jpg" alt="A" />'],
    ['live data', item, '<Li post={post} />', '<li>{post.title}</li>'],
    ['live data in brackets', item, '<Li post={a ?? b} />', '<li>{(a ?? b).title}</li>'],
    ['an optional chain in brackets', item, '<Li post={a?.b} />', '<li>{(a?.b).title}</li>'],
    ['live data keeps the default', C("const { title: heading = 'Hi' } = Astro.props;", '<h1>{heading}</h1>'), '<T title={page.title} />', "<h1>{page.title === undefined ? 'Hi' : page.title}</h1>"],
    ['live data without a default', C('const { title: heading } = Astro.props;', '<h1>{heading}</h1>'), '<T title={page.title} />', '<h1>{page.title}</h1>'],
    ['an address', C('const { url } = Astro.props;', '<a href={url}>x</a>'), '<L url="/x" />', '<a href="/x">x</a>'],
    ['two layers', C('', '<p>1</p>\n<p>2</p>'), '<R />', '<p>1</p>\n<p>2</p>'],
  ])('%s', (_, component, tag, markup) => expect(detach(component, tag)).toBe(markup));
});

describe('what Create writes for a list item', () => {
  const body = '<li class:list={["py-2", className]} data-n={i}>{post.title}</li>';
  it.each([
    'const { class: className } = Astro.props;\nconst { i, post } = Astro.props;',
    'export interface Props { i: number; post: { title?: string } }\nconst { class: className, i, post }: Props = Astro.props;',
    "import type { Post } from '../types';\ntype Props = { i: number; post: Post };\nconst { class: className, i, post } = Astro.props as Props;",
    '// @sq-props\n/* x */ const { "class": className, i, post, } = Astro.props',
  ])('%s', head => expect(detach(C(head, body), '<Li i={i} post={post} />')).toBe('<li class="py-2" data-n={i}>{post.title}</li>'));
});

describe('shapes of attributes', () => {
  it.each([
    ['shorthand on the tag', BUTTON, '<B {on} />', '<button class="p-2">Buy</button>'],
    ['shorthand on the tag, read', C('const { post } = Astro.props;', '<p>{post}</p>'), '<B {post} />', '<p>{post}</p>'],
    ['shorthand in the component', C('const { href } = Astro.props;', '<a {href}>x</a>'), '<B href="/x" />', '<a href="/x">x</a>'],
    ['shorthand in the component, live', C('const { href } = Astro.props;', '<a {href}>x</a>'), '<B href={page.url} />', '<a href={page.url}>x</a>'],
    ['a template text', BUTTON, '<B label=`Go` />', '<button class="p-2">Go</button>'],
    ['a live template text', C(LABEL, '<p>{label}</p>'), '<B label=`${page.a} x` />', '<p>{`${page.a} x`}</p>'],
    ['no value', C(typed('open', 'boolean'), '<i data-open={open}>x</i>'), '<B open />', '<i data-open={true}>x</i>'],
    ['Astro.props without a fallback', C('', '<p>{Astro.props.label}</p>'), '<B label="Hi" />', '<p>Hi</p>'],
    ['an optional one not passed', C(typed('href', 'string'), '<a href={href}>x</a>'), '<B />', '<a>x</a>'],
    ['one the component never reads', BUTTON, '<B other={now()} data-x="1" />', '<button class="p-2">Buy</button>'],
    ['one attribute from code only', C(LABEL, '<input disabled={label} />'), '<B label="" />', '<input disabled={""} />'],
    ['className', C(LABEL, '<p className={label}>x</p>'), '<B label="a" />', '<p className={"a"}>x</p>'],
    ['a tag with a dash', C(LABEL, '<my-el data-a={label}>x</my-el>'), '<B label={"a & b"} />', '<my-el data-a={"a & b"}>x</my-el>'],
    ['class names Tailwind has to find', C('const { class: className } = Astro.props;', '<p class={className}>x</p>'), '<B class="[&>p]:mt-2" />', '<p class="[&>p]:mt-2">x</p>'],
  ])('%s', (_, component, tag, markup) => expect(detach(component, tag)).toBe(markup));

  it('a place, or relative without one', () => {
    const root = C('const { class: className } = Astro.props;', `<div class:list={["w-4", className ?? 'relative']}>x</div>`);
    expect(detach(root, '<D />')).toBe('<div class="w-4 relative">x</div>');
    expect(detach(root, '<D class="absolute left-[1px]" />')).toBe('<div class="w-4 absolute left-[1px]">x</div>');
  });

  it('a guard: on drops it, off stays', () => {
    const guarded = C("interface Props {\n  show?: boolean;\n}\nconst { show = true } = Astro.props;", '<div>{show && <p>x</p>}</div>');
    expect(detach(guarded, '<G />')).toBe('<div><p>x</p></div>');
    expect(detach(guarded, '<G show={false} />')).toBe('<div>{false && <p>x</p>}</div>');
    expect(detach(guarded, '<G show={on} />')).toBe('<div>{(on === undefined ? true : on) && <p>x</p>}</div>');
  });

  it('object shorthand is written out', () => {
    expect(detach(C('const { post } = Astro.props;', '<p>{JSON.stringify({ post })}</p>'), '<B post={page.x} />')).toBe('<p>{JSON.stringify({ post: page.x })}</p>');
  });
});

// Review Focus 2.
describe('a text shows the same', () => {
  const text = 'a & b < c {d} } "e" \'f\' &amp; \u00a0g';
  const usage = `<B label={${JSON.stringify(text)}} />`;
  const dom = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.firstElementChild!;
  it('in a layer', () => {
    const markup = detach(C(LABEL, '<p>{label}</p>'), usage)!;
    expect(markup).not.toMatch(/[{}]/);
    expect(dom(markup).textContent).toBe(text);
  });
  it('in an HTML attribute', () => {
    expect(dom(detach(C(LABEL, '<p title={label}>x</p>'), usage)!).getAttribute('title')).toBe(text);
  });
  it('in a component attribute', () => {
    const icon = C(LABEL, '<p><Icon label={label} /></p>');
    expect(detach(icon, usage)).toBe(`<p><Icon label={${JSON.stringify(text)}} /></p>`);
    expect(detach(icon, '<B label="plain" />')).toBe('<p><Icon label="plain" /></p>');
  });
  it('spaces and line breaks Astro would fold stay in code', () => {
    const p = C(LABEL, '<p>{label}</p>');
    expect(detach(p, '<B label={"a\\nb"} />')).toBe('<p>{"a\\nb"}</p>');
    expect(detach(p, '<B label="a  b" />')).toBe('<p>{"a  b"}</p>');
    expect(detach(p, '<B label=" a" />')).toBe('<p>{" a"}</p>');
    expect(detach(C(LABEL, '<p>\n  Hi\n  {label}\n</p>'), '<B label="Bo" />')).toBe('<p>\n  Hi\n  {"Bo"}\n</p>');
    expect(detach(C(LABEL, '<p class="whitespace-pre-line">\n  {label}\n</p>'), '<B label="Bo" />')).toBe('<p class="whitespace-pre-line">\n  {"Bo"}\n</p>');
    expect(detach(C(LABEL, '<p>\n  Hi {label}\n</p>'), '<B label="Bo" />')).toBe('<p>\n  Hi Bo\n</p>');
  });
  it('two values on two lines', () => {
    expect(detach(C('const { a, b } = Astro.props;', '<p>\n  {a}\n  {b}\n</p>'), '<B a="x" b="y" />')).toBe('<p>\n  {"x"}\n  {"y"}\n</p>');
  });
  it('a backslash in a component attribute is written in code', () => {
    expect(detach(C(LABEL, '<p><Icon name={label} /></p>'), '<B label={"C:\\\\new"} />')).toBe('<p><Icon name={"C:\\\\new"} /></p>');
    expect(detach(C(LABEL, '<my-el data-a={label}>x</my-el>'), '<B label={"C:\\\\new"} />')).toBe('<my-el data-a={"C:\\\\new"}>x</my-el>');
  });
  it('a value beside a comment stays in code: Astro drops the space between a text and a comment', () => {
    expect(detach(C(LABEL, '<p>{label} <!-- c --></p>'), '<B label="x" />')).toBe('<p>{"x"} <!-- c --></p>');
    expect(detach(C(LABEL, '<p><!-- c --> {label}</p>'), '<B label="x" />')).toBe('<p><!-- c --> {"x"}</p>');
    expect(detach(C(LABEL, '<p>{label}<!-- c --> <b>x</b></p>'), '<B label="" />')).toBe('<p>{""}<!-- c --> <b>x</b></p>');
  });
  it('a class with quotes in it', () => {
    const root = C('const { class: className } = Astro.props;', '<p class={className}>x</p>');
    expect(detach(root, `<B class={'a content-["x"]'} />`)).toBe(`<p class='a content-["x"]'>x</p>`);
    expect(detach(root, `<B class={"a content-['x']"} />`)).toBe(`<p class="a content-['x']">x</p>`);
  });
  it('a sign before it does not read on into it', () => {
    expect(detach(C(LABEL, '<p>&{label}</p>'), '<B label="lt;" />')).toBe('<p>&{"lt;"}</p>');
  });
});

describe('nothing is missed (R4)', () => {
  it.each(['show', 'show={true}', 'show={false}'])('an apostrophe in a fragment: %s', attr => {
    const markup = detach(C('const { show, label } = Astro.props;', "<div>{show && <>Don't {label}</>}</div>"), `<B ${attr} label="go" />`);
    expect(markup).toBe(attr.includes('false') ? "<div>{false && <>Don't go</>}</div>" : "<div>Don't go</div>");
  });
  it('less than is no tag', () => {
    const stars = (sign: string) => C('const { rating } = Astro.props;', `<div>{[1, 2].map((i) => i${sign}rating && <img src="/s.svg" />)}</div>`);
    expect(detach(stars('<'), '<S rating={3} />')).toBeNull();
    expect(detach(stars(' < '), '<S rating={3} />')).toBe('<div>{[1, 2].map((i) => i < 3 && <img src="/s.svg" />)}</div>');
  });
  it('an apostrophe in one branch does not hide the next', () => {
    expect(detach(C('const { on, label } = Astro.props;', "<p>{on ? <b>Don't</b> : <i>{label}</i>}</p>"), '<B on={page.x} label="go" />'))
      .toBe("<p>{page.x ? <b>Don't</b> : <i>go</i>}</p>");
  });
  it('a name the page does not have', () => {
    expect(detach(C(LABEL, '<p>{label}</p>'), '<B label={missing} />')).toBeNull();
    expect(detach(C(LABEL, '<p>{label}{other}</p>'), '<B label="x" />')).toBeNull();
    expect(detach(C(LABEL, '<p>{label}</p>'), '<B label={p.x} />', tag => `<ul>{posts.map((p) => ${tag})}</ul>`)).toBe('<p>{p.x}</p>');
  });
});

// What the editor writes when an instance of a component made by ⌥⌘K gets a colour of its own.
describe('classes changed on the instance, in front of a list', () => {
  const head = 'const { class: className } = Astro.props;';
  const tint = C(head, '<p class:list={Astro.props.pClass ?? (["w-4 bg-blue-100", className])}>x</p>');
  it.each([
    ['the instance that was changed', '<B pClass="w-4 bg-red-500" />', '<p class="w-4 bg-red-500">x</p>'],
    ['another instance', '<B />', '<p class="w-4 bg-blue-100">x</p>'],
    ['another instance with a place', '<B class="mt-2" />', '<p class="w-4 bg-blue-100 mt-2">x</p>'],
    // The page shows no place either: what is changed stands for the whole list.
    ['changed, with a place', '<B class="mt-2" pClass="w-4" />', '<p class="w-4">x</p>'],
  ])('%s', (_, tag, markup) => expect(detach(tint, tag)).toBe(markup));

  it.each([
    ['live classes', tint, '<B pClass={page.x} />'],
    ['a value that is no text', tint, '<B pClass />'],
    ['more behind the list', C(head, '<p class:list={Astro.props.pClass ?? (["a"]) ?? ["b"]}>x</p>'), '<B />'],
    ['two brackets', C(head, '<p class:list={Astro.props.pClass ?? (["a"]).concat(["b"])}>x</p>'), '<B pClass="c" />'],
    ['a list that reads something else', C('', '<p class:list={Astro.props.pClass ?? (["a", other])}>x</p>'), '<B />'],
  ])('%s gives null', (_, component, tag) => expect(detach(component, tag)).toBeNull());
});

// From the review of 923016d, then R26: filled in only as `value ?? literal`, with nothing behind it.
describe('a value before ??', () => {
  const active = 'const { active } = Astro.props;';
  it.each([
    ['a class', C(active, "<p class={active ?? false ? 'on' : 'off'}>x</p>")],
    ['a text', C(active, "<p>{active ?? false ? 'on' : 'off'}</p>")],
    ['class:list', C(active, `<p class:list={["a", active ?? false ? 'on' : 'off']}>x</p>`)],
    ['a tag with a dash', C(active, "<my-el data-a={active ?? false ? 'on' : 'off'}>x</my-el>")],
    ['Astro.props', C('', "<p class={Astro.props.active ?? false ? 'on' : 'off'}>x</p>")],
    ['a default', C("const { active = 'z' } = Astro.props;", "<p class={active ?? false ? 'on' : 'off'}>x</p>")],
    ['a guard', C(active, '<p>{active ?? false ? 0 : 1 && <b>x</b>}</p>')],
    ['a comma', C(active, '<p>{active ?? "a", "b"}</p>')],
    ['one more ??', C(active, '<p>{active ?? active ?? "c"}</p>')],
    ['brackets around it', C(active, '<p>{(active ?? "a").length}</p>')],
    ['brackets around the value', C(active, "<p>{(active) ?? false ? 'on' : 'off'}</p>")],
    ['a call around it', C(active, '<p>{String(active ?? "a")}</p>')],
    ['a template text around it', C(active, '<p title={`${active ?? "a"} b`}>x</p>')],
    ['a value that is no literal', C(active, '<p>{active ?? [1]}</p>')],
  ])('with more code gives null: %s', (_, component) => {
    expect(detach(component, '<B active="yes" />')).toBeNull();
    expect(detach(component, '<B active={page.x} />')).toBeNull();
  });
  it('with one literal behind it', () => {
    const one = C(active, '<p class={active ?? "c"}>{active ?? 0}</p>');
    expect(detach(one, '<B active="x" />')).toBe('<p class="x">x</p>');
    expect(detach(one, '<B active={page.x} />')).toBe('<p class={page.x ?? "c"}>{page.x ?? 0}</p>');
    const list = C(active, '<p class:list={["a", active ?? "c"]}>x</p>');
    expect(detach(list, '<B active={page.x} />')).toBe('<p class:list={["a", page.x ?? "c"]}>x</p>');
  });
});

// From the review of 0a771e2: what starts like a list or an object may still be undefined.
describe('a default beside a passed lookup', () => {
  const guarded = C('const { show = true } = Astro.props;', '<p>{show && <b>x</b>}</p>');
  it.each([
    ['a map', "{ s: 'Small', m: 'Big' }[page.size]"],
    ['a field', "{ s: 'Small' }.q"],
    ['a place in a list', '[a, page.size][0]'],
    ['a sign of a text', '`ab`[i]'],
  ])('%s keeps it', (_, code) => {
    const value = `(${code})`;
    expect(detach(BUTTON, `<B label={${code}} />`)).toBe(`<button class="p-2">{${value} === undefined ? 'Buy' : ${value}}</button>`);
    expect(detach(guarded, `<B show={${code}} />`)).toBe(`<p>{(${value} === undefined ? true : ${value}) && <b>x</b>}</p>`);
  });
  it('a search in a list is a call: null', () => {
    expect(detach(BUTTON, '<B label={[page.a, page.b].find(Boolean)} />')).toBeNull();
  });
  it('a list, an object or a text written on the tag is never undefined', () => {
    expect(detach(BUTTON, '<B label={[page.a, "]"]} />')).toBe('<button class="p-2">{([page.a, "]"])}</button>');
    expect(detach(BUTTON, '<B label={{ a: [page.a] }} />')).toBe('<button class="p-2">{({ a: [page.a] })}</button>');
    expect(detach(BUTTON, '<B label=`${page.a} x` />')).toBe('<button class="p-2">{`${page.a} x`}</button>');
  });
});

describe('a property name taken again by a parameter', () => {
  const two = (body: string) => C('const { n, list } = Astro.props;', body);
  it.each([
    ['a return type', two('<ul>{list.map((n): any => <li>{n.title}</li>)}</ul>')],
    ['a return type that asks', two('<p>{list.filter((n): boolean => !!n.title).length}</p>')],
    ['a return type with brackets', two('<p>{list.map((n): { a: any } => ({ a: n })).length}</p>')],
    ['typed and taken apart', two('<p>{list.map(({ n }: any, i: number): any => n)}</p>')],
    ['brackets in brackets', two('<p>{list.map((n = String(String(1))) => n)}</p>')],
    ['a method', two('<p>{({ go(n) { return n } }).go(3)}</p>')],
    ['a method with a return type', two('<p>{({ go(n): any { return n } }).go(3)}</p>')],
    ['the name of a method', two('<p>{({ n() { return 1 } }).n()}</p>')],
    ['a function with a return type', two('<p>{list.map(function (n): any { return n })}</p>')],
    ['in an attribute', two('<p title={list.map((n): any => n.title).join()}>x</p>')],
  ])('%s gives null', (_, component) => {
    expect(detach(component, '<B n={page.a} list={posts} />')).toBeNull();
    expect(detach(component, '<B n="x" list={posts} />')).toBeNull();
  });
  it('a passed name such a parameter takes', () => {
    expect(detach(two('<p>{({ go(post) { return n } }).go(3)}</p>'), '<B n={post} list={posts} />')).toBeNull();
  });
  it('brackets in a condition are no parameters', () => {
    expect(detach(two('<p>{list ? String(n) : n}</p>'), '<B n={page.a} list={posts} />')).toBe('<p>{posts ? String(page.a) : page.a}</p>');
    expect(detach(two('<p>{(n) ? (<b>{n}</b>) : (list.map((p) => <i>{p.a}</i>))}</p>'), '<B n={page.a} list={posts} />'))
      .toBe('<p>{(page.a) ? (<b>{page.a}</b>) : (posts.map((p) => <i>{p.a}</i>))}</p>');
  });
});

// From the review of ea01a4e: `for (const n of list)` was filled in as `for (const page.a of posts)`.
describe('a statement in the component', () => {
  it.each([
    'for (const n of list) out.push(<li>{n.title}</li>);',
    'for (let n of list) out.push(<li>{n.title}</li>);',
    'for (const n in list) out.push(<li>{n}</li>);',
    'for (const { title: n } of list) out.push(<li>{n}</li>);',
    'for (const post of list) out.push(<li>{n}</li>);',
  ])('%s gives null', loop => {
    const component = C('const { n, list } = Astro.props;', `<ul>{(() => { const out = []; ${loop} return out; })()}</ul>`);
    expect(detach(component, '<B n={page.a} list={posts} />')).toBeNull();
    expect(detach(component, '<B n={post} list={posts} />')).toBeNull();
  });
  it('such a word as a key or a field is none', () => {
    expect(detach(C(LABEL, '<p data-for={label.for}>{JSON.stringify({ class: label })}</p>'), '<B label={page} />'))
      .toBe('<p data-for={page.for}>{JSON.stringify({ class: page })}</p>');
  });
});

// From the review of ea01a4e: rendered with Astro 7.4.7 before and after.
describe('spaces around what is filled in', () => {
  const both = 'const { label, show } = Astro.props;';
  const own = (text: string) => `{Astro.props.pHtml ? <Fragment set:html={Astro.props.pHtml} /> : <>${text}</>}`;
  it.each([
    ['a text in a tag with a dash', '<my-el>\n  <b>Price</b>\n  {label}\n</my-el>', '<my-el>\n  <b>Price</b>\n  {"Bo"}\n</my-el>'],
    ['a layer in a tag with a dash', '<my-el>\n  <p>\n    {label}\n  </p>\n</my-el>', '<my-el>\n  <p>\n    Bo\n  </p>\n</my-el>'],
    ['on one line in a tag with a dash', '<my-el><b>Price</b> {label}</my-el>', '<my-el><b>Price</b> Bo</my-el>'],
    ['a guard in a tag with a dash', '<my-el>\n  {show && <>x</>}\n</my-el>', '<my-el>\n  <>x</>\n</my-el>'],
    ['its own markup in a tag with a dash', `<my-el>\n  ${own('x')}\n</my-el>`, '<my-el>\n  <>x</>\n</my-el>'],
    ['a line break in a fragment in a tag with a dash', '<my-el>{show && <>\nx</>}</my-el>', '<my-el><>\nx</></my-el>'],
    ['a fragment in a fragment', '<p>\n  <b>Hi</b>\n  {show && <>{label && <> there</>}</>}\n</p>', '<p>\n  <b>Hi</b>\n  <> there</>\n</p>'],
    ['a value at the edge of a fragment', '<p>\n  <b>Hi</b>\n  {show && <>there {label}</>}\n</p>', '<p>\n  <b>Hi</b>\n  <>there Bo</>\n</p>'],
    ['a comment in a fragment', '<p>{show && <><!-- c -->\n<br></>}</p>', '<p><><!-- c -->\n<br></></p>'],
    ['a layer in a fragment', '<p>\n  {show && <><b>x</b></>}\n</p>', '<p>\n  <b>x</b>\n</p>'],
  ])('%s', (_, body, markup) => expect(detach(C(both, body), '<B show label="Bo" />')).toBe(markup));
});

describe('what Astro shows differently in a component', () => {
  it.each(['\u00a0', '\u2003', '\u0085', '\v', '\f', '\ufeff'])('a wide space at the edge: %j', space => {
    expect(detach(C('', `${space}<p>x</p>`), '<B />')).toBeNull();
    expect(detach(C('', `<p>x</p>${space}`), '<B />')).toBeNull();
    expect(detach(C('', `<p>x</p>${space}<p>y</p>`), '<B />')).toBeNull();
    expect(detach(C(LABEL, `${space}{label}`), '<B label="x" />')).toBeNull();
    expect(detach(C(LABEL, `{label}${space}`), '<B label="x" />')).toBeNull();
    expect(detach(C(LABEL, `<b>${space}{label}</b>`), '<B label="x" />')).toBe(`<b>${space}x</b>`);
  });
  it('braces in and after a formula', () => {
    expect(detach(C(LABEL, '<math><mi>{label}</mi></math>'), '<B label="x" />')).toBeNull();
    expect(detach(C(LABEL, '<div><math><mi>1</mi></math>{label}</div>'), '<B label="x" />')).toBeNull();
    expect(detach(C(LABEL, '<mi>{label}</mi>'), '<B label={page.x} />', tag => `<math>${tag}</math>`)).toBeNull();
    expect(detach(C(LABEL, '<b>{label}</b>'), '<B label={page.x} />', tag => `<div><math><mi>1</mi></math>${tag}</div>`)).toBeNull();
    expect(detach(C('', '<p>{Astro.props.pHtml ? <Fragment set:html={Astro.props.pHtml} /> : <>x</>}</p>'), '<P pHtml="<math><mi>1</mi></math>" />')).toBeNull();
  });
  it('braces in is:raw', () => {
    expect(detach(C(LABEL, '<div><p is:raw>{label}</p></div>'), '<B label="x" />')).toBeNull();
  });
  it.each(['iframe', 'noembed', 'noframes', 'xmp'])('braces in %s', name => {
    expect(detach(C(LABEL, `<div><${name}>{label}</${name}></div>`), '<B label="x" />')).toBeNull();
    expect(detach(C(LABEL, `<div><${name} title={label}></${name}></div>`), '<B label="x" />')).toBe(`<div><${name} title="x"></${name}></div>`);
  });
});

// R26: the outermost level holds elements, components and white space, whatever stands around the tag.
describe('the outermost level', () => {
  const places: Array<[string, (tag: string) => string]> = [
    ['alone', tag => tag],
    ['in a layer', tag => `<p>a ${tag}</p>`],
    ['in code', tag => `<div>{on && ${tag}}</div>`],
    ['in a component', tag => `<Icon>\n  ${tag}\n</Icon>`],
  ];
  describe.each(places)('%s', (_, around) => {
    it.each([
      ['a text', C('', 'Hi'), '<B />'],
      ['a filled in text', C(LABEL, '{label}'), '<B label="x" />'],
      ['a text after a layer', C('', '<b>New</b>\nHello there'), '<B />'],
      ['a live value', C(LABEL, '{label}'), '<B label={page.a} />'],
      ['a live value and a text', C(LABEL, '{label}\nHi'), '<B label={page.a} />'],
      ['a live value and a layer', C(LABEL, '{label} <b>online</b>'), '<B label={page.a} />'],
      ['two live values', C(LABEL, '{label} {label}'), '<B label={page.a} />'],
      ['a guard', C('const { show } = Astro.props;', '{show && <p>x</p>}'), '<B show={false} />'],
      ['a live guard', C('const { show } = Astro.props;', '{show && <p>x</p>}'), '<B show={on} />'],
      ['a loop', C('const { list } = Astro.props;', '{list.map((n) => <p>{n}</p>)}'), '<B list={posts} />'],
      ['a comment', C('', '<!-- c --><p>x</p>'), '<B />'],
      ['a fragment', C('', '<>Hi</>'), '<B />'],
      ['a Fragment', C('', '<Fragment>Hi</Fragment>'), '<B />'],
      ['a passed text', C('', '{Astro.props.pHtml ? <Fragment set:html={Astro.props.pHtml} /> : <><b>x</b></>}'), '<B pHtml="a <i>b</i>" />'],
      ['nothing', C('', ''), '<B />'],
    ])('%s gives null', (_, component, tag) => expect(detach(component, tag, around)).toBeNull());
    it('layers are plain', () => {
      expect(detach(C('', '<p>x</p>'), '<B />', around)).toBe('<p>x</p>');
      expect(detach(C('const { show } = Astro.props;', '{show && <p>x</p>}'), '<B show />', around)).toBe('<p>x</p>');
    });
  });
  // From the review of ea01a4e: `{x + 1}` that gives NaN shows nothing in a fragment.
  it('two layers in code of the page give null', () => {
    const two = C(LABEL, '<p>{label + 1}</p><i>x</i>');
    expect(detach(two, '<B label={page.a} />', tag => `<div>{on && ${tag}}</div>`)).toBeNull();
    expect(detach(two, '<B label={page.a} slot="x" />', tag => `<Icon>{on && ${tag}}</Icon>`)).toBeNull();
    expect(detach(two, '<B label={page.a} />', tag => `<div>{on && <b>${tag}</b>}</div>`)).toBe('<p>{page.a + 1}</p><i>x</i>');
  });
});

describe('a page that would change the look', () => {
  const lines = C(LABEL, '<p>\n  <b>{label}</b>\n</p>');
  const use = '<B label="x" />';
  it.each([
    ['a pre', (tag: string) => `<pre>${tag}</pre>`],
    ['a pre further out', (tag: string) => `<pre><code>{on && <i>${tag}</i>}</code></pre>`],
    ['a textarea', (tag: string) => `<textarea>${tag}</textarea>`],
    ['code in a textarea', (tag: string) => `<textarea>{on && ${tag}}</textarea>`],
    ['is:raw', (tag: string) => `<div is:raw>${tag}</div>`],
    ['a style', (tag: string) => `${tag}<style>p { color: red }</style>`],
    ['a style with variables', (tag: string) => `${tag}<style define:vars={{ on }}>p { color: red }</style>`],
    ['a style further in', (tag: string) => `<div>{on && <style>p { color: red }</style>}</div>${tag}`],
  ])('%s', (_, around) => expect(detach(lines, use, around)).toBeNull());
  it.each([
    ['beside a pre', (tag: string) => `<pre>x</pre>${tag}`],
    ['a global style', (tag: string) => `${tag}<style is:global>p { color: red }</style>`],
    ['a style in a comment', (tag: string) => `${tag}<!-- <style>p {}</style> -->`],
  ])('no matter: %s', (_, around) => expect(detach(lines, use, around)).toBe('<p>\n  <b>x</b>\n</p>'));
});

describe('markup changed on the instance', () => {
  const p = C('', '<p>{Astro.props.pHtml ? <Fragment set:html={Astro.props.pHtml} /> : <>Don\'t <b>x</b></>}</p>');
  it.each([
    ['its own', '<P />', "<p>Don't <b>x</b></p>"],
    ['the passed one', '<P pHtml={"a <i>{b}</i>"} />', '<p>a <i>&#123;b&#125;</i></p>'],
    ['line breaks in it', '<P pHtml={"<b>a</b>\\n<i>b</i>"} />', '<p><b>a</b>&#10;<i>b</i></p>'],
    ['an escape for a tag with a dash in it', '<P pHtml={\'<my-el a="C:\\\\new">x</my-el>\'} />', null],
    ['braces for a tag with a dash in it', '<P pHtml={\'<my-el a="{x}">x</my-el>\'} />', null],
    ['a component in it', '<P pHtml="<Icon />" />', null],
    ['a script in it', '<P pHtml="<script>x</script>" />', null],
    ['a style in it', '<P pHtml="<style>x</style>" />', null],
    ['a layer without an end in it', '<P pHtml="<b>x" />', null],
  ])('%s', (_, tag, markup) => expect(detach(p, tag)).toBe(markup));
});

describe('a slot the tag fills', () => {
  it('moves to the outermost layers', () => {
    expect(detach(BUTTON, '<B slot="x" />')).toBe('<button slot="x" class="p-2">Buy</button>');
    expect(detach(C('', '<p>1</p><p>2</p>'), '<B slot="x" />')).toBe('<p slot="x">1</p><p slot="x">2</p>');
    expect(detach(C('', 'Hi <p>x</p>'), '<B slot="x" />')).toBeNull();
    // An empty name is a slot no one shows.
    expect(detach(BUTTON, '<B slot="" />')).toBeNull();
    expect(detach(C('', '<b>1</b> <i>2</i>'), '<B slot="x" />')).toBeNull();
    expect(detach(C('', '<b>1</b>\n<i>2</i>'), '<B slot="x" />')).toBeNull();
    expect(detach(C('', '<my-el>1</my-el>'), '<B slot="x" />')).toBeNull();
  });
});

describe('a component that reads its own slot name', () => {
  it('gets it', () => {
    expect(detach(C('', '<b>{Astro.props.slot ?? "none"}</b>'), '<B slot="x" />')).toBe('<b slot="x">x</b>');
    expect(detach(C('', '<b>{Astro.props.slot ?? "none"}</b>'), '<B />')).toBe('<b>none</b>');
  });
});

describe('variants', () => {
  const props = "interface Props {\n  size?: 'Medium' | 'Large';\n}\n";
  const branches = "{size === 'Medium' && <b>M</b>}\n{size === 'Large' && <b>L</b>}";
  const sized = C(`${props}const { size = 'Medium' } = Astro.props;`, branches);
  const open = C(`${props}const { size } = Astro.props;`, branches);
  // T8a.1, T8a.2
  it.each([
    ['a passed value', sized, '<B size="Large" />', '<b>L</b>'],
    ['the default', sized, '<B />', '<b>M</b>'],
    ['a value no branch has', sized, '<B size="Huge" />', null],
    ['a value from the page', sized, '<B size={page.x} />', null],
    ['no value', sized, '<B size />', null],
    ['no default, nothing passed', open, '<B />', null],
    ['no default, passed', open, '<B size="Large" />', '<b>L</b>'],
  ])('%s', (_, component, tag, markup) => expect(detach(component, tag)).toBe(markup));

  // T8a.3
  it('two properties, and every branch that matches, in file order', () => {
    const two = C("interface Props {\n  size?: 'M' | 'L';\n  tone?: 'Dark' | 'Light';\n}\nconst { size = 'M', tone = 'Dark' } = Astro.props;", [
      "{size === 'M' && tone === 'Dark' && <b>MD</b>}", "{size === 'L' && tone === 'Dark' && <b>LD</b>}",
      "{size === 'M' && tone === 'Light' && <b>ML</b>}", "{size === 'M' && tone === 'Dark' && <i>MD2</i>}"].join('\n'));
    expect(detach(two, '<B />')).toBe('<b>MD</b>\n<i>MD2</i>');
    expect(detach(two, '<B tone="Light" />')).toBe('<b>ML</b>');
    expect(detach(two, '<B size="L" />')).toBe('<b>LD</b>');
    expect(detach(two, '<B size="L" tone="Light" />')).toBeNull();
  });
  it('a branch that tests one of two properties shows for every value of the other', () => {
    const two = C("interface Props {\n  size?: 'M' | 'L';\n  tone?: 'Dark' | 'Light';\n}\nconst { size = 'M', tone = 'Dark' } = Astro.props;",
      "{size === 'M' && <b>M</b>}\n{size === 'L' && tone === 'Dark' && <b>LD</b>}\n{size === 'L' && tone === 'Light' && <b>LL</b>}");
    expect(detach(two, '<B tone="Light" />')).toBe('<b>M</b>');
  });
  // T8a.4
  it('class, text and on/off properties', () => {
    const full = C("interface Props {\n  size?: 'M' | 'L';\n  label?: string;\n  show?: boolean;\n}\nconst { class: className, size = 'M', label = 'Buy', show = true } = Astro.props;",
      `{size === 'M' && <a class:list={["p-2", className]}>{label}</a>}\n{size === 'L' && <a class:list={["p-4", className]} data-size={size}>{show && <i>*</i>}{label}</a>}`);
    expect(detach(full, '<B size="L" class="absolute" label="Go" />')).toBe('<a class="p-4 absolute" data-size="L"><i>*</i>Go</a>');
    expect(detach(full, '<B size="L" show={false} />')).toBe('<a class="p-4" data-size="L">{false && <i>*</i>}Buy</a>');
  });
  it('inside a layer', () => {
    const inner = C(`${props}const { size = 'Medium' } = Astro.props;`, "<div>\n  {size === 'Medium' && <b>M</b>}\n  {size === 'Large' && <b>L</b>}\n  <i>x</i>\n</div>");
    expect(detach(inner, '<B size="Large" />')).toBe('<div>\n  <b>L</b>\n  <i>x</i>\n</div>');
  });
  it('a test in a test, or one written by hand, gives null', () => {
    const head = `${props}const { size = 'Medium' } = Astro.props;`;
    expect(detach(C(head, "{size === 'Medium' && <b>{size === 'Medium' && <i>x</i>}</b>}"), '<B />')).toBeNull();
    expect(detach(C(head, "{size === 'Medium' && <b>M</b>}\n{size === \"Large\" && <b>L</b>}"), '<B />')).toBeNull();
  });
  it('a test of a property without variants stays code', () => {
    expect(detach(C(LABEL, "<p>{label === 'a' && <b>L</b>}</p>"), '<B label={page.x} />')).toBe("<p>{page.x === 'a' && <b>L</b>}</p>");
  });
});

describe('slots', () => {
  const box = C('', '<div><slot /></div>');
  const fallback = C('', '<div><slot>None</slot></div>');
  const end = C('', '<p>a<slot name="end" /></p>');
  const lines = C('', '<div>\n  <h2>T</h2>\n  <slot />\n</div>');
  // T8a.5, T8a.6
  it.each([
    ['a layer', box, '<Box><b>Hi</b></Box>', '<div><b>Hi</b></div>'],
    ['nothing', box, '<Box />', '<div></div>'],
    ['the fallback', fallback, '<Box />', '<div>None</div>'],
    ['the fallback for a space', fallback, '<Box> </Box>', '<div>None</div>'],
    ['the fallback for a comment', fallback, '<Box>\n  <!-- c -->\n</Box>', '<div>None</div>'],
    ['the fallback when only another slot is filled', fallback, '<Box>\n  <i slot="q">x</i>\n</Box>', '<div>None</div>'],
    ['nothing for a comment', box, '<Box><!-- c --></Box>', '<div></div>'],
    ['not the fallback', fallback, '<Box>Hi</Box>', '<div>Hi</div>'],
    ['a named one', end, '<Box><i slot="end">x</i></Box>', '<p>a<i>x</i></p>'],
    ['a child without its slot', end, '<Box><i slot="other">x</i>Hi</Box>', '<p>a</p>'],
    ['a component without slots', C('', '<p>x</p>'), '<Box><i>x</i></Box>', '<p>x</p>'],
    ['two for one slot', end, '<Box>\n  <i slot="end">1</i>\n  <i slot="end">2</i>\n</Box>', '<p>a<i>1</i><i>2</i></p>'],
    ['a fragment for a slot', end, '<Box><Fragment slot="end">b <i>c</i></Fragment></Box>', '<p>ab <i>c</i></p>'],
    ['an empty fragment for a slot', C('', '<p><slot name="end">F</slot></p>'), '<Box><Fragment slot="end"></Fragment></Box>', '<p><></></p>'],
    ['both', C('', '<div><slot /><p><slot name="end" /></p></div>'), '<Box><b>1</b><i slot="end">2</i></Box>', '<div><b>1</b><p><i>2</i></p></div>'],
    ['code of the page', box, '<Box>{posts.map((p) => <i>{p.x}</i>)}{page.a}</Box>', '<div>{posts.map((p) => <i>{p.x}</i>)}{page.a}</div>'],
    ['a component of the page', box, '<Box><Icon name="a" /></Box>', '<div><Icon name="a" /></div>'],
    ['on the outermost level', C('', '<slot />'), '<Box><b>Hi</b></Box>', '<b>Hi</b>'],
    ['a text on the outermost level', C('', '<slot />'), '<Box>Hi</Box>', null],
    ['a slot in a fallback', C('', '<div><slot name="a"><slot /></slot></div>'), '<Box><b>x</b></Box>', '<div><b>x</b></div>'],
  ])('%s', (_, component, tag, markup) => expect(detach(component, tag)).toBe(markup));

  it("a name that is the component's and the page's stays the page's", () => {
    const post = C('const { post } = Astro.props;', '<div>{post}<slot /></div>');
    expect(detach(post, '<Box post={page.x}><b>{post.title}</b></Box>')).toBe('<div>{page.x}<b>{post.title}</b></div>');
  });
  it('a property in a fallback', () => {
    expect(detach(C(LABEL, '<div><slot>{label}</slot></div>'), '<Box label="Go" />')).toBe('<div>Go</div>');
  });
  it('in the variant that shows', () => {
    const set = C("interface Props {\n  size?: 'M' | 'L';\n}\nconst { size = 'M' } = Astro.props;", "{size === 'M' && <b><slot /></b>}\n{size === 'L' && <i><slot /></i>}");
    expect(detach(set, '<Box size="L">Hi</Box>')).toBe('<i>Hi</i>');
  });

  // Rendered with Astro 7.4.7: a line break beside a text in a component is a space, in a layer it is nothing.
  it.each([
    ['layers on lines', lines, '<Box>\n  <b>Hi</b>\n  <i>x</i>\n</Box>', '<div>\n  <h2>T</h2>\n  <b>Hi</b>\n  <i>x</i>\n</div>'],
    ['nothing on a line', lines, '<Box />', '<div>\n  <h2>T</h2>\n</div>'],
    ['a text on its own line', box, '<Box>\n  Hi you\n</Box>', '<div> Hi you </div>'],
    ['a text on its own line, twice', lines, '<Box>\n  Hi\n</Box>', '<div>\n  <h2>T</h2> Hi </div>'],
    ['a text after a line break', C('', '<p>\n  Hi\n  <slot />\n</p>'), '<Box>Bo</Box>', '<p>\n  Hi\n  <>Bo</>\n</p>'],
    ['a layer after a line break', C('', '<p>\n  Hi\n  <slot />\n</p>'), '<Box><b>x</b></Box>', '<p>\n  Hi\n  <b>x</b>\n</p>'],
    ['nothing between two texts', C('', '<p>\n  Hi\n  <slot />\n  you\n</p>'), '<Box />', '<p>\n  Hi\n  <></>\n  you\n</p>'],
    ['a text beside a layer', box, '<Box><b>x</b>\n  and more</Box>', '<div><b>x</b> and more</div>'],
    ['a text beside a comment', box, '<Box>a <!-- c --></Box>', '<div><>a <!-- c --></></div>'],
    ['where line breaks show', C('', '<p class="whitespace-pre-line"><slot /></p>'), '<Box>\n  a\n</Box>', '<p class="whitespace-pre-line"><Fragment>\n  a\n</Fragment></p>'],
    ['a fallback on lines', C('', '<p>x <slot>\n  F <b>f</b>\n  g\n</slot></p>'), '<Box />', '<p>x F <b>f</b>\n  g\n</p>'],
    ['a fallback on lines after a text', C('', '<p>x<slot>\n  F\n</slot></p>'), '<Box />', '<p>x<>\n  F\n</></p>'],
    ['a fallback on lines for a component', C('', '<p><Icon><slot slot="b">\n  F\n</slot></Icon></p>'), '<Box />', '<p><Icon><Fragment slot="b"><>\n  F\n</></Fragment></Icon></p>'],
    ['a text on its own line in code', C('const { show } = Astro.props;', '<p>Hi {show && <slot />}</p>'), '<Box show={on}>\n  Bo\n</Box>', '<p>Hi {on && <Fragment>\n  Bo\n</Fragment>}</p>'],
    ['where nothing wraps', C('', '<p class="whitespace-nowrap">\n  <slot />\n</p>'), '<Box />', '<p class="whitespace-nowrap">\n</p>'],
    ['a tag with a dash', C('', '<my-el>\n  <slot />\n</my-el>'), '<Box>Bo</Box>', '<my-el>\n  <>Bo</>\n</my-el>'],
    ['a sign that would read on', C('', '<p>&<slot /></p>'), '<Box>lt;</Box>', '<p>&<>lt;</></p>'],
  ])('white space: %s', (_, component, tag, markup) => expect(detach(component, tag)).toBe(markup));

  // Rendered with Astro 7.4.7: directly in a component or `<Fragment>`, white space alone after `{…}`, or first and before `{…}`, is dropped.
  const inFragment = (body: string) => C('const { t } = Astro.props;', `<p><Fragment>${body}</Fragment></p>`);
  it.each([
    ['between two values', C('', '<p><slot /></p>'), '<B>By {page.a} {page.b}</B>', '<p>By {page.a}{page.b}</p>'],
    ['only two values', C('', '<p><slot /></p>'), '<B>{page.a} {page.b}</B>', '<p>{page.a}{page.b}</p>'],
    ['before a layer', C('', '<p><slot /></p>'), '<B>{page.a} <b>x</b></B>', '<p>{page.a}<b>x</b></p>'],
    ['in a fragment for a slot', end, '<B><Fragment slot="end">{page.a} {page.b}</Fragment></B>', '<p>a{page.a}{page.b}</p>'],
    ['around a value', end, '<B><Fragment slot="end"> {page.a} </Fragment></B>', '<p>a{page.a}</p>'],
    ['line breaks', box, '<B>\n  {page.a}\n  {page.b}\n</B>', '<div>{page.a}{page.b}</div>'],
    ['not after a layer', box, '<B><b>x</b> {page.a} t</B>', '<div><b>x</b> {page.a} t</div>'],
    ['not in a layer', box, '<B><b>{page.a} {page.b}</b></B>', '<div><b>{page.a} {page.b}</b></div>'],
    ['not after a child for a slot', box, '<B>{page.a} <i slot="q">q</i> <b>x</b></B>', '<div>{page.a} <b>x</b></div>'],
    ['after a value of the component', inFragment('{t} <b>z</b>'), '<B t="T" />', '<p><Fragment>T<b>z</b></Fragment></p>'],
    ['after a layer that shows', inFragment('{t && <i>i</i>} <b>z</b>'), '<B t />', '<p><Fragment><i>i</i><b>z</b></Fragment></p>'],
    ['kept after a slot that holds a value', inFragment('<slot /> <b>z</b>'), '<B>{page.a}</B>', '<p><Fragment><>{page.a}</> <b>z</b></Fragment></p>'],
    ['kept after an empty slot', inFragment('<slot /> {t}'), '<B t={page.a} />', '<p><Fragment><></> {page.a}</Fragment></p>'],
    ['kept in a fallback', inFragment('<b>z</b><slot>{t} {t}</slot>'), '<B t={page.a} />', '<p><Fragment><b>z</b><>{page.a} {page.a}</></Fragment></p>'],
  ])('white space Astro drops: %s', (_, component, tag, markup) => expect(detach(component, tag)).toBe(markup));

  it('in code', () => {
    const shown = C('const { show } = Astro.props;', '<div>{show && <slot />}</div>');
    expect(detach(shown, '<Box show={on}><b>Hi</b></Box>')).toBe('<div>{on && <b>Hi</b>}</div>');
    expect(detach(shown, '<Box show={on}>Hi</Box>')).toBe('<div>{on && <>Hi</>}</div>');
    expect(detach(shown, '<Box show={on} />')).toBe('<div>{on && <></>}</div>');
    expect(detach(shown, '<Box show>Hi</Box>')).toBe('<div>Hi</div>');
  });

  // T8a.7
  it('handed on to a component inside', () => {
    const inner = C('', '<p><Icon><slot /></Icon></p>');
    expect(detach(inner, '<Box><b>Hi</b></Box>')).toBe('<p><Icon><b>Hi</b></Icon></p>');
    expect(detach(inner, '<Box />')).toBeNull();
    expect(detach(C('', '<p><Icon><slot>F</slot></Icon></p>'), '<Box />')).toBe('<p><Icon>F</Icon></p>');
    expect(detach(C('', '<p><Icon><b><slot /></b></Icon></p>'), '<Box />')).toBe('<p><Icon><b></b></Icon></p>');
    expect(detach(C('', '<p><Icon><Fragment slot="b"><slot /></Fragment></Icon></p>'), '<Box />')).toBeNull();
    expect(detach(C('const { show } = Astro.props;', '<p><Icon>{show && <slot />}</Icon></p>'), '<Box show />')).toBeNull();
    const named = C('', '<p><Icon><slot name="a" slot="b" /></Icon></p>');
    expect(detach(named, '<Box><i slot="a">x</i></Box>')).toBe('<p><Icon><Fragment slot="b"><i>x</i></Fragment></Icon></p>');
    expect(detach(named, '<Box />')).toBeNull();
    expect(detach(C('', '<p><Icon><slot name="a" slot="b">F</slot></Icon></p>'), '<Box />')).toBe('<p><Icon><Fragment slot="b">F</Fragment></Icon></p>');
  });

  // T8a.8
  it.each([
    ['a filled slot twice', C('', '<div><slot /><p><slot /></p></div>'), '<Box>Hi</Box>'],
    ['a filled slot in a callback', C('', '<div>{[1, 2].map((n) => <p><slot /></p>)}</div>'), '<Box>Hi</Box>'],
    ['slot= in an expression', end, '<Box>{on && <i slot="end">x</i>}</Box>'],
    ['slot= in a fragment', end, '<Box><><i slot="end">x</i></></Box>'],
    ['slot= from code', end, '<Box><i slot={page.x}>x</i></Box>'],
    ['slot= on a tag with a dash, where Astro keeps it', end, '<Box><my-el slot="end">x</my-el></Box>'],
    ['only a comment in code', fallback, '<Box>{/* c */}</Box>'],
    ['a slot name from code', C(LABEL, '<div><slot name={label} /></div>'), '<Box label="a" />'],
    ['a slot in a pre', C('', '<pre><slot /></pre>'), '<Box>\n  Hi\n</Box>'],
    ['another attribute on the slot', C('', '<div><slot is:inline /></div>'), '<Box>Hi</Box>'],
    ['slot= on a slot in a plain layer', C('', '<div><slot slot="b" /></div>'), '<Box>Hi</Box>'],
    ['a script in the tag', box, '<Box><script>1</script></Box>'],
    ['Astro.slots', C('', "<div>{Astro.slots.has('default') && <slot />}</div>"), '<Box>Hi</Box>'],
    ['a name the page does not have', box, '<Box>{missing}</Box>'],
  ])('%s gives null', (_, component, tag) => expect(detach(component, tag)).toBeNull());
  it('a fallback twice, or in a callback, is markup like any other', () => {
    expect(detach(C('', '<div><slot>F</slot><p><slot>F</slot></p></div>'), '<Box />')).toBe('<div>F<p>F</p></div>');
    expect(detach(C('', '<div>{[1, 2].map((n) => <p><slot>F</slot></p>)}</div>'), '<Box />')).toBe('<div>{[1, 2].map((n) => <p>F</p>)}</div>');
  });

  // T8a.9
  it("the page's own slot moves in unchanged", () => {
    expect(detach(box, '<Box><slot /></Box>')).toBe('<div><slot /></div>');
    expect(detach(end, '<Box><slot name="x" slot="end">F</slot></Box>')).toBe('<p>a<slot name="x">F</slot></p>');
  });
  it('what the tag holds goes to the slot the tag had', () => {
    expect(detach(C('', '<slot />'), '<Box slot="x"><b>Hi</b></Box>', tag => `<Icon>${tag}</Icon>`)).toBe('<b slot="x">Hi</b>');
  });
});

describe('not understood', () => {
  const p = C(LABEL, '<p>{label}</p>');
  const post = (body: string) => C('const { post } = Astro.props;', body);
  it.each([
    ['a const', C(`const x = 1;\n${LABEL}`, '<p>{label}</p>'), '<B label="x" />'],
    ['await', C(`${LABEL}\nawait label;`, '<p>x</p>'), '<B label="x" />'],
    ['rest', C('const { a, ...rest } = Astro.props;', '<p>{a}</p>'), '<B a="x" />'],
    ['two Props', C(`interface Props { a: string }\ntype Props = { b: string }\n${LABEL}`, '<p>{label}</p>'), '<B label="x" />'],
    ['an open frontmatter', '---\nconst x = 1;\n<p>x</p>', '<B />'],
    ['Astro.url', C('', '<p>{Astro.url.href}</p>'), '<B />'],
    ['Astro.props as a whole', C('', '<p {...Astro.props}>x</p>'), '<B />'],
    ['Astro.self', C('', '<p><Astro.self /></p>'), '<B />'],
    ['a script', C('', '<p>x</p><script>1</script>'), '<B />'],
    ['a style', C('', '<p>x</p><style>p { color: red }</style>'), '<B />'],
    ['class beside class:list, Astro shows only one', C(LABEL, '<p class={label} class:list={["k"]}>x</p>'), '<B label="x" />'],
    ['client:load', p, '<B label="x" client:load />'],
    ['a spread on the tag', p, '<B label="x" {...page} />'],
    ['set:html on the tag', p, '<B label="x" set:html={page.x} />'],
    ['an attribute twice', p, '<B label="x" label="y" />'],
    ['a required one not passed', p, '<B />'],
    ['a required one in Props', C(`interface Props { label: string }\n${LABEL}`, '<p>{label}</p>'), '<B />'],
    ['markup that does not end', C(LABEL, '<div><p>{label}</p>'), '<B label="x" />'],
    ['a reference in quotes', BUTTON, '<B label="Pay &amp; go" />'],
    ['a backslash in quotes', p, '<B label="C:\\new" />'],
    ['a backslash in single quotes', p, "<B label='a\\tb' />"],
    ['a name beyond ASCII', C('const { größe } = Astro.props;', '<p>{größe}</p>'), '<B größe="x" />'],
    ['a passed name beyond ASCII', p, '<B label={größe} />'],
    ['slot= on the outermost layer', C('', '<p slot="x">x</p>'), '<B />'],
    ['a call read twice', C('const { t } = Astro.props;', '<p title={t}>{t}</p>'), '<B t={now()} />'],
    ['a call beside a default', C("const { t = 'x' } = Astro.props;", '<p>{t}</p>'), '<B t={now()} />'],
    ['a call in a callback', post('<ul>{[1, 2].map((n) => <li>{post}</li>)}</ul>'), '<B post={now()} />'],
    ['await in a callback', post('<ul>{[1, 2].map((n) => <li title={post}>x</li>)}</ul>'), '<B post={await page} />'],
    ['a name a callback takes again', C('const { post, list } = Astro.props;', '<ul>{list.map((post) => <li>{post.title}</li>)}</ul>'), '<B post={post} list={posts} />'],
    ['a passed name a callback takes', C('const { x, list } = Astro.props;', '<ul>{list.map((post) => <li>{x}{post}</li>)}</ul>'), '<B x={post} list={posts} />'],
    ['markup passed', p, '<B label={<b>x</b>} />'],
    ['a comment passed', p, '<B label={post /* x */} />'],
    ['a default that reads a property', C('const { a, label = a } = Astro.props;', '<p>{label}</p>'), '<B a="x" />'],
    ['import.meta', C(LABEL, '<p>{label}{import.meta.env.X}</p>'), '<B label="x" />'],
    ['import()', C(LABEL, "<p>{label}{import('./x')}</p>"), '<B label="x" />'],
    ['an import for its effect', C(`import './x.js';\n${LABEL}`, '<p>{label}</p>'), '<B label="x" />'],
    ['a style file', C(`import x from './x.module.css';\n${LABEL}`, '<p>{label}</p>'), '<B label="x" />'],
  ])('%s', (_, component, tag) => expect(detach(component, tag)).toBeNull());

  it('a name of JavaScript the page uses for something else', () => {
    const max = C('const { n } = Astro.props;', '<p>{Math.max(n, 2)}</p>');
    expect(detach(max, '<B n={1} />')).toBe('<p>{Math.max(1, 2)}</p>');
    expect(detach(max, '<B n={1} />', undefined, 'const Math = 1;')).toBeNull();
  });
  it('slot= on the outermost layer, inside another component', () => {
    expect(detach(C('', '<p slot="x">x</p>'), '<B />', tag => `<Icon>${tag}</Icon>`)).toBeNull();
  });
  it('never throws', () => {
    const tag = { name: 'B', start: 0, openEnd: 5, selfClosing: true, attrs: [], parent: -1 };
    for (const componentSource of ['', '---', '{', '<', '<p', '{"', '---\n---\n{`${']) {
      expect(() => inlineInstance({ componentPath: '', componentSource, pageFile: '', pageSource: '', tag })).not.toThrow();
    }
  });
});

describe('imports the markup uses', () => {
  /** What the page gets: `clause from spec` for each import. */
  const got = (...args: Parameters<typeof inlined>) => {
    const result = inlined(...args);
    return result && [result.markup, ...result.imports.map(i => `${i.clause} from ${i.spec}`)];
  };
  const icon = C("import Icon from './Icon.astro';", '<p><Icon /></p>');
  const HEAD = 'const on = true, posts = [], page = {};';

  it.each([
    ['a component', "import Icon from './Icon.astro';", '<p><Icon /></p>', ['Icon from ../components/Icon.astro']],
    ['one with another name', "import { a as b } from '../lib/a';", '<p>{b}</p>', ['{ a as b } from ../lib/a']],
    ['a folder of them', "import * as ui from '../ui';", '<p><ui.Badge /></p>', ['* as ui from ../ui']],
    ['a path from the root', "import Icon from '@/components/Icon.astro';", '<p><Icon /></p>', ['Icon from @/components/Icon.astro']],
    ['a package', "import { format } from 'date-fns';", '<p>{format(1)}</p>', ['{ format } from date-fns']],
    ['an image', "import hero from '../assets/hero.png';", '<p><img src={hero.src} /></p>', ['hero from ../assets/hero.png']],
    ['one of two in a line', "import { a, c } from './x';", '<p>{a}</p>', ['{ a } from ../components/x']],
    ['none', "import Icon from './Icon.astro';", '<p>Icon</p>', []],
  ])('%s', (_, head, body, imports) => expect(got(C(head, body), '<B />', undefined, HEAD)).toEqual([body, ...imports]));

  it('without those only a dropped branch used', () => {
    const set = C("// @sq-props\nimport One from './One.astro';\nimport Two from './Two.astro';\ninterface Props {\n  size?: 'M' | 'L';\n}\nconst { size = 'M' } = Astro.props;",
      "{size === 'M' && <b><One /></b>}\n{size === 'L' && <b><Two /></b>}");
    expect(got(set, '<B size="L" />', undefined, HEAD)).toEqual(['<b><Two /></b>', 'Two from ../components/Two.astro']);
  });
  it('without one only the replaced fallback of a slot used', () => {
    const box = C("import Icon from './Icon.astro';", '<p><slot><Icon /></slot></p>');
    expect(got(box, '<B><b>x</b></B>', undefined, HEAD)).toEqual(['<p><b>x</b></p>']);
    expect(got(box, '<B />', undefined, HEAD)).toEqual(['<p><Icon /></p>', 'Icon from ../components/Icon.astro']);
  });
  it('one that a value of the page reads by the same name is no import of the component', () => {
    const c = C("import One from './One.astro';\nconst { x, show = false } = Astro.props;", '<p>{x}</p>');
    expect(got(c, '<B x={One} />', undefined, 'const One = 1;')).toEqual(['<p>{One}</p>']);
  });

  it.each([
    ['the same file', "import Icon from '../components/Icon.astro';"],
    ['the same file by another path', "import Icon from '@/components/Icon.astro';"],
  ])('no clash: %s', (_, head) => expect(got(icon, '<B />', undefined, head)).toEqual(['<p><Icon /></p>', 'Icon from ../components/Icon.astro']));
  it.each([
    ['another file', "import Icon from '../sections/Icon.astro';"],
    ['another name of the same file', "import { Icon } from '../components/Icon.astro';"],
    ['a variable', 'const Icon = 1;'],
    ['a function', 'function Icon() {}'],
    ['a type', "import type { Icon } from '../types';"],
    ['an interface', 'interface Icon { a: string }'],
  ])('a clash: %s', (_, head) => expect(got(icon, '<B />', undefined, head)).toBeNull());
  it('a clash: a loop around the tag', () => {
    const loop = (tag: string) => `<ul>{posts.map((Icon) => <li>${tag}</li>)}</ul>`;
    expect(got(icon, '<B />', loop, HEAD)).toBeNull();
    expect(got(icon, '<B />', loop, `import Icon from '../components/Icon.astro';\n${HEAD}`)).toBeNull();
    expect(got(icon, '<B />', tag => `<ul>{posts.map((n) => <li>${tag}</li>)}</ul>`, HEAD)).toHaveLength(2);
  });
  it('a clash: a name of JavaScript the page uses', () => {
    const map = C("import Map from './Map.astro';", '<p><Map /></p>');
    expect(got(map, '<B />', undefined, HEAD)).toEqual(['<p><Map /></p>', 'Map from ../components/Map.astro']);
    expect(got(map, '<B />', undefined, 'const m = new Map();')).toBeNull();
    expect(got(map, '<B />', tag => `<div>{new Map().size}${tag}</div>`, HEAD)).toBeNull();
  });
  it('a clash: a callback of the component takes the name again', () => {
    expect(got(C("import Icon from './Icon.astro';", '<p>{[1].map((Icon) => <b>{Icon}</b>)}<Icon /></p>'), '<B />', undefined, HEAD)).toBeNull();
  });
  it('a default that reads one gives null', () => {
    expect(got(C("import x from './x';\nconst { label = x } = Astro.props;", '<p>{label}</p>'), '<B />', undefined, HEAD)).toBeNull();
  });
});

describe('styles of the component', () => {
  const lead = '<style>\n  .lead { color: red; }\n</style>', wide = '<style>.wide { width: 1px }</style>';
  const p = (styles: string) => C('', `<p class="lead">x</p>\n${styles}`);
  const on = (styles: string) => (tag: string) => `<main>${tag}</main>\n${styles}`;
  it('on the page word for word', () => {
    expect(detach(p(lead), '<B />', on(lead))).toBe('<p class="lead">x</p>');
    expect(detach(p(`${lead}\n${wide}`), '<B />', on(`${wide}\n${lead}`))).toBe('<p class="lead">x</p>');
    expect(detach(C('', `${lead}\n<p class="lead">x</p>`), '<B />', on(lead))).toBe('<p class="lead">x</p>');
  });
  it.each([
    ['not there', p(lead), ''],
    ['one letter different', p(lead), lead.replace('red', 'rad')],
    ['one of two missing', p(`${lead}\n${wide}`), lead],
    ['global on the page only', p(lead), lead.replace('<style', '<style is:global')],
    ['in code of the page', p(lead), `{on && ${lead}}`],
    ['in a layer of the component', C('', `<div><p>x</p>${wide}</div>`), wide],
    ['with values from code', C('', '<p>x</p><style define:vars={{ a: 1 }}>p { color: red }</style>'), '<style define:vars={{ a: 1 }}>p { color: red }</style>'],
    ['a file beside it', p('<style>.lead { background: url("./a.png") }</style>'), '<style>.lead { background: url("./a.png") }</style>'],
    ['a file beside it without a dot', p('<style>.lead { background: url(a.png) }</style>'), '<style>.lead { background: url(a.png) }</style>'],
  ])('null: %s', (_, component, styles) => expect(detach(component, '<B />', on(styles))).toBeNull());

  // Styles stay in one file: `.a .b` dresses only what has both from that file.
  it('a rule that needs a layer around the tag starts to count', () => {
    const own = '<style>main .lead { color: red }</style>', inner = '<style>.lead b { color: red }</style>';
    expect(detach(p(own), '<B />', on(own))).toBeNull();
    expect(detach(p(own), '<B />', tag => `${tag}\n${own}`)).toBe('<p class="lead">x</p>');
    expect(detach(C('', `<p class="lead"><b>x</b></p>${inner}`), '<B />', on(inner))).toBe('<p class="lead"><b>x</b></p>');
    const box = C('', `<p class="lead"><slot /></p>${inner}`);
    expect(detach(box, '<B><b>x</b></B>', on(inner))).toBeNull();
    expect(detach(box, '<B><i>x</i></B>', on(inner))).toBe('<p class="lead"><i>x</i></p>');
    const next = '<style>i + .lead { color: red }</style>';
    expect(detach(p(next), '<B />', tag => `<i>1</i>${tag}${next}`)).toBeNull();
    const nested = '<style>main { & .lead { color: red } }</style>';
    expect(detach(p(nested), '<B />', on(nested))).toBeNull();
  });
  // Astro hands a component the scope of the file it stands in, and its layers may be any.
  it('a rule that needs a component inside, around or held starts to count', () => {
    const style = (css: string) => `<style>${css} .lead { color: red }</style>`;
    const icon = (css: string) => C("import Icon from './Icon.astro';", `<p class="lead"><Icon /> Hi</p>${style(css)}`);
    for (const css of ['.hero svg { width: 20px }', '.hero .icon { width: 20px }', '.hero #i { width: 20px }']) {
      expect(inlined(icon(css), '<B />', tag => `<main class="hero">${tag}</main>${style(css)}`)).toBeNull();
    }
    for (const css of ['.card .lead { margin: 0 }', 'section .lead { margin: 0 }', '.card { .lead { margin: 0 } }']) {
      expect(detach(p(style(css)), '<B />', tag => `<Card>${tag}</Card>${style(css)}`)).toBeNull();
      expect(detach(p(style(css)), '<B />', tag => `<Card><div>{on && ${tag}}</div></Card>${style(css)}`)).toBeNull();
      expect(detach(p(style(css)), '<B />', tag => `<Card />${tag}${style(css)}`)).toBe('<p class="lead">x</p>');
    }
    const next = style('.card + .lead { margin: 0 }');
    expect(detach(p(next), '<B />', tag => `<Card />${tag}${next}`)).toBeNull();
    const held = style('.lead svg { width: 20px }');
    expect(detach(C('', `<p class="lead"><slot /></p>${held}`), '<B><Icon /></B>', on(held))).toBeNull();
  });
  // Astro gives no scope to what `set:html` shows. As markup of the page it has one.
  it('a rule that names a layer typed into the instance starts to count', () => {
    const typed = (css: string, html: string, fallback = 'Hi <strong>x</strong>') => {
      const style = `<style>${css}</style>`;
      return detach(C('', `<p class="lead">{Astro.props.pHtml ? <Fragment set:html={Astro.props.pHtml} /> : <>${fallback}</>}</p>${style}`),
        html && `<B pHtml={${JSON.stringify(html)}} />` || '<B />', on(style));
    };
    const link = 'Hi <a href="/x" class="more">there</a>', bold = 'Hi <strong>new</strong>';
    expect(typed('.lead { font-size: 20px } .lead a { color: red }', link, 'Hi')).toBeNull();
    expect(typed('.lead { color: green } .lead a { color: red }', link, 'Hi <a href="/y">x</a>')).toBeNull();
    for (const css of ['a { color: red }', 'a:hover { color: red }', '.more { color: red }', '[href] { color: red }', '.lead { a { color: red } }', '.lead > * { color: red }']) expect(typed(css, link)).toBeNull();
    for (const css of ['.lead strong { color: orange }', 'strong { color: red } p { margin: 3px }']) {
      expect(typed(css, bold)).toBeNull();
      expect(typed(css, '')).toBe('<p class="lead">Hi <strong>x</strong></p>');
      expect(typed(css, 'a &lt; b')).toBe('<p class="lead">a &lt; b</p>');
    }
    for (const css of ['.lead { color: red }', '.lead :global(strong) { color: red }', '.lead a { color: red }']) expect(typed(css, bold)).toBe(`<p class="lead">${bold}</p>`);
  });
  it('a rule of one layer counts beside components as before', () => {
    const css = '<style>.lead { color: red } .lead:hover { color: blue } .other a { color: red }</style>';
    expect(detach(p(css), '<B />', tag => `<Card>${tag}</Card>${css}`)).toBe('<p class="lead">x</p>');
    const icon = C("import Icon from './Icon.astro';", `<p class="lead"><Icon /></p>${css}`);
    expect(inlined(icon, '<B />', on(css))?.markup).toBe('<p class="lead"><Icon /></p>');
    expect(detach(C('', `<p class="lead"><slot /></p>${css}`), '<B><Icon /></B>', on(css))).toBe('<p class="lead"><Icon /></p>');
  });
});

describe('styles of the page that would newly reach the markup', () => {
  const h1 = C('', '<h1 class="big md:w-[2px]" id="top" title="a">x</h1>');
  const plain = '<h1 class="big md:w-[2px]" id="top" title="a">x</h1>';
  const on = (css: string, open = '<style>') => (tag: string) => `<main>${tag}</main>${open}${css}</style>`;
  it.each([
    'h1 { color: red }', 'H1{color:red}', '* { margin: 0 }', '[href] { color: red }', '[title] { color: red }', ':first-child { margin: 0 }',
    '.big { color: red }', '#top { color: red }', '.md\\:w-\\[2px\\] { color: red }', 'h1.big:hover { color: red }', 'main > h1 { color: red }', 'p, h1 { color: red }',
    '@media (min-width: 1px) { h1 { color: red } }', '@layer a { .x { color: red } .big { color: red } }', ':is(h1, h2) { color: red }', 'main :is(p, h1) { color: red }',
    'main { h1 { color: red } }', '.x { color: red; &:hover { color: red } .big { color: red } }', '/* a { */ h1 { color: red }', '.x::before { content: "}" } h1 { color: red }',
    ':global(.dark) .big { color: red }', ':not(p) { color: red }', '@import "./a.css";', '@scope (main) { p { color: red } }',
  ])('%s', css => expect(detach(h1, '<B />', on(css))).toBeNull());
  it.each([
    'p { color: red }', '.small { color: red }', '#bottom { color: red }', '.x::after { content: "h1 {}" }', '/* h1 {} */ p { color: red }', 'main a:hover, .y > p { color: red }',
    ':root { --a: 1px }', ':global(h1) { color: red }', 'main:global(.big) { color: red }', '@keyframes h1 { from { top: 0 } 50% { top: 1px } to { top: 2px } }', 'p { &:hover { color: red } }',
    '@media (min-width: 1px) { p { color: red } }', '.md\\:w-\\[3px\\] { color: red }', 'h1.small { color: red }', 'li:nth-child(2n + 1) { color: red }', 'p { background: url(data:image/png;base64,a{b) }',
  ])('no matter: %s', css => expect(detach(h1, '<B />', on(css))).toBe(plain));

  it('a style in a layer or in code, or in doubt', () => {
    expect(detach(h1, '<B />', tag => `<div><style>h1 { color: red }</style></div>${tag}`)).toBeNull();
    expect(detach(h1, '<B />', tag => `<div>{on && <style>h1 { color: red }</style>}</div>${tag}`)).toBeNull();
    expect(detach(h1, '<B />', on('h1 { color: red }', '<style define:vars={{ on }}>'))).toBeNull();
    expect(detach(h1, '<B />', on('.x { &-y { color: red } }', '<style lang="scss">'))).toBeNull();
    expect(detach(h1, '<B />', on('* { margin: 0 }', '<style is:global>'))).toBe(plain);
  });
  it('classes built from code: any class rule may be meant', () => {
    const live = C('const { c } = Astro.props;', '<h1 class={c}>x</h1>');
    expect(detach(live, '<B c={page.c} />', on('.other { color: red }'))).toBeNull();
    expect(detach(live, '<B c={page.c} />', on('p { color: red }'))).toBe('<h1 class={page.c}>x</h1>');
    expect(detach(live, '<B c="a" />', on('.other { color: red }'))).toBe('<h1 class="a">x</h1>');
    expect(detach(live, '<B c="other" />', on('.other { color: red }'))).toBeNull();
    const id = C('const { c } = Astro.props;', '<h1 id={c}>x</h1>');
    expect(detach(id, '<B c={page.c} />', on('#other { color: red }'))).toBeNull();
  });
  it('what the tag holds is reached already', () => {
    const box = C('', '<div><slot /></div>');
    expect(detach(box, '<B><h1>x</h1></B>', on('h1 { color: red }'))).toBe('<div><h1>x</h1></div>');
    expect(detach(box, '<B><h1>x</h1></B>', on('div { color: red }'))).toBeNull();
    expect(detach(C('', '<div><slot><h1>y</h1></slot></div>'), '<B />', on('h1 { color: red }'))).toBeNull();
  });
  it('a component inside may hand the scope of the page on to its layers', () => {
    const icon = C("import Icon from './Icon.astro';", '<p><Icon /></p>');
    expect(inlined(icon, '<B />', on('svg { color: red }'))).toBeNull();
    expect(inlined(icon, '<B />', on('svg { color: red }', '<style is:global>'))?.markup).toBe('<p><Icon /></p>');
    expect(detach(C('', '<p><slot /></p>'), '<B><Icon /></B>', on('svg { color: red }'))).toBe('<p><Icon /></p>');
  });
  // DET1 (2026-12-27): a frame with an icon became a copy on every page with a style of its own.
  it('a component inside that keeps the scope to itself is not reached', () => {
    const icon = C("import Icon from './Icon.astro';", '<p class="lead"><Icon /></p>');
    const markup = (source: string, css = 'svg, .post { color: red }', component = icon) =>
      inlined(component, '<B />', on(css), PAGE, new Map([['src/components/Icon.astro', source]]))?.markup ?? null;
    for (const source of ['<svg class="post"><circle /></svg>\n', C('const { size = 4, name: id } = Astro.props;', '<svg width={size} id={id}>{Astro.props.label}</svg>')]) {
      expect(markup(source), source).toBe('<p class="lead"><Icon /></p>');
      expect(markup(source, '.lead { color: red }'), source).toBeNull();
    }
    for (const source of [C('', '<svg {...Astro.props} />'), C('const { size, ...rest } = Astro.props;', '<svg {...rest} />'), C('const all = Astro.props;', '<svg {...all} />'),
      C('const { class: className } = Astro.props;', '<svg class={className} />'), C('', '<svg class={Astro.props.class} />'), C('', "<svg class={Astro.props['class']} />"),
      C('const { "data-x": x } = Astro.props;', '<svg data-x={x} />'), C('', '<Astro.self />'), '<svg']) expect(markup(source), source).toBeNull();
    // One of two is not known, or it is no file of the project.
    expect(markup('<svg />', undefined, C("import Icon from './Icon.astro';\nimport Two from './Two.astro';", '<p><Icon /><Two /></p>'))).toBeNull();
    expect(markup('<svg />', undefined, C("import { Icon } from './Icon.astro';", '<p><Icon /></p>'))).toBeNull();
    expect(markup('<svg />', undefined, C("import * as Icon from './Icon.astro';", '<p><Icon.default /></p>'))).toBeNull();
  });
  it('markup changed on the instance counts as the component\'s own', () => {
    const p = C('', '<p>{Astro.props.pHtml ? <Fragment set:html={Astro.props.pHtml} /> : <>x</>}</p>');
    expect(detach(p, '<B pHtml="a <b>c</b>" />', on('b { color: red }'))).toBeNull();
    expect(detach(p, '<B pHtml="a <b>c</b>" />', on('i { color: red }'))).toBe('<p>a <b>c</b></p>');
  });
});

it('stylesReaching: the blocks at the top of the file that name something in the markup', () => {
  const a = '<style>.lead { color: red }</style>', b = '<style>p { color: red }</style>';
  const source = `<main></main>${a}<style>.x {}</style><style is:global>.lead {}</style><div>${a}</div>${b}`;
  expect(stylesReaching(source, '<p class="lead">x</p>')).toEqual([a, b]);
  expect(stylesReaching(source, '<b>x</b>')).toEqual([]);
});

// ⌥⌘K, then ⌥⌘B. The sources are those of createComponentPlan.test.ts.
describe('round trip', () => {
  const SITE = 'src/pages/blog/index.astro', LAB = 'src/component-pages/Lab.astro';
  const page = (frontmatter: string, body: string) => `---\n${frontmatter}\n---\n${body}\n`;
  const STYLED = '<main><p class="lead">Hi</p></main>\n<style>\n  .lead { color: red; }\n</style>\n<style>\n  .other { color: blue; }\n</style>\n<style is:global>\n  .lead { margin: 0 }\n</style>\n';
  const PLACED = page('// @sq-page-name Lab', '<div class="relative w-full min-h-screen">\n  <div class="w-[300px] absolute left-[80px] top-[60px]">\n    <p class="absolute left-[4px] top-[4px]">Hi</p>\n  </div>\n</div>');

  /** White space collapsed, the classes of each layer in one order. */
  const same = (markup: string) => markup.trim().replace(/\s+/g, ' ').replace(/class="([^"]*)"/g, (_, c: string) => `class="${[...new Set(c.split(' '))].filter(Boolean).sort().join(' ')}"`);

  function roundTrip(original: string, open: string, pageFile: string) {
    const source = original.replace(/\r\n/g, '\n');
    const start = source.indexOf(open), before = source.slice(0, start);
    const plan = planMakeComponentFromSource({ pageFile, pageSource: source, existingNames: [],
      line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') });
    const pageSource = plan.files[1].afterSource!;
    const own = (text: string) => scanTemplate(text, splitFrontmatter(text)?.templateStart).tags;
    const element = own(source).find(t => t.start === start)!;
    const tag = own(pageSource).find(t => t.name === plan.componentName)!;
    const component = plan.files[0].afterSource!;
    const result = inlineInstance({ componentPath: plan.componentPath, componentSource: component, pageFile, pageSource, tag });
    return { result, component, pageSource, element: source.slice(element.start, element.close?.end ?? element.openEnd) };
  }

  it.each<[string, string, string, string, string[]]>([
    ['a component inside', page("import Icon from '../components/Icon.astro';\n// @sq-page-name Lab", '<div class="relative w-full min-h-screen">\n  <button class="p-2"><Icon /> Go</button>\n</div>'), '<button', LAB, ['../components/Icon.astro']],
    ['one that is still used', page("import Icon from '../components/Icon.astro';\n// @sq-main Icon", '<Icon />\n<a><Icon /></a>'), '<a', LAB, ['../components/Icon.astro']],
    ['a main inside', page("import Icon from '../components/Icon.astro';\n// @sq-page-name Lab\n// @sq-main Icon", '<a><Icon class="absolute left-[4px] top-[4px]" /></a>'), '<a', LAB, ['../components/Icon.astro']],
    ['three kinds of imports', page("import hero from '../../assets/hero.png';\nimport { format as f, parse } from '@/lib/date';\nimport * as ui from '../../ui';", '<section><img src={hero.src} /><ui.Badge>{f(1)}</ui.Badge></section>'), '<section', SITE, ['../../assets/hero.png', '@/lib/date', '../../ui']],
    ['a list item', page("const { title } = Astro.props;\nconst posts = [], base = '/blog';", '<ul>\n  {posts.map((post, i) => (\n    <li class="py-2" data-n={i}><a href={`${base}/${post.slug}`}>{title}: {post.title}</a></li>\n  ))}\n</ul>'), '<li', SITE, []],
    ['its own loop', page('const items = [];\nconst color = 1;', '<ul style={{ color: "red", width: Math.max(1, 2) }}>{items.map((item) => <li>{item.a ? item.b : item.c}</li>)}</ul>'), '<ul', SITE, []],
    ['a property of the page', page('', '<div><p>{Astro.props.label}</p></div>'), '<p', 'src/components/Card.astro', []],
    ['a style', STYLED, '<p', SITE, []],
    ['a slot it fills', page("import Card from '../../components/Card.astro';", '<Card><p slot="footer" class="x">Hi</p></Card>'), '<p', SITE, []],
    ['slots it holds', '<div><main class="p-4"><slot /><slot name="aside" /></main></div>\n', '<main', 'src/layouts/Base.astro', []],
    ['a page with a layout', "---\nimport Layout from '../../layouts/Layout.astro';\n---\n<Layout>\n  <h1 class=\"text-4xl\">Hi</h1>\n</Layout>\n", '<h1', SITE, []],
    ['a name that is taken', page("import P from '../../sections/P.astro';\nconst P2 = 1;", '<P /><p>Hi</p>'), '<p>', SITE, []],
    ['a tag with a dash', '<my-card>Hi</my-card>\n', '<my-card', SITE, []],
    ['Windows line ends', '---\r\n---\r\n<div>\r\n  <p>Hi</p>\r\n</div>\r\n', '<p', SITE, []],
    ['one of two', page('', '<div>\n  <p>One</p>\n  <p>Two</p>\n</div>'), '<p>One', SITE, []],
    ['one that holds placed layers', PLACED, '<div class="w-[300px]', LAB, []],
    ['no frontmatter', '<p>One</p>\n<p>Two</p>\n', '<p>One', SITE, []],
    ['an import that comes back', page("import Icon from '../components/Icon.astro';\n// @sq-page-name Lab", '<div>\n  <a class="p-2"><Icon /></a>\n</div>'), '<a', LAB, ['../components/Icon.astro']],
  ])('%s', (_, source, open, file, specs) => {
    const { result, element, component, pageSource } = roundTrip(source, open, file);
    expect(result && same(result.markup)).toBe(same(element));
    expect(result!.imports.map(i => i.spec).sort()).toEqual([...specs].sort());
    for (const [style] of component.matchAll(/<style[\s\S]*?<\/style>/g)) expect(pageSource).toContain(style);
    expect(component.includes('<style>')).toBe(source === STYLED);
  });
  it('all properties at once give null', () => {
    expect(roundTrip(page('', '<div><p {...Astro.props}>x</p></div>'), '<p', 'src/components/Card.astro').result).toBeNull();
  });
});
