// WordPress import: which pages to capture — the site's sitemap, pages before posts, same origin only.
const CANDIDATES = ['/wp-sitemap.xml', '/sitemap_index.xml', '/sitemap.xml'];
const SKIP = /users|author|taxonom|category|post_tag|tag-sitemap|format/i;
const locs = xml => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));

function sameOrigin(href, home) {
  try { const url = new URL(href); return url.origin === home.origin ? url : null; } catch { return null; }
}

// The whole sitemap: a blog's posts come after its pages. The cap keeps a project under the importer's 2,000 files.
export async function discoverPages(siteUrl, fetchText, max = 500) {
  const home = new URL('/', siteUrl);
  const found = [home.href];
  const seen = new Set();
  async function walk(url, depth) {
    if (seen.has(url) || depth > 2 || found.length >= max) return;
    seen.add(url);
    const xml = await fetchText(url).catch(() => null);
    if (typeof xml !== 'string') return;
    if (/<sitemapindex/.test(xml)) {
      const children = locs(xml).filter(u => !SKIP.test(u)).sort((a, b) => /page/.test(b) - /page/.test(a));
      for (const child of children) if (sameOrigin(child, home)) await walk(child, depth + 1);
      return;
    }
    if (!/<urlset/.test(xml)) return;
    for (const loc of locs(xml)) {
      if (found.length >= max) return;
      const url = sameOrigin(loc, home);
      if (!url) continue;
      url.hash = '';
      if (!found.includes(url.href)) found.push(url.href);
    }
  }
  for (const path of CANDIDATES) {
    if (found.length > 1) break;
    await walk(new URL(path, home).href, 0);
  }
  return found;
}
