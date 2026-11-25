// WordPress import (experiment): a WordPress-like site served from this process → Import by URL → Astro files on disk.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { BOOT, preview, logs, launch, setupEnv } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')); });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const html = title => `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="${title} description">
<style>
  * { box-sizing: border-box; } body { margin: 0; font-family: Arial, sans-serif; color: rgb(34, 34, 34); }
  .hero { padding: 80px 40px; min-height: 1000px; background: rgb(240, 240, 240); } .hero h1 { font-size: 48px; margin: 0; }
  .hero h1 { animation: rise 30s linear both; } @keyframes rise { from { opacity: 0; } to { opacity: 1; } }
  .modal-open { overflow: hidden; max-height: 100vh; } .overlay { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); }
  .wrap { max-width: 1140px; margin: 0 auto; } .row { display: flex; }
  .col-a { width: 40%; } .col-b { width: 60%; position: relative; padding-left: 24px; }
  .badge { position: absolute; top: 8px; right: 8px; padding: 4px 8px; background: rgb(255, 0, 0); color: rgb(255, 255, 255); }
  @media (max-width: 767px) { .row { flex-direction: column; } .col-a, .col-b { width: 100%; } .hero h1 { font-size: 32px; } }
  .spin { display: inline-block; animation: spin 1s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }
</style></head><body>
<div class="elementor"><div class="e-con"><div class="e-con-inner"><section class="hero"><div class="wrap"><h1>${title}</h1></div></section></div></div></div>
<div class="wrap"><div class="row"><div class="col-a"><img src="/img/pic.png" alt="Pic" style="width:100%;height:auto"></div>
<div class="col-b"><p>Hello <strong>world</strong> and <a href="/about/">about us</a>.</p><span class="badge">New</span></div></div></div>
<div id="cmplz-cookiebanner-container"><div class="cmplz-cookiebanner" style="position: fixed; left: 0; right: 0; bottom: 0; padding: 16px; background: rgb(255, 255, 255);">
<p>We use cookies</p><button class="cmplz-accept">Accept</button>
<button class="cmplz-deny" onclick="document.cookie = 'cmplz_banner-status=dismissed'; document.getElementById('cmplz-cookiebanner-container').remove();">Deny</button></div></div>
<div class="pinned"><p>Pinned section</p></div>
<header><button class="menu-toggle" aria-expanded="false" aria-controls="menu">Menu</button>
<ul id="menu" hidden><li><a href="/about/">About us</a></li></ul><span class="spin">*</span></header>
<div class="slider"><div class="track"><div>Slide one</div><div>Slide two</div></div></div>
<button class="like">Like</button>
<div class="bar">Sticky bar</div><div class="reveal">Revealed once</div><div class="feed"><p>Feed start</p></div>
<form action="/" method="get" role="search"><input type="search" name="s"></form>
<script>// A pin the way GSAP ScrollTrigger makes one: the section fixed inside a spacer that adds scroll room.
const pinned = document.querySelector('.pinned'), spacer = document.createElement('div');
pinned.before(spacer); spacer.append(pinned); spacer.style.paddingBottom = '1500px'; pinned.style.position = 'fixed'; pinned.style.top = '0px';
let pins = [{ pin: pinned, kill(revert) { if (revert) { spacer.before(pinned); spacer.remove(); pinned.removeAttribute('style'); } pins = []; } }];
window.ScrollTrigger = { getAll: () => pins };
</script>
<script>// What a static copy can't do: a slider ticking, a menu toggle, a button that writes to the site.
setInterval(() => document.querySelector('.track').classList.toggle('moved'), 700);
document.querySelector('.menu-toggle').addEventListener('click', e => {
  const menu = document.getElementById('menu'); menu.hidden = !menu.hidden; e.currentTarget.setAttribute('aria-expanded', String(!menu.hidden)); });
document.querySelector('.like').addEventListener('click', () => fetch('/like', { method: 'POST' }).then(() => { document.querySelector('.like').textContent = 'Liked'; }));
addEventListener('scroll', () => document.querySelector('.bar').classList.toggle('scrolled', scrollY > 100)); // on, then off at the top
addEventListener('scroll', function more() { // the next page of the feed at the end, once: a screen and more
  if (scrollY + innerHeight < document.documentElement.scrollHeight - 50) return;
  removeEventListener('scroll', more);
  document.querySelector('.feed').insertAdjacentHTML('beforeend', '<div style="height:1200px">Older posts</div>'); });
new IntersectionObserver(([e], o) => { if (e.isIntersecting) { e.target.classList.add('shown'); o.disconnect(); } }).observe(document.querySelector('.reveal'));
</script>
<script>document.body.dataset.js = '1';
setTimeout(() => { document.body.classList.add('modal-open'); // a popup: transient, with a scroll lock
  document.body.insertAdjacentHTML('beforeend', '<div class="overlay"><div role="dialog" aria-modal="true"><p>Subscribe now</p></div></div>'); }, 200);
fetch('/late.json').then(r => r.json()).then(j => document.querySelector('.col-b').insertAdjacentHTML('beforeend', '<p>' + j.text + '</p>'));
</script></body></html>`;

const post = (title, body) => `<!doctype html><html lang="en"><head><title>${title} - Blog</title><meta name="description" content="${title} summary">
<meta property="article:published_time" content="2025-05-0${body.length}T21:45:00-07:00">
<style>body { margin: 0; font-family: Arial, sans-serif; } article { max-width: 640px; margin: 0 auto; } article p { margin: 12px 0; color: rgb(51, 51, 51); }</style>
</head><body><article><h1>${title}</h1><time>${body.length} May 2025</time><div class="body">${body.map(t => `<p>${t}</p>`).join('')}</div></article></body></html>`;

test('W1: a WordPress-like site imports by URL as an Astro project', async () => {
  test.setTimeout(600_000); // the import, then "Compare with live site" over three pages
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-wp-'));
  let origin = '';
  const site = {
    '/': ['text/html', () => html('Fixture hero')],
    '/about/': ['text/html', () => html('About hero')],
    '/posts/a/': ['text/html', () => post('Post A', ['One {x}', 'Two'])],
    '/posts/b/': ['text/html', () => post('Post B', ['Three'])],
    '/posts/c/': ['text/html', () => post('Post C', ['Four', 'Five', 'Six'])],
    '/wp-sitemap.xml': ['application/xml', () => `<sitemapindex><sitemap><loc>${origin}/wp-sitemap-posts-page-1.xml</loc></sitemap></sitemapindex>`],
    '/wp-sitemap-posts-page-1.xml': ['application/xml', () => `<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/about/</loc></url>`
      + ['a', 'b', 'c'].map(s => `<url><loc>${origin}/posts/${s}/</loc></url>`).join('') + '</urlset>'],
    '/img/pic.png': ['image/png', () => PNG],
    '/late.json': ['application/json', () => JSON.stringify({ text: 'Late related' }), 1500], // content that comes after load
  };
  let writes = 0; // requests that would change the site (the Like button's POST)
  const server = http.createServer((req, res) => {
    if (!['GET', 'HEAD'].includes(req.method)) writes++;
    const hit = site[new URL(req.url, 'http://x').pathname];
    if (!hit) { res.writeHead(404); res.end(); return; }
    setTimeout(() => { res.writeHead(200, { 'content-type': hit[0] }); res.end(hit[1]()); }, hit[2] ?? 0);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  let app;
  try {
    let page; ({ app, page } = await launch(setupEnv(temp)));
    await page.getByRole('button', { name: 'Import project', exact: true }).click();
    await page.getByLabel('Website URL', { exact: true }).fill(origin);
    await expect(page.getByLabel('Project name', { exact: true })).toHaveValue('127.0.0.1');
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page).toHaveURL(/\/editor\/browser_/, { timeout: 180_000 });
    const id = new URL(page.url()).pathname.split('/').pop();
    const h1 = preview(page).locator('h1');
    await expect(h1).toHaveText('Fixture hero', { timeout: BOOT });
    // Astro's own CSS (not the canvas's live Tailwind) carries the utilities, so a built site has them too.
    await expect.poll(() => preview(page).locator('style[data-vite-dev-id]').evaluateAll(els => els.map(e => e.textContent).join('\n')),
      { timeout: BOOT }).toContain('.pt-\\[80px\\]');

    const dir = path.join(temp, 'projects', id);
    // The home page's markup: the page and the components it places (a block it shares with /about/ is one).
    const homePage = await fs.readFile(path.join(dir, 'src/pages/index.astro'), 'utf8');
    const placed = [...homePage.matchAll(/^import \w+ from '\.\.\/components\/([\w/]+)\.astro';$/gm)].map((m) => m[1]);
    const home = [homePage, ...await Promise.all(placed.map((c) => fs.readFile(path.join(dir, `src/components/${c}.astro`), 'utf8')))].join('\n');
    expect(placed.length).toBeGreaterThan(0); // the hero and the row both pages have
    expect(home).toMatch(/<SiteLayout[^>]*>\s*<section/);           // the three Elementor wrappers collapsed
    expect(home).toContain('text-[32px]');                        // mobile-first heading size…
    expect(home).toContain('md:text-[48px]');                     // …overridden from tablet up
    expect(home).toMatch(/class="[^"]*\bflex-col\b[^"]*\bmd:flex-row\b/);
    expect(home).toContain('md:w-[40%]');
    expect(home).toContain('absolute');
    expect(home).toContain('href="/about/"');
    expect(home).toMatch(/src="\/wp-assets\/[0-9a-f]{8}\.png"/);
    expect(home).toContain('Late related');                        // waited for content that arrives after load
    expect(home).not.toContain('Subscribe now');                   // an open modal dialog is not content…
    expect(home).not.toContain('max-h-');                          // …nor the scroll lock it put on <body>
    expect(home).not.toMatch(/opacity-/);                          // an entrance animation is taken at its end
    expect(home).not.toContain('We use cookies');                  // a consent banner (Complianz) is answered: opt-out
    expect(home).not.toContain('pb-[1500px]');                     // a scroll pin is let go: no scroll room…
    expect(home).not.toMatch(/class="[^"]*\bfixed\b[^"]*">\s*<p[^>]*>Pinned section/); // …and the section sits in the flow
    await fs.access(path.join(dir, 'src/pages/about/index.astro'));
    expect(await fs.readFile(path.join(dir, 'tailwind.config.mjs'), 'utf8')).toContain('corePlugins: { preflight: false }');
    // Posts are a collection: entries + one route in the editor's shape.
    expect(await fs.readFile(path.join(dir, 'src/content.config.ts'), 'utf8')).toContain("base: './src/content/posts'");
    const entry = await fs.readFile(path.join(dir, 'src/content/posts/a.mdx'), 'utf8');
    expect(entry).toMatch(/^date: 2025-05-02T21:45:00Z$/m);              // the time its page says it was published (site clock)
    expect(entry).toContain('title: "Post A"');
    expect(entry).toContain('One \\{x}');
    expect(await fs.readFile(path.join(dir, 'src/pages/posts/[slug].astro'), 'utf8')).toContain('<Content />');
    await expect(fs.access(path.join(dir, 'src/pages/posts/a/index.astro'))).rejects.toThrow();
    // What the copy won't do is in the import report, observed on the live pages (docs/plans/…-needs-ai-ledger.md).
    const report = JSON.parse(await fs.readFile(path.join(dir, '.starquix/import-report.json'), 'utf8'));
    const item = (kind, what) => report.items.find(i => i.kind === kind && what.test(i.what));
    expect(item('motion', /Slide one/)?.detail).toEqual({ changes: ['class'] });          // ticks with no input
    expect(item('motion', /^span "\*"/)?.detail).toEqual({ loop: 'spin' });              // an endless CSS animation
    expect(item('scroll', /Pinned section/)?.detail).toEqual({ pin: true });
    expect(item('scroll', /Sticky bar/)?.detail).toEqual({ changes: ['class'] });         // changes at more than one scroll position…
    expect(report.items.some(i => /Revealed once/.test(i.what))).toBe(false);              // …once is an entrance: its end state is copied
    expect(item('scroll', /Feed start/)?.detail).toEqual({ changes: ['content'] });         // a screen of content at the end: loads more
    const menu = item('click', /^button "Menu"/);
    expect(menu?.pages).toEqual(['/', '/about/']);                                          // one item for every page with it
    expect(menu?.content).toBe('About us → /about/');                                       // what the click showed (its links)
    expect(item('popup', /Subscribe now/)?.detail).toEqual({ source: 'overlay' });
    expect(item('popup', /^Cookie banner$/)?.detail).toEqual({ source: 'consent' });     // found by heuristics: no name
    expect(item('form', /^form/)?.detail).toEqual({ form: { method: 'GET', action: '/', fields: ['search'] } });
    expect(report.items.some(i => /Fixture hero|About hero/.test(i.what))).toBe(false);    // a finite entrance animation is just its end
    expect(item('click', /Like/)).toBeUndefined();                                          // its POST was cancelled: no effect…
    expect(writes).toBe(0);                                                                 // …and the live site was never written to

    // The editor's Import tab: a group per kind, each part by name; a click shows one on the canvas; Copy prompt at the
    // top hands everything left to an agent.
    await page.getByRole('tab', { name: 'Import', exact: true }).click();
    const panel = page.getByTestId('import-report-panel');
    await expect(panel.getByText('Reacts to clicks', { exact: true })).toBeVisible();
    await panel.screenshot({ path: test.info().outputPath('import-panel.png') });
    // Copy prompt: one prompt for everything — context, how parts like these are rebuilt, every task — and no sending.
    await panel.getByRole('button', { name: 'Copy prompt for everything left' }).click();
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toMatch(/^# Rebuild \d+ parts[\s\S]*## Context[\s\S]*## How parts like these are usually rebuilt[\s\S]*### 1\. /);
    await expect(panel.getByRole('button', { name: /send/i })).toHaveCount(0);
    // A checklist: a click on a part opens its page with it selected (the way a Layers click selects it) and spotlit;
    // Resolve (on hover) files it under Resolved — saved in the report, and out of the prompt.
    await panel.getByText('Menu', { exact: true }).click();
    await expect(page.getByTestId('reveal-spotlight')).toHaveCount(1, { timeout: 20_000 });
    await page.screenshot({ path: test.info().outputPath('import-row-selected.png') });
    await expect(page.getByTestId('design-bar-heading')).toHaveText(/button/i, { timeout: 20_000 });
    await panel.getByText('Menu', { exact: true }).hover(); // (an element screenshot would drop the hover)
    await page.screenshot({ path: test.info().outputPath('import-panel-hover.png') });
    await panel.getByRole('button', { name: 'Resolve: Menu' }).click();
    await expect.poll(async () => JSON.parse(await fs.readFile(path.join(dir, '.starquix/import-report.json'), 'utf8'))
      .items.find(i => i.what === 'button "Menu"')?.done, { timeout: 20_000 }).toBe(true);
    await expect(panel.getByText('Resolved', { exact: true })).toBeVisible();
    // "Compare with live site": the live pages and the running copy, shot alike; the result goes in the report.
    await panel.getByRole('button', { name: 'Compare with live site' }).first().click();
    await expect(panel.getByText('Comparing with the live site…', { exact: true })).toBeVisible();
    await panel.screenshot({ path: test.info().outputPath('import-panel-comparing.png') });
    await expect(panel.getByText('Compared with the live site', { exact: true })).toBeVisible({ timeout: 300_000 });
    await expect(panel.getByText(/^\d+\.\d %$/).first()).toBeVisible();
    await panel.screenshot({ path: test.info().outputPath('import-panel-compared.png') });
    await expect.poll(async () => JSON.parse(await fs.readFile(path.join(dir, '.starquix/import-report.json'), 'utf8')).compare?.pages.map(p => p.route),
      { timeout: 30_000 }).toEqual(['/', '/about/', '/posts/a/']);
  } finally {
    await app?.close();
    server.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
});
