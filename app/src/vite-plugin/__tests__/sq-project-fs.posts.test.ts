// @vitest-environment node
// The Pages list's posts (growth ledger, T): which collection a dynamic route reads, and a collection's entries
// without their bodies.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { discoverLocalPages, listLocalContentFiles, routeCollection } from '../project-fs';

let dir = '';
const write = (file: string, text: string) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
const route = (collection: string) => `---\nimport { getCollection, render } from 'astro:content';\nexport async function getStaticPaths() {\n  const posts = await getCollection('${collection}');\n  return posts.map((post) => ({ params: { slug: post.id }, props: { post } }));\n}\nconst tagsById = new Map((await getCollection('tags')).map((t) => [t.id, t]));\n---\n<h1>{Astro.props.post.data.title}</h1>\n`;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'sq-posts-'));
  write('src/pages/index.astro', '<h1>Home</h1>');
  write('src/pages/[...slug].astro', route('posts'));
  write('src/pages/docs/[slug].astro', '---\nexport function getStaticPaths() { return [{ params: { slug: "a" } }]; }\n---\n<p>doc</p>');
  write('src/content/posts/2026/11/a.mdx', '---\ntitle: "A"\ndate: 2026-11-22T19:24:00Z\ntags: ["Essays"]\n---\n\nA long body.\n\n---\n\nAfter a rule.\n');
  write('src/content/posts/b.md', '---\ntitle: B\n---\nBody of B');
  write('src/content/posts/bare.md', 'No front matter at all');
  write('src/content/notes/n.mdx', '---\ntitle: N\n---\nNote');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('the Pages list’s posts, from the project’s files', () => {
  it('a dynamic route says which collection its pages come from: the one its getStaticPaths reads', () => {
    const pages = discoverLocalPages(dir);
    expect(pages.find((p) => p.route === '/[...slug]')).toMatchObject({ dynamic: true, collection: 'posts' });
    expect(pages.find((p) => p.route === '/docs/[slug]')).not.toHaveProperty('collection'); // it reads none
    expect(pages.find((p) => p.route === '/')).not.toHaveProperty('collection');
  });

  it('…read in its getStaticPaths — either spelling — where an entry’s id fills the parameter; anything else is not a route of posts', () => {
    const page = (script: string) => `---\nimport { getCollection } from 'astro:content';\n${script}\nconst { post } = Astro.props;\n---\n<h1 />`;
    expect(routeCollection(page("export const getStaticPaths = async () => (await getCollection(\"notes\")).map((n) => ({ params: { id: n.slug }, props: { n } }));"))).toBe('notes');
    // a paginated list of posts
    expect(routeCollection(page("export async function getStaticPaths({ paginate }) {\n  return paginate(await getCollection('posts'), { pageSize: 10 });\n}"))).toBeUndefined();
    // two collections
    expect(routeCollection(page("export async function getStaticPaths() {\n  const all = [...await getCollection('posts'), ...await getCollection('notes')];\n  return all.map((e) => ({ params: { slug: e.id } }));\n}"))).toBeUndefined();
    // paths from elsewhere; a collection read after the function is not its
    expect(routeCollection(page("export function getStaticPaths() {\n  return [{ params: { slug: 'a' } }];\n}\nconst tags = await getCollection('tags');"))).toBeUndefined();
    expect(routeCollection('<h1>No script</h1>')).toBeUndefined();
  });

  it('one collection’s entries without their bodies: the front matter is all a list needs', () => {
    expect(listLocalContentFiles(dir, { collection: 'posts', heads: true })).toEqual({
      'src/content/posts/2026/11/a.mdx': '---\ntitle: "A"\ndate: 2026-11-22T19:24:00Z\ntags: ["Essays"]\n---\n',
      'src/content/posts/b.md': '---\ntitle: B\n---\n',
      'src/content/posts/bare.md': '',
    });
  });
});
