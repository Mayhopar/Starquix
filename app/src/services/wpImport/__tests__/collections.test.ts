import { describe, it, expect } from 'vitest';
import { buildCollections } from '../collections';
import type { OutNode } from '../decode';

const el = (tag: string, children: Array<OutNode | string> = [], attrs: Record<string, string> = {}, classes: string[] = []): OutNode =>
  ({ tag, attrs, classes, children });
const head = (title: string) => ({ title: `${title} - Site`, description: `About ${title}`, lang: 'en', meta: [] });
const post = (slug: string, title: string, date: string, body: string[], related: string[]) => ({
  route: `/posts/${slug}/`, head: head(title), bodyClasses: ['m-0'], active: '/posts/',
  content: [el('article', [
    el('h1', [title], {}, ['text-[32px]']),
    el('time', [date]),
    el('div', body.map((t) => el('p', [t], {}, ['mt-[16px]'])), {}, ['body']),
    el('h2', ['Related']),
    el('ul', related.map((r) => el('li', [el('a', [r.toUpperCase()], { href: `/posts/${r}/` })]))),
  ])],
});
const pages = [
  post('one', 'One', 'September 23, 2026', ['a {1}', 'b'], ['two', 'three']),
  post('two', 'Two', 'August 7, 2025', ['c'], ['one', 'three']),
  post('three', 'Three', 'May 10, 2025', ['d', 'e', 'f'], ['one']),
  { route: '/about/', head: head('About'), bodyClasses: ['m-0'], active: '', content: [el('p', ['me'])] },
];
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

describe('buildCollections', () => {
  it('a URL group with a shared template becomes a collection; other pages stay pages', () => {
    expect([...entries].sort()).toEqual([0, 1, 2]);
    expect(files['src/content.config.ts']).toContain("const posts = defineCollection({\n  loader: glob({ pattern: '**/[^_]*.{md,mdx}', base: './src/content/posts' }),");
    expect(files['src/content.config.ts']).toMatch(/title: z\.string\(\),\s*date: z\.coerce\.date\(\),/);
    expect(files['src/content.config.ts']).toContain('export const collections = { posts };');
  });

  it('entries are MDX with flat frontmatter; the body is Markdown', () => {
    expect(files['src/content/posts/one.mdx']).toBe([
      '---', 'title: "One"', 'date: 2026-09-23', 'relatedLink: ["/posts/two/","/posts/three/"]', 'relatedTitle: ["TWO","THREE"]',
      'description: "About One"', '---', '', 'a \\{1}', '', 'b', '',
    ].join('\n'));
  });

  it('one route renders every entry in the editor’s shape: getStaticPaths, render(), <Content />, post.data bindings', () => {
    const route = files['src/pages/posts/[slug].astro'];
    expect(route).toContain("const posts = await getCollection('posts');\n  return posts.map((post) => ({ params: { slug: post.id }, props: { post } }));");
    expect(route).toContain('const { Content } = await render(post);');
    expect(route).toContain('title={`${post.data.title} - Site`} description={post.data.description}');
    expect(route).toMatch(/<h1 class="text-\[32px\]">\{post\.data\.title\}<\/h1>/);
    expect(route).toContain("{post.data.date.toLocaleDateString(\"en-US\", {\"month\":\"long\",\"day\":\"numeric\",\"year\":\"numeric\",\"timeZone\":\"UTC\"})}");
    expect(route).toMatch(/<div class="body wp-prose-posts">\s*<Content \/>\s*<\/div>/);
    expect(route).toContain('post.data.relatedLink.map((_, i) => <PostsRelatedItem link={post.data.relatedLink[i]} title={post.data.relatedTitle[i]} />)');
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

  it('a list item is a component with props', () => {
    expect(files['src/components/Posts/PostsRelatedItem.astro']).toBe([
      '---', 'interface Props { link?: string; title?: string }', 'const { link, title } = Astro.props;', '---',
      '<li>', '  <a href={link}>{title}</a>', '</li>', '',
    ].join('\n'));
  });

  it('the body look is one CSS file the route imports', () => {
    expect(files['src/styles/wp-prose-posts.css']).toContain(':where(.wp-prose-posts) :where(p):not([class]) { @apply mt-[16px]; }');
    expect(files['src/pages/posts/[slug].astro']).toContain("import '../../styles/wp-prose-posts.css';");
  });
});
