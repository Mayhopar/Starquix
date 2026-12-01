import { describe, it, expect } from 'vitest';
import { bindSlots, buildCollections } from '../collections';
import { renderNode } from '../emit';
import { parseBlogBindings } from '@/utils/blogBinding';
import type { OutNode } from '../decode';

const el = (tag: string, children: Array<OutNode | string> = [], attrs: Record<string, string> = {}, classes: string[] = []): OutNode =>
  ({ tag, attrs, classes, children });
const head = (title: string) => ({ title: `${title} - Site`, description: `About ${title}`, lang: 'en', meta: [] });
const post = (slug: string, title: string, date: string, body: string[], related: string[], tags = ['news', 'misc'], popular = ['two', 'three']) => ({
  route: `/posts/${slug}/`, head: head(title), bodyClasses: ['m-0'], active: '/posts/',
  content: [el('article', [
    el('h1', [title], {}, ['text-[32px]']),
    el('time', [date]),
    el('div', body.map((t) => el('p', [t], {}, ['mt-[16px]'])), {}, ['body']),
    el('nav', tags.map((t) => el('a', [t], { href: `/tags/${t}/` }))),
    el('h2', ['Popular']),
    el('ol', popular.map((r) => el('li', [el('a', [r.toUpperCase()], { href: `/posts/${r}/` }, ['pop'])]))),
    el('h2', ['Related']),
    el('ul', related.map((r, i) => el('li', [el('a', [r.toUpperCase()], { href: `/posts/${r}/` })], {}, i === related.length - 1 ? [] : ['sep']))),
  ])],
});
const pages = [
  post('one', 'One', 'September 23, 2026', ['a {1}', 'b'], ['two', 'three']),
  post('two', 'Two', 'August 7, 2025', ['c'], ['one', 'three'], ['news'], ['three']),
  post('three', 'Three', 'May 10, 2025', ['d', 'e', 'f'], ['one']),
  { route: '/about/', head: head('About'), bodyClasses: ['m-0'], active: '', content: [el('p', ['me'])] },
];
// A blog page listing the posts newest first, a divider under all but the last: the editor's Blog list.
const card = (slug: string, last: boolean) => el('a', [slug.toUpperCase()], { href: `/posts/${slug}/` }, last ? ['row'] : ['row', 'line']);
const blog = { route: '/blog/', head: head('Blog'), bodyClasses: ['m-0'], active: '/blog/',
  content: [el('main', [el('h1', ['Blog']), el('div', ['one', 'two', 'three'].map((s, i) => card(s, i === 2)), {}, ['grid', 'gap-[8px]'])])] };
const withBlog = buildCollections([...pages, blog]);
const { files, entries } = buildCollections(pages);
// A fourth post whose header carries an extra badge the others lack: that part is its own (optional) HTML.
const odd = post('four', 'Four', 'June 1, 2025', ['g'], ['one']);
(odd.content[0] as OutNode).children.splice(1, 0, el('span', ['NEW'], {}, ['badge']));
const mixed = buildCollections([...pages.slice(0, 3), odd]);
// A fifth post designed differently: parts of its own all over (three or more) — a page of its own, not an entry.
const other = post('five', 'Five', 'June 2, 2025', ['h'], ['one']);
(other.content[0] as OutNode).children.splice(1, 0, el('span', ['A'], {}, ['x']));
(other.content[0] as OutNode).children.splice(3, 0, el('span', ['B'], {}, ['y']));
(other.content[0] as OutNode).children.push(el('span', ['C'], {}, ['z']));
const five = buildCollections([...pages.slice(0, 3), odd, other]);

// Pages of a sitemap type (docs/plans/2026-11-26-wordpress-import-growth-ledger.md, C): one template whatever their URLs.
const typed = (route: string, title: string, type: string) => ({ route, type, head: head(title), bodyClasses: [], active: '',
  content: [el('article', [el('h1', [title]), el('div', [el('p', [`${title} one.`]), el('p', [`${title} two.`])], {}, ['body'])])] });

describe('sitemap types', () => {
  it('flat post names are one collection, routed at the site root', () => {
    const out = buildCollections([typed('/a/', 'A', 'post'), typed('/b/', 'B', 'post'), typed('/c/', 'C', 'post'), typed('/about/', 'About', 'page')]);
    expect([...out.entries].sort()).toEqual([0, 1, 2]);
    expect(Object.keys(out.files)).toEqual(expect.arrayContaining(['src/content/posts/a.mdx', 'src/pages/[slug].astro']));
    expect(out.files['src/pages/[slug].astro']).toContain("import SiteLayout from '../layouts/SiteLayout.astro';");
  });

  it('posts under category paths are one collection; ids keep the path', () => {
    const out = buildCollections([typed('/news/a/', 'A', 'post'), typed('/tech/b/', 'B', 'post'), typed('/news/c/', 'C', 'post')]);
    expect(Object.keys(out.files)).toEqual(expect.arrayContaining(['src/content/posts/news/a.mdx', 'src/content/posts/tech/b.mdx', 'src/pages/[...slug].astro']));
  });

  it('a type whose pages share a first segment keeps its route and name there', () => {
    const out = buildCollections([typed('/work/a/', 'A', 'case'), typed('/work/b/', 'B', 'case'), typed('/work/c/', 'C', 'case')]);
    expect(Object.keys(out.files)).toEqual(expect.arrayContaining(['src/content/work/a.mdx', 'src/pages/work/[slug].astro']));
  });

  it('pages are never one template by type: only the URL rule groups them', () => {
    const out = buildCollections([typed('/a/', 'A', 'page'), typed('/b/', 'B', 'page'), typed('/c/', 'C', 'page')]);
    expect(out.entries.size).toBe(0);
  });

  it('one dynamic route per folder: of two flat types, the larger keeps the root and the other stays pages', () => {
    const out = buildCollections([...'abcd'.split('').map((s) => typed(`/p-${s}/`, s, 'post')), ...'xyz'.split('').map((s) => typed(`/c-${s}/`, s, 'case'))]);
    expect([...out.entries].sort()).toEqual([0, 1, 2, 3]);
    expect(out.files['src/content.config.ts']).toContain('export const collections = { posts };');
  });
});

describe('lists that are the same on every entry', () => {
  const menu = () => el('ul', [el('li', [el('a', ['About'], { href: '/about/' })]), el('li', [el('a', ['Work'], { href: '/work/' })], {}, ['wide'])]);
  const recent = () => el('ol', [el('li', [el('a', ['A'], { href: '/posts/a/' })]), el('li', [el('a', ['B'], { href: '/posts/b/' })])]);
  const page = (slug: string, title: string) => ({ route: `/posts/${slug}/`, head: head(title),
    content: [el('nav', [menu()]), el('article', [el('h1', [title]), el('div', [el('p', [`${title} one.`]), el('p', ['two'])], {}, ['body'])]), el('aside', [recent()])] });
  const out = buildCollections([page('a', 'A'), page('b', 'B'), page('c', 'C')]);

  it('a menu is template markup: nothing is copied into each entry', () => {
    expect(out.files['src/pages/posts/[slug].astro']).toContain('<a href="/work/">Work</a>');
    expect(out.files['src/content/posts/a.mdx']).not.toMatch(/\/about\/|Work/);
  });

  it('a list of other entries stays bound to them (their slugs), though every entry lists the same ones', () => {
    expect(out.files['src/content/posts/c.mdx']).toMatch(/^\w+: \["a","b"\]$/m);
  });
});

describe('entry SEO', () => {
  const entry = (slug: string, title: string, seo: Record<string, unknown>) => ({ ...typed(`/posts/${slug}/`, title, 'post'),
    seo: { rest: [{ property: 'og:type', content: 'article' }, { property: 'article:modified_time', content: slug }], ...seo } });
  const out = buildCollections([
    entry('a', 'A', { image: '/wp-assets/a.png', shareTitle: 'A share', shareDescription: 'About A' }),
    entry('b', 'B', { image: '/wp-assets/b.png', shareTitle: 'B - Site', shareDescription: 'Other words', noindex: true }),
    entry('c', 'C', { shareTitle: 'C - Site', shareDescription: 'About C', canonical: 'https://ex.com/elsewhere/' }),
  ]);
  const route = out.files['src/pages/posts/[slug].astro'];

  it('each entry has its own share image and texts under the editor’s post keys — only where they differ from its title and description', () => {
    expect(out.files['src/content/posts/a.mdx']).toMatch(/^ogImage: "\/wp-assets\/a\.png"$/m);
    expect(out.files['src/content/posts/a.mdx']).toMatch(/^ogTitle: "A share"$/m);
    expect(out.files['src/content/posts/a.mdx']).not.toMatch(/^ogDescription:/m);     // "About A" is its description
    expect(out.files['src/content/posts/b.mdx']).not.toMatch(/^ogTitle:/m);           // "B - Site" is its title
    expect(out.files['src/content/posts/b.mdx']).toMatch(/^ogDescription: "Other words"$/m);
    expect(out.files['src/content/posts/b.mdx']).toMatch(/^noindex: true$/m);
    expect(out.files['src/content/posts/c.mdx']).toMatch(/^canonical: "https:\/\/ex\.com\/elsewhere\/"$/m);
    expect(out.files['src/content/posts/c.mdx']).not.toMatch(/^ogImage:/m);
  });

  it('the route feeds the layout from the entry (the forms the editor reads); metas every entry has alike stay, the others go', () => {
    for (const attr of ['image={post.data.ogImage}', 'shareTitle={post.data.ogTitle ?? `${post.data.title} - Site`}',
      'shareDescription={post.data.ogDescription ?? post.data.description}', 'noindex={post.data.noindex}', 'canonical={post.data.canonical}',
      'meta={[{"property":"og:type","content":"article"}]}']) expect(route).toContain(attr);
    expect(out.files['src/content.config.ts']).toMatch(/ogImage: z\.string\(\)\.optional\(\),[\s\S]*noindex: z\.boolean\(\)\.optional\(\),/);
  });
});

describe('buildCollections', () => {
  it('a URL group with a shared template becomes a collection; other pages stay pages', () => {
    expect([...entries].sort()).toEqual([0, 1, 2]);
    expect(files['src/content.config.ts']).toContain("const posts = defineCollection({\n  loader: glob({ pattern: '**/[^_]*.{md,mdx}', base: './src/content/posts' }),");
    expect(files['src/content.config.ts']).toMatch(/title: z\.string\(\),\s*date: z\.coerce\.date\(\),/);
    expect(files['src/content.config.ts']).toContain('export const collections = { posts };');
  });

  it('entries are MDX with flat frontmatter; the body is Markdown', () => {
    expect(files['src/content/posts/one.mdx']).toBe([
      '---', 'title: "One"', 'date: 2026-09-23', 'tagsLink: ["/tags/news/","/tags/misc/"]', 'tagsTitle: ["news","misc"]',
      'popular: ["two","three"]', 'related: ["two","three"]', 'description: "About One"', 'cardTitle: "ONE"', '---', '', 'a \\{1}', '', 'b', '',
    ].join('\n'));
  });

  it('a list of other entries is their slugs; what it shows of each is that entry’s own field, rendered by its card', () => {
    const route = files['src/pages/posts/[slug].astro'];
    expect(route).toContain("const postsById = new Map((await getCollection('posts')).map((entry) => [entry.id, entry]));");
    // The last item's own look (no divider) is the site's CSS rule, said the same way: not-last items have the divider.
    expect(route).toContain('post.data.related.map((id) => <PostsRelatedCard post={postsById.get(id)} />)');
    expect(files['src/components/PostsRelatedCard.astro']).toBe([
      '---', "import type { CollectionEntry } from 'astro:content';",
      "type Props = { post: CollectionEntry<'posts'> };", 'const { post } = Astro.props;', '---',
      '<li class="[&:not(:last-child)]:sep">', '  <a href={`/posts/${post.id}/`}>{post.data.cardTitle}</a>', '</li>', '',
    ].join('\n'));
    expect(files['src/content.config.ts']).toMatch(/related: z\.array\(z\.string\(\)\),/);
    expect(files['src/content.config.ts']).not.toContain('relatedTitle');
    // Two lists showing the same fact of an entry share one field, also when the first shows only some entries.
    expect(files['src/content.config.ts']).not.toContain('cardTitle2');
    expect(files['src/components/PostsCard.astro']).toContain('<a class="pop" href={`/posts/${post.id}/`}>{post.data.cardTitle}</a>'); // the first list's card
  });

  it('one route renders every entry in the editor’s shape: getStaticPaths, render(), <Content />, post.data bindings', () => {
    const route = files['src/pages/posts/[slug].astro'];
    expect(route).toContain("const posts = await getCollection('posts');\n  return posts.map((post) => ({ params: { slug: post.id }, props: { post } }));");
    expect(route).toContain('const { Content } = await render(post);');
    expect(route).toContain('title={`${post.data.title} - Site`} description={post.data.description}');
    expect(route).toMatch(/<h1 class="text-\[32px\]">\{post\.data\.title\}<\/h1>/);
    expect(route).toContain("{post.data.date && new Date(post.data.date).toLocaleDateString(\"en-US\", {\"month\":\"long\",\"day\":\"numeric\",\"year\":\"numeric\",\"timeZone\":\"UTC\"})}");
    expect(route).toMatch(/<div class="body wp-prose-posts">\s*<Content \/>\s*<\/div>/);
    expect(route).toContain('post.data.tagsLink.map((_, i) => <PostsTagsItem link={post.data.tagsLink[i]} title={post.data.tagsTitle[i]} />)');
  });

  it('a part only one page has is that entry’s own optional HTML: the page stays an entry', () => {
    expect([...mixed.entries].sort()).toEqual([0, 1, 2, 3]);
    expect(mixed.files['src/content/posts/four.mdx']).toMatch(/^(\w+Html|html): "<span class=\\"badge\\">NEW<\/span>"$/m);
    expect(mixed.files['src/content/posts/one.mdx']).not.toMatch(/Html:/);
  });

  it('a page with three or more parts of its own is designed differently: it stays a page', () => {
    expect([...five.entries].sort()).toEqual([0, 1, 2, 3]);
    expect(five.files['src/content/posts/five.mdx']).toBeUndefined();
  });

  it('a page with parts of its own beside the site’s wrappers (slots the route can’t fill) stays a page', () => {
    const { entries: kept, files: out } = buildCollections([...pages.slice(0, 3), { ...post('four', 'Four', 'June 1, 2025', ['g'], ['one']), beside: true }]);
    expect([...kept].sort()).toEqual([0, 1, 2]);
    expect(out['src/content/posts/four.mdx']).toBeUndefined();
  });

  it('date permalinks (/2002/06/slug/) across years are one collection, its route the dates themselves', () => {
    const dated = [['2002/06/one', 'One'], ['2002/07/two', 'Two'], ['2003/01/three', 'Three']].map(([path, title], i) =>
      ({ ...post(title.toLowerCase(), title, `May ${i + 1}, 2025`, ['x'], []), route: `/${path}/` }));
    const out = buildCollections(dated);
    expect([...out.entries].sort()).toEqual([0, 1, 2]);
    expect(out.files['src/content/posts/2003/01/three.mdx']).toBeDefined();
    expect(out.files['src/pages/[...slug].astro']).toContain("const posts = await getCollection('posts');");
    expect(out.files['src/content.config.ts']).toContain("base: './src/content/posts'");
  });

  it('items with whitespace between them render it between them', () => {
    const spaced = pages.slice(0, 3).map((p) => ({ ...p, content: [el('nav', [el('a', ['x'], { href: '/x/' }), ' ', el('a', ['y'], { href: '/y/' })])] }));
    spaced[1].content = [el('nav', [el('a', ['z'], { href: '/z/' })])];
    const out = buildCollections(spaced);
    expect([...out.entries].sort()).toEqual([0, 1, 2]);
    expect(out.files['src/pages/posts/[slug].astro']).toMatch(/\.map\(\(_, i\) => <>\{i > 0 && " "\}<Posts\w+Item /);
  });

  it('a list item that links outside the collections is a component with props', () => {
    expect(files['src/components/Posts/PostsTagsItem.astro']).toBe([
      '---', 'interface Props { link?: string; title?: string }', 'const { link, title } = Astro.props;', '---',
      '<a href={link}>{title}</a>', '',
    ].join('\n'));
  });

  it('a page list of entries in an order the editor can query is its Blog list (BlogSlot + card)', () => {
    const page = withBlog.pages.get(4)!;
    expect(page.slots).toEqual([{ collection: 'posts', sort: 'date-desc', limit: null, filter: null, card: 'PostsBlogCard' }]);
    expect(JSON.stringify(page.content)).toContain('"tag":"BlogSlot"');
    expect(withBlog.files['src/components/PostsBlogCard.astro']).toContain(
      '<a class="row [[data-sq-post-slug]:not(:last-child)>&]:line" href={`/posts/${post.id}/`}>{post.data.cardTitle}</a>');
    const source = bindSlots(`---\nimport SiteLayout from '../../layouts/SiteLayout.astro';\n---\n${renderNode(page.content[0] as OutNode, 0)}\n`, page.slots, 'src/pages/blog/index.astro',
      (f) => withBlog.files[f] ?? null);
    expect(parseBlogBindings(source)[0]).toMatchObject({ collection: 'posts', sort: 'date-desc', limit: null, custom: false });
    expect(source).toContain('<div class="contents" data-sq-post-slug={post.id}><PostsBlogCard post={post} /></div>');
    expect(source).toContain("import BlogSlot from '../../components/BlogSlot.astro';");
    expect(withBlog.files['src/components/BlogSlot.astro']).toContain('data-blog-source="posts"');
    expect(withBlog.files['src/components/BlogCard.astro']).toContain('@name BlogCard');
  });

  it('posts of the same day keep the list’s order: their dates get times in it (the day shown stays the same)', () => {
    const sameDay = [post('one', 'One', 'May 10, 2025', ['a'], ['two']), post('two', 'Two', 'May 10, 2025', ['b'], ['one']),
      post('three', 'Three', 'May 9, 2025', ['c'], ['one'])];
    const list = { ...blog, content: [el('main', [el('div', ['two', 'one', 'three'].map((s, i) => card(s, i === 2)), {}, ['grid'])])] };
    const out = buildCollections([...sameDay, list]);
    expect(out.pages.get(3)?.slots[0]).toMatchObject({ sort: 'date-desc', limit: null });
    expect(out.files['src/content/posts/two.mdx']).toMatch(/^date: 2025-05-10T00:00:02Z$/m);
    expect(out.files['src/content/posts/one.mdx']).toMatch(/^date: 2025-05-10T00:00:01Z$/m);
    expect(out.files['src/content/posts/three.mdx']).toMatch(/^date: 2025-05-09$/m);
  });

  it('a post’s own published time (article:published_time, JSON-LD) orders same-day posts; the day shown stays the site’s', () => {
    const at = (p: ReturnType<typeof post>, ...published: string[]) => ({ ...p, head: { ...p.head, published } });
    const sameDay = [at(post('one', 'One', 'May 10, 2025', ['a'], ['two']), '2025-05-10T08:15:00+02:00'),
      // Open Graph in UTC (the 11th), the page's <time datetime> on the site's clock (the 10th, the day shown): the latter
      at(post('two', 'Two', 'May 10, 2025', ['b'], ['one']), '2025-05-11T06:30:00+00:00', '2025-05-10T23:30:00-07:00'),
      at(post('three', 'Three', 'May 9, 2025', ['c'], ['one']), '2025-05-09')];
    const list = { ...blog, content: [el('main', [el('div', ['two', 'one', 'three'].map((s, i) => card(s, i === 2)), {}, ['grid'])])] };
    const out = buildCollections([...sameDay, list]);
    expect(out.pages.get(3)?.slots[0]).toMatchObject({ sort: 'date-desc', limit: null });
    expect(out.files['src/content/posts/two.mdx']).toMatch(/^date: 2025-05-10T23:30:00Z$/m); // the site's wall clock
    expect(out.files['src/content/posts/one.mdx']).toMatch(/^date: 2025-05-10T08:15:00Z$/m);
    expect(out.files['src/content/posts/three.mdx']).toMatch(/^date: 2025-05-09$/m); // a day without a time stays a day
  });

  it('a page list in no order the editor can query stays as it is', () => {
    const shuffled = { ...blog, content: [el('main', [el('div', ['two', 'one', 'three'].map((s, i) => card(s, i === 2)), {}, ['grid'])])] };
    const out = buildCollections([...pages, shuffled]);
    expect(out.pages.has(4)).toBe(false);
    expect(Object.keys(out.files).filter((f) => /Blog|PostsBlogCard/.test(f))).toEqual([]); // nothing of the attempt is left
    expect(out.files['src/content/posts/one.mdx']).toBe(files['src/content/posts/one.mdx']);
  });

  it('the body look is one CSS file the route imports', () => {
    expect(files['src/styles/wp-prose-posts.css']).toContain(':where(.wp-prose-posts) :where(p):not([class]) { @apply mt-[16px]; }');
    expect(files['src/pages/posts/[slug].astro']).toContain("import '../../styles/wp-prose-posts.css';");
  });
});
