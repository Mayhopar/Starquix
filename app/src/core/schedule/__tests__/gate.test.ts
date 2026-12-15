import { describe, expect, it } from 'vitest';
import { DATE_GATE, GATE_FILTER, parseBlogBinding } from '@/utils/blogBinding';
import { postRouteSource } from '@/core/post/postLayoutSource';
import { earlyLinks, gateListPage, gateRoute, ungatedReads } from '../schedule';

const LIST = `---
import { getCollection } from 'astro:content';
import BlogSlot from '../components/BlogSlot.astro';
import BlogCard from '../components/BlogCard.astro';
import Layout1 from '../layouts/Layout1.astro';
const posts = (await getCollection('blog'))
  .sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
---

<Layout1>
  <BlogSlot>
    <Fragment slot="posts">
      {posts.map((post) => <a href={\`/blog/\${post.slug}\`} class="block" data-sq-post-slug={post.slug}><BlogCard post={post} /></a>)}
    </Fragment>
  </BlogSlot>
</Layout1>
`;

describe('gateListPage', () => {
  it('gates a canonical slot, which still parses canonical', () => {
    const out = gateListPage(LIST, 'blog')!;
    expect(parseBlogBinding(out)).toMatchObject({ gated: true, custom: false, sort: 'date-desc' });
  });
  it('is idempotent', () => {
    const once = gateListPage(LIST, 'blog')!;
    expect(gateListPage(once, 'blog')).toBe(once);
  });
  it('leaves a page of another collection alone', () => {
    expect(gateListPage(LIST, 'docs')).toBe(LIST);
  });
  it('refuses a hand-written slot (null)', () => {
    expect(gateListPage(LIST.replace('.sort(', '.reverse().sort('), 'blog')).toBeNull();
  });
});

describe('gateRoute', () => {
  const route = postRouteSource('blog', '../../layouts/PostLayout.astro', true);
  it('gates the route Starquix writes, once', () => {
    const out = gateRoute(route, 'blog')!;
    expect(out).toContain(`getCollection('blog', (p) => ${DATE_GATE})`);
    expect(gateRoute(out, 'blog')).toBe(out);
  });
  it('refuses any other shape (null)', () => {
    expect(gateRoute("const all = await getCollection('blog');", 'blog')).toBeNull();
  });
});

describe('ungatedReads', () => {
  it('names each file whose getCollection statement for the collection lacks the gate', () => {
    expect(ungatedReads('blog', {
      'src/pages/a.astro': `const posts = (await getCollection('blog'))\n  ${GATE_FILTER};`,
      'src/pages/rss.xml.js': 'const posts = await getCollection("blog");',
      'src/pages/blog/[slug].astro': `const posts = await getCollection('blog', (p) => ${DATE_GATE});`,
      'src/pages/docs.astro': "const docs = await getCollection('docs');",
    })).toEqual(['src/pages/rss.xml.js']);
  });
});

describe('earlyLinks', () => {
  it('a post that links to a later post is listed', () => {
    expect(earlyLinks([
      { slug: 'a', date: '2026-12-14', body: 'Read next: [B](/blog/b)' },
      { slug: 'b', date: '2026-12-17', body: 'Back to [A](/blog/a)' },
    ], 'blog')).toEqual([{ from: 'a', to: 'b' }]);
  });
});
