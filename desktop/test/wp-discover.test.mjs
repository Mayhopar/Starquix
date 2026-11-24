import { describe, it, expect } from 'vitest';
import { discoverPages } from '../src/wp-import/discover.mjs';

const site = files => async url => files[url] ?? null;

describe('discoverPages', () => {
  it('walks the WordPress core sitemap: pages first, same origin, no users', async () => {
    const pages = await discoverPages('https://ex.com/', site({
      'https://ex.com/wp-sitemap.xml': '<sitemapindex><sitemap><loc>https://ex.com/wp-sitemap-posts-post-1.xml</loc></sitemap><sitemap><loc>https://ex.com/wp-sitemap-posts-page-1.xml</loc></sitemap><sitemap><loc>https://ex.com/wp-sitemap-users-1.xml</loc></sitemap></sitemapindex>',
      'https://ex.com/wp-sitemap-posts-page-1.xml': '<urlset><url><loc>https://ex.com/about/</loc></url><url><loc>https://other.com/x/</loc></url></urlset>',
      'https://ex.com/wp-sitemap-posts-post-1.xml': '<urlset><url><loc>https://ex.com/hello-world/</loc></url></urlset>',
      'https://ex.com/wp-sitemap-users-1.xml': '<urlset><url><loc>https://ex.com/author/admin/</loc></url></urlset>',
    }));
    expect(pages).toEqual(['https://ex.com/', 'https://ex.com/about/', 'https://ex.com/hello-world/']);
  });

  it('reads Yoast sitemap_index.xml when the core sitemap is missing, skipping taxonomies', async () => {
    const pages = await discoverPages('https://ex.com', site({
      'https://ex.com/sitemap_index.xml': '<sitemapindex><sitemap><loc>https://ex.com/category-sitemap.xml</loc></sitemap><sitemap><loc>https://ex.com/page-sitemap.xml</loc></sitemap></sitemapindex>',
      'https://ex.com/page-sitemap.xml': '<urlset><url><loc>https://ex.com/contact/</loc></url></urlset>',
      'https://ex.com/category-sitemap.xml': '<urlset><url><loc>https://ex.com/category/news/</loc></url></urlset>',
    }));
    expect(pages).toEqual(['https://ex.com/', 'https://ex.com/contact/']);
  });

  it('falls back to the home page alone, whatever URL was pasted', async () => {
    expect(await discoverPages('https://ex.com/some/page?x=1', site({}))).toEqual(['https://ex.com/']);
  });

  it('stops at the cap', async () => {
    const locs = Array.from({ length: 30 }, (_, i) => `<url><loc>https://ex.com/p${i}/</loc></url>`).join('');
    const pages = await discoverPages('https://ex.com', site({ 'https://ex.com/wp-sitemap.xml': `<urlset>${locs}</urlset>` }), 5);
    expect(pages).toHaveLength(5);
  });
});

it('takes the whole sitemap by default (a blog lists its posts after its pages)', async () => {
  const locs = Array.from({ length: 150 }, (_, i) => `<url><loc>https://ex.com/posts/p${i}/</loc></url>`).join('');
  const pages = await discoverPages('https://ex.com', site({ 'https://ex.com/wp-sitemap.xml': `<urlset>${locs}</urlset>` }));
  expect(pages).toHaveLength(151);
});
