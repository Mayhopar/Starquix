// WordPress import: which pages to capture — the site's sitemap (pages before posts), else the pages its home page links
// to; same origin only.
const CANDIDATES = ['wp-sitemap.xml', 'sitemap_index.xml', 'sitemap.xml']; // beside the site's home
const SKIP = /users|author|taxonom|category|post_tag|tag-sitemap|format/i;
const locs = xml => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));

// A page of the site: on its origin and inside its folder (the whole origin for a site at the top).
function sameOrigin(href, home) {
  try { const url = new URL(href); return url.origin === home.origin && url.pathname.startsWith(home.pathname) ? url : null; } catch { return null; }
}

// What kind of page a sub-sitemap lists, when its name says: WordPress core `wp-sitemap-posts-<type>-<n>.xml`, Yoast and
// Rank Math `<type>-sitemap<n>.xml`. Any other name says nothing (null).
const typeOf = url => {
  const file = new URL(url).pathname.split('/').pop() ?? '';
  return file.match(/^wp-sitemap-posts-(.+)-\d+\.xml$/)?.[1] ?? file.match(/^(.+)-sitemap\d*\.xml$/)?.[1] ?? null;
};

// A link that isn't a page of the site to import: a file, the admin, a feed.
const NOT_A_PAGE = /\.(pdf|zip|docx?|xlsx?|pptx?|jpe?g|png|gif|webp|avif|svg|mp4|webm|mp3|xml|json|css|js)$|\/(wp-admin|wp-login\.php|wp-json|feed)(\/|$)/i;
const CRAWLED = 50;

// The site's pages, each with its type: where the address leads (www, https), the whole sitemap there (a blog's posts
// come after its pages) — at the usual addresses, else the ones robots.txt names — and with no sitemap at all, the pages
// the home page links to. `capped`: the sitemap lists more than `max` (which keeps a project under the importer's 2,000 files).
// A site is where its sitemap is: one that lives in a folder of its address (a multisite's /shop/, a blog at /blog/)
// has its own there — its pages are the ones inside the folder, the folder is its home. No sitemap in the folder the
// address names: the site at the top, whatever page of it was pasted.
export async function discoverPages(siteUrl, fetchText, max = 500, finalUrl = async url => url) {
  let given = new URL(siteUrl);
  try { given = new URL(await finalUrl(siteUrl)); } catch { /* as typed */ }
  const folder = new URL('.', given), top = new URL('/', given);
  if (folder.pathname !== '/') {
    const inFolder = await pagesUnder(folder, fetchText, max, false);
    if (inFolder.sitemap) return inFolder;
  }
  return pagesUnder(top, fetchText, max, true);
}

/** `search`: with no sitemap at the usual addresses, look further — robots.txt, then the home page's links. */
async function pagesUnder(home, fetchText, max, search) {
  const found = new Map([[home.href, null]]); // url → type
  const seen = new Set();
  let capped = false;
  let sitemap = false; // a sitemap was read: the copy keeps one
  async function walk(url, depth) {
    if (seen.has(url) || depth > 2) return;
    if (found.size >= max) { capped = true; return; }
    seen.add(url);
    const xml = await fetchText(url).catch(() => null);
    if (typeof xml !== 'string') return;
    if (/<sitemapindex/.test(xml)) {
      const children = locs(xml).filter(u => !SKIP.test(u)).sort((a, b) => /page/.test(b) - /page/.test(a));
      for (const child of children) if (sameOrigin(child, home)) await walk(child, depth + 1);
      return;
    }
    if (!/<urlset/.test(xml)) return;
    sitemap = true;
    const type = depth > 0 ? typeOf(url) : null; // the top-level sitemap's own name (wp-sitemap.xml) is no type
    for (const loc of locs(xml)) {
      const page = sameOrigin(loc, home);
      if (!page) continue;
      page.hash = '';
      if (found.has(page.href)) continue; // listed twice: its first type
      if (found.size >= max) { capped = true; return; }
      found.set(page.href, type);
    }
  }
  for (const path of CANDIDATES) {
    if (found.size > 1) break;
    await walk(new URL(path, home).href, 0);
  }
  if (search && found.size === 1 && !capped) {
    const robots = await fetchText(new URL('/robots.txt', home).href).catch(() => null);
    for (const [, sitemap] of (typeof robots === 'string' ? robots : '').matchAll(/^sitemap:\s*(\S+)/gim)) if (sameOrigin(sitemap, home)) await walk(sitemap, 0);
  }
  if (search && found.size === 1 && !capped) { // one level only: a crawl of a whole site is another tool
    const html = await fetchText(home.href).catch(() => null);
    for (const [, href] of (typeof html === 'string' ? html : '').matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"'#]+)/gi)) {
      let page = null;
      try { page = sameOrigin(new URL(href.replace(/&amp;/g, '&'), home).href, home); } catch { /* not an address */ }
      if (!page || NOT_A_PAGE.test(page.pathname) || found.has(page.href)) continue;
      if (found.size >= Math.min(max, CRAWLED + 1)) { capped = true; break; }
      found.set(page.href, null);
    }
  }
  return { pages: [...found].map(([url, type]) => ({ url, type })), capped, sitemap };
}
