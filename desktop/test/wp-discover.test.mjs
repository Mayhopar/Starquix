import { describe, it, expect } from 'vitest';
import { discoverPages } from '../src/wp-import/discover.mjs';

const site = files => async url => files[url] ?? null;
// discoverPages(…) → { pages, capped, sitemap }: most tests read the pages.
const pagesOf = async (...args) => (await discoverPages(...args)).pages;

describe('discoverPages', () => {
  it('walks the WordPress core sitemap: pages first, same origin, no users', async () => {
    const pages = await pagesOf('https://ex.com/', site({
      'https://ex.com/wp-sitemap.xml': '<sitemapindex><sitemap><loc>https://ex.com/wp-sitemap-posts-post-1.xml</loc></sitemap><sitemap><loc>https://ex.com/wp-sitemap-posts-page-1.xml</loc></sitemap><sitemap><loc>https://ex.com/wp-sitemap-users-1.xml</loc></sitemap></sitemapindex>',
      'https://ex.com/wp-sitemap-posts-page-1.xml': '<urlset><url><loc>https://ex.com/about/</loc></url><url><loc>https://other.com/x/</loc></url></urlset>',
      'https://ex.com/wp-sitemap-posts-post-1.xml': '<urlset><url><loc>https://ex.com/hello-world/</loc></url></urlset>',
      'https://ex.com/wp-sitemap-users-1.xml': '<urlset><url><loc>https://ex.com/author/admin/</loc></url></urlset>',
    }));
    expect(pages).toEqual([{ url: 'https://ex.com/', type: null }, { url: 'https://ex.com/about/', type: 'page' }, { url: 'https://ex.com/hello-world/', type: 'post' }]);
  });

  it('reads Yoast sitemap_index.xml when the core sitemap is missing, skipping taxonomies', async () => {
    const pages = await pagesOf('https://ex.com', site({
      'https://ex.com/sitemap_index.xml': '<sitemapindex><sitemap><loc>https://ex.com/category-sitemap.xml</loc></sitemap><sitemap><loc>https://ex.com/page-sitemap.xml</loc></sitemap></sitemapindex>',
      'https://ex.com/page-sitemap.xml': '<urlset><url><loc>https://ex.com/contact/</loc></url></urlset>',
      'https://ex.com/category-sitemap.xml': '<urlset><url><loc>https://ex.com/category/news/</loc></url></urlset>',
    }));
    expect(pages).toEqual([{ url: 'https://ex.com/', type: null }, { url: 'https://ex.com/contact/', type: 'page' }]);
  });

  // Growth ledger, H11: a site is where its sitemap is.
  it('a site that lives in a folder of its address (a multisite’s /shop/, a blog at /blog/): its own sitemap, its own pages, its folder as home', async () => {
    const files = {
      'https://ex.com/wp-sitemap.xml': '<urlset><url><loc>https://ex.com/about/</loc></url><url><loc>https://ex.com/shop/</loc></url></urlset>',
      'https://ex.com/shop/wp-sitemap.xml': '<urlset><url><loc>https://ex.com/shop/</loc></url><url><loc>https://ex.com/shop/tents/</loc></url><url><loc>https://ex.com/about/</loc></url></urlset>',
    };
    expect(await pagesOf('https://ex.com/shop/', site(files))).toEqual([{ url: 'https://ex.com/shop/', type: null }, { url: 'https://ex.com/shop/tents/', type: null }]);
    // A page of a site at the top (no sitemap in its folder): the whole site, as before.
    expect(await pagesOf('https://ex.com/about/', site(files))).toEqual([{ url: 'https://ex.com/', type: null }, { url: 'https://ex.com/about/', type: null }, { url: 'https://ex.com/shop/', type: null }]);
  });

  it('falls back to the home page alone, whatever URL was pasted', async () => {
    expect(await discoverPages('https://ex.com/some/page?x=1', site({}))).toEqual({ pages: [{ url: 'https://ex.com/', type: null }], capped: false, sitemap: false });
  });

  it('a page’s type is its sub-sitemap’s (core and Yoast names, numbered or not); any other name says nothing', async () => {
    const pages = await pagesOf('https://ex.com', site({
      'https://ex.com/sitemap_index.xml': '<sitemapindex>' + ['post-sitemap2.xml', 'wp-sitemap-posts-case-study-1.xml', 'sitemap-misc.xml']
        .map(f => `<sitemap><loc>https://ex.com/${f}</loc></sitemap>`).join('') + '</sitemapindex>',
      'https://ex.com/post-sitemap2.xml': '<urlset><url><loc>https://ex.com/hello/</loc></url></urlset>',
      'https://ex.com/wp-sitemap-posts-case-study-1.xml': '<urlset><url><loc>https://ex.com/acme/</loc></url><url><loc>https://ex.com/hello/</loc></url></urlset>',
      'https://ex.com/sitemap-misc.xml': '<urlset><url><loc>https://ex.com/x/</loc></url></urlset>',
    }));
    expect(pages.slice(1)).toEqual([{ url: 'https://ex.com/hello/', type: 'post' }, { url: 'https://ex.com/acme/', type: 'case-study' }, { url: 'https://ex.com/x/', type: null }]);
  });

  it('stops at the cap, and says the sitemap had more', async () => {
    const locs = Array.from({ length: 30 }, (_, i) => `<url><loc>https://ex.com/p${i}/</loc></url>`).join('');
    const found = await discoverPages('https://ex.com', site({ 'https://ex.com/wp-sitemap.xml': `<urlset>${locs}</urlset>` }), 5);
    expect(found.pages).toHaveLength(5);
    expect(found.capped).toBe(true);
  });

  it('a cap the sitemap filled is the cap: the fallbacks (robots.txt, the home page’s links) add nothing on top', async () => {
    const found = await discoverPages('https://ex.com', site({
      'https://ex.com/wp-sitemap.xml': '<urlset><url><loc>https://ex.com/a/</loc></url></urlset>',
      'https://ex.com/': '<a href="/b/">B</a> <a href="/c/">C</a>',
    }), 1);
    expect(found).toEqual({ pages: [{ url: 'https://ex.com/', type: null }], capped: true, sitemap: false }); // full before any sitemap was read
    const crawled = await discoverPages('https://ex.com', site({ 'https://ex.com/': '<a href="/b/">B</a> <a href="/c/">C</a> <a href="/d/">D</a>' }), 3);
    expect(crawled.pages.map(p => p.url)).toEqual(['https://ex.com/', 'https://ex.com/b/', 'https://ex.com/c/']);
    expect(crawled.capped).toBe(true);
    expect(crawled.sitemap).toBe(false); // found by following links: the site has no sitemap for the copy to keep
  });

  it('the site lives where its address leads (www, https): the pages are that origin’s', async () => {
    const pages = await pagesOf('http://ex.com/', site({
      'https://www.ex.com/wp-sitemap.xml': '<urlset><url><loc>https://www.ex.com/about/</loc></url></urlset>',
    }), 500, async () => 'https://www.ex.com/');
    expect(pages.map(p => p.url)).toEqual(['https://www.ex.com/', 'https://www.ex.com/about/']);
  });

  it('an address that leads nowhere known (no final URL, a failed request) is taken as typed', async () => {
    for (const led of [async () => '', async () => { throw new Error('offline'); }, async () => 'not a url']) {
      expect((await pagesOf('https://ex.com/x', site({}), 500, led)).map(p => p.url)).toEqual(['https://ex.com/']);
    }
  });

  it('no sitemap at the usual addresses: the ones robots.txt names', async () => {
    const pages = await pagesOf('https://ex.com/', site({
      'https://ex.com/robots.txt': 'User-agent: *\nDisallow: /wp-admin/\nSitemap: https://ex.com/maps/all.xml\n',
      'https://ex.com/maps/all.xml': '<urlset><url><loc>https://ex.com/contact/</loc></url></urlset>',
    }));
    expect(pages.map(p => p.url)).toEqual(['https://ex.com/', 'https://ex.com/contact/']);
  });

  it('no sitemap at all: the pages the home page links to (same site, pages only, no further)', async () => {
    const pages = await pagesOf('https://ex.com/', site({
      'https://ex.com/': '<a href="/about/">About</a> <a href="https://ex.com/work/?ref=nav#top">Work</a> <a href="/about/">Again</a> <a href="/files/a.pdf">PDF</a>'
        + ' <a href="https://other.com/">Other</a> <a href="mailto:a@ex.com">Mail</a> <a href="/wp-login.php">Log in</a> <a href="#top">Top</a>',
      'https://ex.com/about/': '<a href="/deep/">Deep</a>',
    }));
    expect(pages.map(p => p.url)).toEqual(['https://ex.com/', 'https://ex.com/about/', 'https://ex.com/work/?ref=nav']);
  });
});

it('takes the whole sitemap by default (a blog lists its posts after its pages)', async () => {
  const locs = Array.from({ length: 150 }, (_, i) => `<url><loc>https://ex.com/posts/p${i}/</loc></url>`).join('');
  const pages = await pagesOf('https://ex.com', site({ 'https://ex.com/wp-sitemap.xml': `<urlset>${locs}</urlset>` }));
  expect(pages).toHaveLength(151);
  expect(pages[1]).toEqual({ url: 'https://ex.com/posts/p0/', type: null }); // a top-level sitemap's own name is no type
});
