// WordPress import, content from the site's own data (growth ledger, S): a blog that answers /wp-json/ → Import by URL
// → every post is an entry (twelve captured for their look, the others written from the data), comments are data.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { BOOT, preview, logs, launch, setupEnv } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')); });

const MONTHS = ['January', 'February', 'March'];
const says = (who, n) => `${who} wrote paragraph ${n} here, with enough words in it that the import can find it again in the page that shows it to a visitor.`;
/** Sixteen posts, the newest first; the older four are never captured. Comments on two captured posts and on an old one. */
const POSTS = Array.from({ length: 16 }, (_, i) => { const n = 16 - i; return { id: n, slug: `p${n}`, title: `Post ${n}`, date: `2026-0${Math.ceil(n / 6)}-${String(n).padStart(2, '0')}T10:00:00` }; }); // the later the number, the later the day
const COMMENTS = [
  { id: 101, post: 16, parent: 0, author: 'Ann', date: '2026-03-17T09:05:00' }, { id: 102, post: 16, parent: 101, author: 'Bo & Co', date: '2026-03-18T14:30:00' },
  { id: 103, post: 16, parent: 0, author: 'Cy', date: '2026-03-19T08:00:00' }, { id: 104, post: 15, parent: 0, author: 'Di', date: '2026-03-16T11:11:00' },
  { id: 105, post: 15, parent: 0, author: 'Ed', date: '2026-03-17T23:59:00' },
  { id: 201, post: 2, parent: 0, author: 'Flo', date: '2026-01-03T07:07:00' }, { id: 202, post: 2, parent: 201, author: 'Gus', date: '2026-01-04T19:45:00' },
];
const day = date => `${MONTHS[+date.slice(5, 7) - 1]} ${+date.slice(8, 10)}, 2026`;
const when = date => { const h = +date.slice(11, 13); return `${day(date)} at ${h % 12 || 12}:${date.slice(14, 16)} ${h < 12 ? 'am' : 'pm'}`; };
const item = (c, all) => `<li id="comment-${c.id}"><div class="comment-body"><b>${c.author.replace('&', '&amp;')}</b> <time>${when(c.date)}</time><div class="comment-content"><p>${says(c.author.replace('&', '&amp;'), c.id)}</p></div></div>`
  + `${all.some(x => x.parent === c.id) ? `<ol class="children">${all.filter(x => x.parent === c.id).map(x => item(x, all)).join('')}</ol>` : ''}</li>`;
const post = p => {
  const comments = COMMENTS.filter(c => c.post === p.id);
  return `<!doctype html><html lang="en"><head><title>${p.title} - Blog</title><meta name="description" content="${p.title} summary">
<style>body { margin: 0; font-family: Arial, sans-serif; } article { max-width: 640px; margin: 0 auto; } .entry p { margin: 12px 0; color: rgb(51, 51, 51); }
.comment-list, .children { list-style: none; margin: 0; padding: 0; } .children { padding-left: 40px; } .comment-body { border-top: 1px solid rgb(200, 200, 200); padding: 8px 0; } .comment-content p { margin: 6px 0; color: rgb(80, 80, 80); }</style>
</head><body><article><h1>${p.title}</h1><time>${day(p.date)}</time><div class="entry"><p>${says(p.title, 1)}</p><p>${says(p.title, 2)}</p></div>
${comments.length ? `<div id="comments"><h2>Comments (${comments.length})</h2><ol class="comment-list">${comments.filter(c => !c.parent).map(c => item(c, comments)).join('')}</ol></div>` : ''}</article></body></html>`;
};
const home = origin => `<!doctype html><html lang="en"><head><title>Blog</title><meta name="description" content="A blog">
<style>body { margin: 0; font-family: Arial, sans-serif; } .latest { display: grid; gap: 12px; max-width: 640px; margin: 0 auto; } .card { color: rgb(0, 0, 200); }</style>
</head><body><h1>Blog</h1><div class="latest">${POSTS.slice(0, 3).map(p => `<a class="card" href="${origin}/2026/${p.slug}/">${p.title}</a>`).join('')}</div></body></html>`;

test('W2: a blog that says what it holds: every post comes in, comments are data', async () => {
  test.setTimeout(600_000);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-wp-data-'));
  let origin = '';
  const asked = [];
  const paged = (all, q) => { const page = +(q.get('page') ?? 1), per = +(q.get('per_page') ?? 10); return [all.slice((page - 1) * per, page * per), all.length, Math.ceil(all.length / per)]; };
  const api = {
    '/wp-json/': () => [{ namespaces: ['wp/v2'] }],
    '/wp-json/wp/v2/types': () => [{ post: { rest_base: 'posts', taxonomies: [] }, page: { rest_base: 'pages', taxonomies: [] }, attachment: { rest_base: 'media', taxonomies: [] } }],
    '/wp-json/wp/v2/taxonomies': () => [{}],
    '/wp-json/wp/v2/posts': q => paged(POSTS.map(p => ({ id: p.id, link: `${origin}/2026/${p.slug}/`, slug: p.slug, date: p.date, modified: p.date, title: { rendered: p.title },
      content: { rendered: `<p>${says(p.title, 1)}</p>\n<p>${says(p.title, 2)}</p>\n`, protected: false }, excerpt: { rendered: `<p>${p.title} summary</p>` }, format: 'standard', author: 1, featured_media: 0 })), q),
    '/wp-json/wp/v2/pages': q => paged([], q),
    '/wp-json/wp/v2/media': q => paged([{ id: 1, link: `${origin}/a/` }], q),
    '/wp-json/wp/v2/comments': q => paged([...COMMENTS].reverse().map(c => ({ id: c.id, post: c.post, parent: c.parent, author_name: c.author.replace('&', '&amp;'), author_url: '', date: c.date,
      content: { rendered: `<p>${says(c.author.replace('&', '&amp;'), c.id)}</p>\n` }, author_avatar_urls: {} })), q),
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    asked.push(url.pathname);
    const answer = api[url.pathname]?.(url.searchParams);
    if (answer) { res.writeHead(200, { 'content-type': 'application/json', ...(answer[1] !== undefined ? { 'x-wp-total': String(answer[1]), 'x-wp-totalpages': String(answer[2]) } : {}) }); res.end(JSON.stringify(answer[0])); return; }
    const p = POSTS.find(x => url.pathname === `/2026/${x.slug}/`);
    const body = url.pathname === '/' ? home(origin) : p ? post(p) : null;
    if (body === null) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  let app;
  try {
    let page; ({ app, page } = await launch(setupEnv(temp)));
    await page.getByRole('button', { name: 'Import project', exact: true }).click();
    await page.getByRole('tab', { name: 'Website address', exact: true }).click();
    await page.getByLabel('Website URL', { exact: true }).fill(origin);
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page).toHaveURL(/\/editor\/browser_/, { timeout: 240_000 });
    const dir = path.join(temp, 'projects', new URL(page.url()).pathname.split('/').pop());
    await expect(preview(page).locator('h1')).toHaveText('Blog', { timeout: BOOT });

    // Twelve posts were captured for their look — the newest — and the four oldest never asked for as pages.
    const captured = new Set(asked.filter(p => /^\/2026\/p\d+\/$/.test(p)));
    expect(captured.size).toBe(12);
    expect(captured.has('/2026/p16/') && !captured.has('/2026/p1/')).toBe(true);
    // Every post is an entry, captured or not; a post that was never captured says what its record says.
    await expect.poll(async () => (await fs.readdir(path.join(dir, 'src/content/posts/2026')).catch(() => [])).length, { timeout: 60_000 }).toBe(16);
    const old = await fs.readFile(path.join(dir, 'src/content/posts/2026/p2.mdx'), 'utf8');
    expect(old).toContain('title: "Post 2"');
    expect(old).toContain('date: 2026-01-02T10:00:00Z');
    expect(old).toContain(`${says('Post 2', 1)}\n\n${says('Post 2', 2)}`);
    // Comments are data, under every post; one component shows them, with the date as the site writes it.
    const data = JSON.parse(await fs.readFile(path.join(dir, 'src/data/posts-comments.json'), 'utf8'));
    expect(Object.keys(data).sort()).toEqual(['2026/p15', '2026/p16', '2026/p2']);
    expect(data['2026/p2']).toMatchObject([{ id: 201, parent: 0, author: 'Flo', when: 'January 3, 2026 at 7:07 am' }, { id: 202, parent: 201, author: 'Gus', when: 'January 4, 2026 at 7:45 pm' }]);
    const route = await fs.readFile(path.join(dir, 'src/pages/[...slug].astro'), 'utf8');
    expect(route).toContain('<Comments of={post.id} />');
    expect(route).not.toContain('comment-101');
    // …and the copy renders it: a post that was never captured, with its body, its heading and its comments — a reply inside its parent.
    const frame = await (await page.locator('iframe[title$=" preview"]:visible').first().elementHandle()).contentFrame();
    const copy = await (await fetch(new URL('/2026/p2/', frame.url()))).text();
    expect(copy).toContain(says('Post 2', 2));
    expect(copy).toContain('Comments (2)');
    expect(copy.replace(/\s+/g, ' ')).toMatch(/id="comment-201"[^]*Flo[^]*January 3, 2026 at 7:07 am[^]*<ol[^>]*>[^]*id="comment-202"[^]*Gus/);
    expect(await (await fetch(new URL('/2026/p16/', frame.url()))).text()).toContain('Bo &amp; Co');
    expect(await (await fetch(new URL('/2026/p14/', frame.url()))).text()).not.toContain('Comments (');
    // The home page's list of the newest posts is the collection's Blog list.
    expect(await fs.readFile(path.join(dir, 'src/pages/index.astro'), 'utf8')).toContain('BlogSlot');
    // Pages (growth ledger, T): the posts' route keeps its row — no page rows for the few posts the home page links to —
    // and every post unfolds under it, by year and month; a click shows that post, one that was never captured too.
    const pagesList = page.getByTestId('pages-list');
    const routeRow = pagesList.locator('[data-testid="page-item"][title="/[...slug]"]');
    await expect(routeRow).toBeVisible({ timeout: 30_000 });
    await expect(pagesList.locator('[data-testid="page-item"][title^="/2026/"]')).toHaveCount(0);
    await routeRow.getByRole('button', { name: 'Expand' }).click();
    const groups = pagesList.getByTestId('route-group');
    await expect(groups).toHaveText(['202616'], { timeout: 30_000 });
    await groups.getByText('2026').click();
    await expect(groups).toHaveText(['202616', 'March4', 'February6', 'January6']);
    await routeRow.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath('pages-groups.png') });
    await groups.getByText('January').click();
    await expect(pagesList.getByTestId('route-post')).toHaveText(['Post 6', 'Post 5', 'Post 4', 'Post 3', 'Post 2', 'Post 1']);
    await pagesList.getByTestId('route-post').getByText('Post 2').click();
    await expect(preview(page).locator('h1')).toHaveText('Post 2', { timeout: BOOT });
    await expect(preview(page).getByText('Comments (2)')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('pages-grouped.png') });
    // The editor knows the posts as a collection: they are listed under Content.
    await page.getByText('Content', { exact: true }).first().click();
    await expect(page.getByText('posts', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: test.info().outputPath('content-tab.png') });
    // The Import tab says how the posts came in.
    const report = JSON.parse(await fs.readFile(path.join(dir, '.starquix/import-report.json'), 'utf8'));
    expect(report.items.find(i => i.what === 'poured')?.detail.why).toBe('posts 16 12 7');
  } finally {
    await app?.close();
    server.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
});
