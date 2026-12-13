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
<link rel="icon" href="/img/pic.png"><link rel="alternate" hreflang="fr" href="/fr/"><meta property="og:title" content="${title} share"><meta property="og:image" content="/img/poster.png">
<meta property="og:site_name" content="Fixture"><meta property="og:url" content="https://old.example/x/"><meta property="og:type" content="website">
${title === 'About hero' ? '<meta name="robots" content="noindex, follow"><link rel="canonical" href="/">' : '<link rel="canonical" href="">'}
<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"${title}"}</script>
<style>
  * { box-sizing: border-box; } body { margin: 0; font-family: Arial, sans-serif; color: rgb(34, 34, 34); }
  html { scroll-behavior: smooth; } /* a theme's smooth scroll: the capture's own scrolling must still arrive at once */
  .hero { padding: 80px 40px; min-height: 1000px; background: rgb(240, 240, 240); } .hero h1 { font-size: 48px; margin: 0; }
  .hero h1 { animation: rise 30s linear both; } @keyframes rise { from { opacity: 0; } to { opacity: 1; } }
  .modal-open { overflow: hidden; max-height: 100vh; } .overlay { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); }
  .wrap { max-width: 1140px; margin: 0 auto; } .row { display: flex; }
  .col-a { width: 40%; } .col-b { width: 60%; position: relative; padding-left: 24px; }
  .badge { position: absolute; top: 8px; right: 8px; padding: 4px 8px; background: rgb(255, 0, 0); color: rgb(255, 255, 255); }
  @media (max-width: 767px) { .row { flex-direction: column; } .col-a, .col-b { width: 100%; } .hero h1 { font-size: 32px; } }
  .spin { display: inline-block; animation: spin 1s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }
  .icon { fill: rgb(255, 0, 0); width: 24px; height: 24px; margin-left: 12px; }
  .cell { float: left; width: 50%; } .cf:after { content: " "; display: table; clear: both; }
  .through { background: rgb(200, 220, 240); } .lead { margin: 40px 0 0; }
  .fluid { font-size: 5vw; min-height: 50vh; margin-left: calc(10px + 2vw); padding-left: calc(50vw - 650.5px); }
  .bleed { margin-left: calc(50% - 50vw); width: 100vw; } .clamp { padding-top: clamp(10px, 5vw, 40px); }
  .late { color: rgb(0, 0, 0); } .wide .late { color: rgb(255, 0, 0); }
  .lines { font-size: 17px; line-height: 1.65; } .thirds { font-size: 15px; line-height: 1.3333333; } .calced { --lh: calc(2 / 1.5); font-size: 24px; line-height: var(--lh); }
  .back { position: relative; } .back::after { content: ""; position: absolute; top: 0; left: 0; width: 100%; height: 50%; background: rgb(0, 0, 255); }
  .stripe { position: relative; --half: 50%; } .stripe::before { content: ""; position: absolute; top: 0; left: 0; width: var(--half); height: calc(100% - 1rem); margin-left: 2vw; background: rgb(0, 128, 0); }
  .card { position: relative; } .mark { position: relative; } .tick::before { content: url("/img/pic.png"); }
  @media (max-width: 767px) { .card::before { content: ""; position: absolute; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.3); } }
  @media (min-width: 768px) { .mark::after { content: "*"; color: rgb(0, 128, 0); } }
  .veil { position: relative; } .veil::before { content: ""; position: absolute; top: 0; right: 0; bottom: 0; left: 0; background: rgba(0, 0, 0, 0.5); animation: rise 30s linear both; }
  @media (max-width: 1300px) { .wide-only { display: none; } }
  .hov { color: rgb(0, 0, 0); transition: color 0.2s ease; } .hov:hover { color: rgb(0, 0, 255); }
  .dd .sub { display: none; } @media (min-width: 768px) { .dd:hover > .sub { display: block; } }
  .phone-nav { display: none; } .nav-open .phone-nav { display: block; }
  .side { height: 0; overflow: hidden; transition: height 0.3s; } .side-open .side { height: 40px; }
  .offc { visibility: hidden; } .offc.active { visibility: visible; } .offc-content { display: none; }
  .gal { margin: 0 20px; } .gal-win { overflow: hidden; } .gal-row { display: flex; } .gal-row > div { flex: none; height: 40px; background: rgb(200, 200, 255); }
  .tick-win, .step-win { overflow: hidden; width: 200px; } .tick-row, .step-row { display: flex; } .tick-row > div, .step-row > div { flex: none; width: 200px; }
  .gal-dots span { display: inline-block; width: 10px; height: 10px; margin: 4px; border-radius: 50%; background: rgb(200, 200, 200); cursor: pointer; } .gal-dots .on { background: rgb(0, 0, 0); }
</style></head><body>
<div class="elementor"><div class="e-con"><div class="e-con-inner"><section class="hero"><div class="wrap"><h1>${title}</h1></div></section></div></div></div>
<div class="wrap"><div class="row"><div class="col-a"><img src="/img/pic.png" alt="Pic" style="width:100%;height:auto"></div>
<div class="col-b"><p>Hello <strong>world</strong> and <a href="/about/">about us</a>.</p><span class="badge">New</span></div></div></div>
<div class="media"><img src="/img/pic.png" srcset="/cdn/f=auto,w=400/pic.png 400w, /img/pic.png 1200w" sizes="(max-width: 767px) 100vw, 40vw" alt="Sized" style="width:40px;height:40px">
<img class="fit" src="/img/fit-200.svg" alt="Fit" style="width:40px;height:40px">
<img src="/img/fit-200.svg" data-opt-src="/img/fit-900.svg" data-note="/about/" alt="Named" style="width:40px;height:40px">
<picture><source srcset="/img/pic-m.png" media="(max-width: 600px)" type="image/png"><img src="/img/pic.png" alt="Art" style="width:40px;height:40px"></picture>
<video autoplay muted loop playsinline poster="/img/poster.png" style="width:320px;height:180px"><source src="/media/v.mp4" type="video/mp4"></video>
<svg class="icon" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>
<svg style="display:none"><symbol id="star" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5"/></symbol></svg>
<svg class="use-icon" width="20" height="20"><use href="#star"/></svg>
<select name="t"><option>One</option><option selected>Two</option></select><input type="checkbox" name="c" checked required>
<p><a href="/category/news/">News archive</a></p><canvas width="10" height="10"></canvas></div>
<div class="floats"><div class="cell" style="height:60px">Cell A</div><div class="cell" style="height:30px">Cell B</div><div class="cf"></div><div class="cell">Cell C</div><div class="cf"></div></div>
<div class="through"><p class="lead">Margin through</p></div>
<div class="fluid">Fluid text</div><div class="bleed">Bleed</div><div class="clamp">Clamp</div><div class="late">Late</div><div class="veil">Veiled</div><div class="back">Backed</div><div class="card">Carded</div><div class="tick">Ticked</div><div class="mark">Marked</div><div class="stripe">Striped</div><p class="lines">Lines of text</p><p class="thirds">Thirds</p><p class="calced">Calced</p><div class="wide-only">Wide menu</div>
<div class="hovers"><a class="hov" href="/category/news/">Hover link</a><div class="dd">Products<div class="sub">Submenu item</div></div></div>
<div class="gal"><div class="gal-win"><div class="gal-row"><div>Shot one</div><div>Shot two</div><div>Shot three</div><div>Shot four</div></div></div>
<div class="tick-win"><div class="tick-row"><div>News one</div><div>News two</div><div>News three</div></div></div>
<div class="steps"><div class="step-win"><div class="step-row"><div>Step one</div><div>Step two</div><div>Step three</div></div></div><button class="step-back">Back</button><button class="step-on">On</button></div>
<button class="gal-prev">Earlier</button><button class="gal-next">Later</button><div class="gal-dots"><span class="on"></span><span></span><span></span><span></span></div></div>
<div id="cmplz-cookiebanner-container"><div class="cmplz-cookiebanner" style="position: fixed; left: 0; right: 0; bottom: 0; padding: 16px; background: rgb(255, 255, 255);">
<p>We use cookies</p><button class="cmplz-accept">Accept</button>
<button class="cmplz-deny" onclick="document.cookie = 'cmplz_banner-status=dismissed'; document.getElementById('cmplz-cookiebanner-container').remove();">Deny</button></div></div>
<div class="pinned"><p>Pinned section</p></div>
<header><button class="menu-toggle" aria-expanded="false" aria-controls="menu">Menu</button>
<ul id="menu" hidden><li><a href="/about/">About us</a></li><li><button class="close">Close</button></li>
<li><button class="more" aria-expanded="false">More</button><ul class="deep" hidden><li><a href="/about/">Deep link</a></li></ul></li></ul><span class="spin">*</span>
<div class="burger" style="cursor: pointer">Burger</div><nav class="drawer" style="display: none"><a href="/about/">Drawer link</a></nav>
<button class="phone-toggle" aria-expanded="false">Phone nav</button><nav class="phone-nav"><a href="/about/">Phone link</a></nav></header>
<div class="sider"><button class="side-toggle">Side nav</button><div class="side"><a href="/about/">Side link</a></div></div>
<button class="offc-toggle">Canvas nav</button><div class="offc"><div class="offc-content"><a href="/about/">Canvas link</a></div><button class="offc-shut">Shut canvas</button></div>
<div class="slider"><div class="track"><div>Slide one</div><div>Slide two</div></div></div>
<button class="like">Like</button><div><button class="details">Details</button><div class="slot"></div></div>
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
// A layout a script switches, half a second after the window stops changing size (a theme's header does this) — and a
// pixel past where the stylesheet switches (768: Astra's script reads its breakpoint as 'more than' where its CSS says 'from').
const widen = () => document.body.classList.toggle('wide', innerWidth > 768); widen();
let resized; addEventListener('resize', () => { clearTimeout(resized); resized = setTimeout(widen, 500); });
// An image whose file a script picks by the window (an image CDN does this): the phone gets the widest.
const fit = () => { const img = document.querySelector('.fit'), src = innerWidth < 500 ? '/img/fit-600.svg' : '/img/fit-200.svg'; if (!img.src.endsWith(src)) img.src = src; };
fit(); addEventListener('resize', fit);
// Inside the open menu: its own close button, and a submenu.
document.querySelector('.close').addEventListener('click', () => { document.getElementById('menu').hidden = true; document.querySelector('.menu-toggle').setAttribute('aria-expanded', 'false'); });
document.querySelector('.more').addEventListener('click', e => { const deep = document.querySelector('.deep'); deep.hidden = !deep.hidden; e.currentTarget.setAttribute('aria-expanded', String(!deep.hidden)); });
document.querySelector('.burger').addEventListener('click', () => { // a menu button that is a plain <div>, its state a class on <body>
  document.body.classList.toggle('drawer-open'); document.querySelector('.drawer').style.display = document.body.classList.contains('drawer-open') ? 'block' : 'none'; });
// A panel that slides open: its state a class on <body>, its look a transition.
document.querySelector('.side-toggle').addEventListener('click', () => document.body.classList.toggle('side-open'));
// A phone menu the way Astra's theme does it: the state is a class on <body>, which shows the menu by itself — and the
// script writes the same thing inline as well. Either one alone changes nothing the other doesn't already do.
// (And it leaves a variable of its own on the bar around the button for good, as GeneratePress's does: written, but showing nothing.)
document.querySelector('.phone-toggle').addEventListener('click', e => { const on = document.body.classList.toggle('nav-open');
  document.querySelector('.phone-nav').style.display = on ? 'block' : ''; e.currentTarget.parentElement.style.setProperty('--nav-offset', '12px'); e.currentTarget.setAttribute('aria-expanded', String(on)); });
// An off-canvas menu the way Astra's does it: the drawer is hidden (visibility), its button only opens it, its own
// button shuts it — and on the first opening the script also picks which content the drawer shows, inline, for good.
document.querySelector('.offc-toggle').addEventListener('click', () => { document.querySelector('.offc').classList.add('active'); document.querySelector('.offc-content').style.display = 'block'; });
document.querySelector('.offc-shut').addEventListener('click', () => document.querySelector('.offc').classList.remove('active'));
document.querySelector('.details').addEventListener('click', e => { // builds what it shows: a copy can't replay that
  const slot = document.querySelector('.slot'); slot.innerHTML = slot.firstChild ? '' : '<p>Built on click</p>'; });
document.querySelector('.like').addEventListener('click', () => fetch('/like', { method: 'POST' }).then(() => { document.querySelector('.like').textContent = 'Liked'; }));
addEventListener('scroll', () => document.querySelector('.bar').classList.toggle('scrolled', scrollY > 100)); // on, then off at the top
addEventListener('scroll', function more() { // the next page of the feed at the end, once: a screen and more
  if (scrollY + innerHeight < document.documentElement.scrollHeight - 50) return;
  removeEventListener('scroll', more);
  document.querySelector('.feed').insertAdjacentHTML('beforeend', '<div style="height:1200px">Older posts</div>'); });
new IntersectionObserver(([e], o) => { if (e.isIntersecting) { e.target.classList.add('shown'); o.disconnect(); } }).observe(document.querySelector('.reveal'));
// An endless slider the way slider scripts build one: copies of the slides before and after them, every width and the
// row's offset in px — laid out again on a resize. How many slides show is the script's own: two from 500 px, three
// from 1100 (no stylesheet of the page starts anything there).
const gal = document.querySelector('.gal-row'), shots = [...gal.children], GAP = 10, COPIES = 3; let at = 0;
const copy = s => { const c = s.cloneNode(true); c.classList.add('copy'); c.setAttribute('inert', ''); return c; }; // (Swiper marks its copies so)
gal.prepend(...shots.slice(-COPIES).map(copy)); gal.append(...shots.slice(0, COPIES).map(copy));
const lay = resized => {
  const n = innerWidth >= 1100 ? 3 : innerWidth >= 500 ? 2 : 1, w = (gal.parentElement.clientWidth - GAP * (n - 1)) / n;
  for (const s of gal.children) { s.style.width = w + 'px'; s.style.marginRight = GAP + 'px'; }
  gal.style.transform = 'translate3d(' + -(COPIES + at) * (w + GAP) + 'px, 0px, 0px)';
  // …and its dots made anew at every resize (Swiper renders its pagination again whenever the window changes).
  const dots = document.querySelector('.gal-dots');
  if (resized) dots.innerHTML = shots.map(() => '<span></span>').join('');
  [...dots.children].forEach((d, k) => d.classList.toggle('on', k === at));
};
lay(true); addEventListener('resize', () => lay(true));
const turn = to => { at = (to + shots.length) % shots.length; lay(false); };
document.querySelector('.gal-next').addEventListener('click', () => turn(at + 1));
document.querySelector('.gal-prev').addEventListener('click', () => turn(at - 1));
document.querySelector('.gal-dots').addEventListener('click', e => { const k = [...e.currentTarget.children].indexOf(e.target); if (k >= 0) turn(k); });
// A row that ends, with arrows: at its start the one back does nothing.
const steps = document.querySelector('.step-row'); let stepAt = 0; steps.style.transform = 'translateX(0px)';
const stepTo = to => { stepAt = Math.max(0, Math.min(2, to)); steps.style.transform = 'translateX(' + -200 * stepAt + 'px)'; };
document.querySelector('.step-on').addEventListener('click', () => stepTo(stepAt + 1));
document.querySelector('.step-back').addEventListener('click', () => stepTo(stepAt - 1));
// A row that ends and turns by itself, back to its start after the last slide.
const news = document.querySelector('.tick-row'); let item = 0; news.style.transform = 'translateX(0px)';
setInterval(() => { item = (item + 1) % 3; news.style.transform = 'translateX(' + -200 * item + 'px)'; }, 1200);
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

// A custom post type at flat URLs (/hello-one/), in German: its sitemap names the type; the date is in the page's language.
const news = (title, day, date) => `<!doctype html><html lang="de"><head><title>${title} - Neues</title><meta name="description" content="${title} kurz">
<meta property="og:title" content="${title} teilen"><meta property="article:published_time" content="2026-${day}T08:00:00+02:00">
<style>body { margin: 0; font-family: Arial, sans-serif; } article { max-width: 640px; margin: 0 auto; }</style>
</head><body><article><h1>${title}</h1><time>${date}</time><div class="body"><p>${title} eins.</p><p>${title} zwei.</p></div></article></body></html>`;

test('W1: a WordPress-like site imports by URL as an Astro project', async () => {
  test.setTimeout(900_000); // the import, then "Compare with live site" over five pages
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-wp-'));
  let origin = '';
  const site = {
    '/': ['text/html', () => html('Fixture hero')],
    '/about/': ['text/html', () => html('About hero')],
    '/posts/a/': ['text/html', () => post('Post A', ['One {x}', 'Two'])],
    '/posts/b/': ['text/html', () => post('Post B', ['Three'])],
    '/posts/c/': ['text/html', () => post('Post C', ['Four', 'Five', 'Six'])],
    '/hello-one/': ['text/html', () => news('Eins', '10-03', '3. Oktober 2026')],
    '/hello-two/': ['text/html', () => news('Zwei', '05-15', '15. Mai 2026')],
    '/hello-three/': ['text/html', () => news('Drei', '12-24', '24. Dezember 2026')],
    '/%C3%BCber-uns/': ['text/html', () => html('Über hero')],
    '/wp-sitemap.xml': ['application/xml', () => `<sitemapindex><sitemap><loc>${origin}/wp-sitemap-posts-page-1.xml</loc></sitemap>`
      + `<sitemap><loc>${origin}/wp-sitemap-posts-news-1.xml</loc></sitemap></sitemapindex>`],
    '/wp-sitemap-posts-news-1.xml': ['application/xml', () => `<urlset>${['one', 'two', 'three'].map(s => `<url><loc>${origin}/hello-${s}/</loc></url>`).join('')}</urlset>`],
    '/wp-sitemap-posts-page-1.xml': ['application/xml', () => `<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/about/</loc></url><url><loc>${origin}/%C3%BCber-uns/</loc></url><url><loc>${origin}/gone/</loc></url>`
      + ['a', 'b', 'c'].map(s => `<url><loc>${origin}/posts/${s}/</loc></url>`).join('') + '</urlset>'],
    '/img/pic.png': ['image/png', () => PNG],
    '/img/pic-m.png': ['image/png', () => PNG],
    '/img/fit-200.svg': ['image/svg+xml', () => '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200"/></svg>'],
    '/img/fit-600.svg': ['image/svg+xml', () => '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600"/></svg>'],
    '/img/fit-900.svg': ['image/svg+xml', () => '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><rect width="900" height="900"/></svg>'],
    '/img/poster.png': ['image/png', () => PNG],
    '/cdn/f=auto,w=400/pic.png': ['image/png', () => PNG],
    '/media/v.mp4': ['video/mp4', () => Buffer.from('not a real video')],
    '/late.json': ['application/json', () => JSON.stringify({ text: 'Late related' }), 1500], // content that comes after load
  };
  let writes = 0; // requests that would change the site (the Like button's POST)
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits++;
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
    const start = async () => {
      await page.getByRole('button', { name: 'Import project', exact: true }).click();
      await page.getByRole('tab', { name: 'Website address', exact: true }).click();
      await page.getByLabel('Website URL', { exact: true }).fill(origin);
      await expect(page.getByLabel('Project name', { exact: true })).toHaveValue('127.0.0.1');
      await page.getByRole('button', { name: 'Import', exact: true }).click();
    };
    // Cancel while it captures (growth ledger, H3): the window closes, the site is left alone, nothing is opened.
    await start();
    await expect(page.getByRole('button', { name: /Capturing \d+ of \d+…/ })).toBeVisible({ timeout: 60_000 }); // it says what it is doing
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByLabel('Website URL', { exact: true })).toHaveCount(0);
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), { timeout: 3000 }).toBe(1); // its capture windows are closed
    const asked = hits;
    await page.waitForTimeout(1500);
    expect(hits).toBe(asked);
    expect(page.url()).not.toMatch(/\/editor\//);
    await start();
    await expect(page).toHaveURL(/\/editor\/browser_/, { timeout: 180_000 });
    const id = new URL(page.url()).pathname.split('/').pop();
    const h1 = preview(page).locator('h1');
    await expect(h1).toHaveText('Fixture hero', { timeout: BOOT });
    // Astro's own CSS (not the canvas's live Tailwind) carries the utilities, so a built site has them too.
    await expect.poll(() => preview(page).locator('style[data-vite-dev-id]').evaluateAll(els => els.map(e => e.textContent).join('\n')),
      { timeout: BOOT }).toContain('.pt-\\[80px\\]');

    // Laid out as on the live site, in the editor's own preview (growth ledger, G): a clearfix clears its floats, and a
    // child's margin collapses through its wrapper — the editor's flow-root rule would undo both.
    const box = text => preview(page).getByText(text, { exact: true }).boundingBox();
    await expect.poll(async () => Math.round((await box('Cell C')).x - (await box('Cell A')).x), { timeout: BOOT }).toBe(0);
    const lead = preview(page).getByText('Margin through', { exact: true });
    expect(Math.round((await lead.boundingBox()).y - (await lead.locator('xpath=..').boundingBox()).y)).toBe(0);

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
    // Media, icons and controls are copied whole (docs/plans/2026-11-26-wordpress-import-growth-ledger.md, A).
    const file = ext => `/wp-assets/[0-9a-f]{8}\\.${ext}`;
    const tag = pattern => home.match(pattern)?.[0] ?? '';
    const sized = tag(/<img [^>]*alt="Sized"[^>]*>/);
    expect(sized).toMatch(new RegExp(`srcset="${file('png')} 400w, ${file('png')} 1200w"`));                 // a comma inside a URL is not a separator
    expect(sized).toContain('sizes="(max-width: 767px) 100vw, 40vw"');
    // An image the site loads another file of for another window (themeisle.com: a card's picture was the 556 px file the
    // first look got, and shrank its card where the site shows 678): the copy keeps the widest file it showed.
    const fit = tag(/<img [^>]*alt="Fit"[^>]*>/).match(/src="(\/wp-assets\/[0-9a-f]{8}\.svg)"/)?.[1] ?? 'no file';
    expect(await fs.readFile(path.join(dir, 'public', fit), 'utf8').catch(() => fit)).toContain('width="600"');
    // …or names: an image CDN's script picks a file by the size the image has now, and after a resize settles on a small
    // one no visitor gets (themeisle.com: 126 px); the full file is the one its own `…src` attribute names.
    const named = tag(/<img [^>]*alt="Named"[^>]*>/).match(/src="(\/wp-assets\/[0-9a-f]{8}\.svg)"/)?.[1] ?? 'no file';
    expect(await fs.readFile(path.join(dir, 'public', named), 'utf8').catch(() => named)).toContain('width="900"');
    const source = tag(/<source [^>]*media=[^>]*>/);
    for (const attr of [new RegExp(`srcset="${file('png')}"`), /media="\(max-width: 600px\)"/, /type="image\/png"/]) expect(source).toMatch(attr);
    const video = tag(/<video [^>]*>/);
    for (const attr of [new RegExp(`poster="${file('png')}"`), /autoplay=""/, /muted=""/, /loop=""/, /playsinline=""/]) expect(video).toMatch(attr);
    expect(home).toMatch(new RegExp(`<source src="${file('mp4')}" type="video/mp4" />`));
    const icon = home.match(/<svg viewBox="0 0 24 24" class="([^"]*)">/)?.[1] ?? '';                  // an element, styled like any other…
    for (const cls of ['[fill:rgb(255,0,0)]', 'w-[24px]', 'ml-[12px]']) expect(icon.split(' ')).toContain(cls);
    expect(home).toContain('<rect width=\\"24\\" height=\\"24\\">');                                  // …its inside raw
    expect(home).not.toContain('data-sq-n');
    expect(home).toMatch(/<defs><symbol id=\\"star\\"[\s\S]*?<use href=\\"#star\\">/);                     // a hidden sprite's symbol comes along
    expect(home).toMatch(/<option[^>]*selected=""[^>]*>Two<\/option>/);
    expect(home).toMatch(/<input [^>]*type="checkbox"[^>]*checked=""[^>]*required=""/);
    // Lengths that follow the viewport stay fluid (growth ledger, B); a breakpoint is sampled where the site's layout
    // holds over most of its range (I): hidden up to 1300 px, the menu is the copy's from `xl` (1280), not from `2xl`.
    const fluid = tag(/<div class="[^"]*">Fluid text<\/div>/);
    for (const cls of ['text-[5vw]', 'min-h-[50vh]', 'ml-[calc(10px_+_2vw)]']) expect(fluid).toContain(cls);
    // …also one that is 0 exactly where a layout starts and grows from there (a full-width row's padding): the default
    // at the sampled width, so it has to be looked for by name.
    expect(fluid).toContain('xl:pl-[calc(-650.5px_+_50vw)]');
    // …a px inside a calc (a full-bleed block: `calc(50% - 50vw)` arrives as `calc(50% - 187.5px)`), and a length that
    // grows and then stops (a clamp): the two lines it runs along, from the breakpoint where it bends.
    expect(tag(/<div class="[^"]*">Bleed<\/div>/)).toContain('ml-[calc(50%_-_50vw)]');
    const clamp = tag(/<div class="[^"]*">Clamp<\/div>/);
    expect(clamp).toContain('pt-[5vw]');
    expect(clamp).toMatch(/md:pt-\[min\(5vw,_?40px\)\]/);
    expect(clamp).toMatch(/:pt-\[40px\]/);
    // A line height written as a number stays a number: the same height in px lays lines out a 64th of a pixel apart
    // from it — a long page of text ends 8 px off (generatepress.com)…
    expect(tag(/<p class="[^"]*">Lines of text<\/p>/).split(/[" ]/)).toContain('leading-[1.65]');
    // …in the six digits a site build keeps of a number (its CSS minifier writes `1.3333333` as `1.33333`): the number
    // told, where that still gives the page's own line height to the 64th of a pixel layout counts in…
    expect(tag(/<p class="[^"]*">Thirds<\/p>/).split(/[" ]/)).toContain('leading-[1.33333]');
    // …and the nearest six-digit number that does where it doesn't: a line height worked out (Tailwind 4's
    // `calc(2 / 1.5)`) is 32 px on 24 px of type, `1.33333` makes it 31.984 — every line below a heading sat a 64th
    // lower (eidel.io: 0.6–3.2 % of the built site's pixels with every part in place).
    expect(tag(/<p class="[^"]*">Calced<\/p>/).split(/[" ]/)).toContain('leading-[1.33334]');
    // A pseudo-element whose size is its insets (an overlay over a hero) is not given the px it came to at each sampled
    // width: between them it would cover only part of the hero.
    const veil = home.match(/<div class="[^"]*\brelative\b[^"]*">\s*<span class="([^"]*)"><\/span>\s*Veiled/)?.[1] ?? 'no veil';
    for (const cls of ['absolute', 'top-[0px]', 'right-[0px]', 'bottom-[0px]', 'left-[0px]']) expect(veil.split(' ')).toContain(cls);
    expect(veil).not.toMatch(/(^| )([a-z0-9]+:)?[wh]-\[/);
    expect(veil).not.toMatch(/opacity-/); // its entrance is over, as for any node — reading its box (no box for a moment) doesn't start it again
    // …and one sized as a share of its host (`width: 100%; height: 50%`) says that share, not the px it was at 375.
    const back = home.match(/<div class="[^"]*\brelative\b[^"]*">\s*Backed\s*<span class="([^"]*)"><\/span>/)?.[1] ?? 'no backdrop';
    for (const cls of ['absolute', 'w-full', 'h-[50%]']) expect(back.split(' ')).toContain(cls);
    // …whatever way the page wrote it (a variable, a calc with rem, a rule the page's sheets hold anywhere): the browser's
    // own computed value, read while the pseudo-element has no box. A length that follows the window is fitted like any node's.
    const stripe = home.match(/<div class="[^"]*\brelative\b[^"]*">\s*<span class="([^"]*)"><\/span>\s*Striped/)?.[1] ?? 'no stripe';
    for (const cls of ['absolute', 'w-[50%]', 'h-[calc(100%_-_16px)]', 'ml-[2vw]']) expect(stripe.split(' ')).toContain(cls);
    // A pseudo-element a stylesheet makes only up to some width isn't there when the tree is read (at 1440): it is in
    // the copy all the same, and gone where the site has none (themeisle.com: a card's dark overlay below 960 px). One
    // that is only there from some width up is gone below it.
    const card = home.match(/<div class="[^"]*\brelative\b[^"]*">\s*<span class="([^"]*)"><\/span>\s*Carded/)?.[1] ?? 'no overlay';
    for (const cls of ['absolute', 'bg-[rgba(0,0,0,0.3)]', 'w-full', 'h-full', 'md:hidden']) expect(card.split(' ')).toContain(cls);
    // A pseudo-element that is a picture (`content: url(…)`: a list's check marks): the span's own ::before shows the copied file.
    expect(home).toMatch(new RegExp(`<span class="[^"]*before:\\[content:url\\('${file('png')}'\\)\\][^"]*"></span>\\s*Ticked`));
    const mark = home.match(/Marked\s*<span class="([^"]*)">\*<\/span>/)?.[1] ?? 'no mark';
    expect(mark.split(' ')).toContain('hidden');
    expect(mark).toMatch(/\bmd:(inline|block)\b/);
    // A layout a script switches a moment after a resize is sampled once the page has answered — at its own breakpoint,
    // not one sample late; a stretch is sampled a pixel past its start, where the script and the stylesheet agree.
    expect(tag(/<div class="[^"]*">Late<\/div>/)).toMatch(/class="text-\[rgb\(0,0,0\)\] md:text-\[rgb\(255,0,0\)\]"/);
    expect(tag(/<div class="[^"]*">Wide menu<\/div>/)).toMatch(/class="hidden xl:block"/);
    // …and the copy's breakpoints are the site's (N): the site shows that menu from 1301 px, so `xl` starts there in the
    // project — not at the editor's 1280.
    expect(await fs.readFile(path.join(dir, 'tailwind.config.mjs'), 'utf8')).toMatch(/screens: \{[^}]*xl: '1301px'[^}]*\}/);
    // A slider (growth ledger, R). The copies its script made of the slides are gone and the row rests on its first
    // slide, without the offset the script gave it: a track, for the layout's script to turn. The Astra demo's
    // /projects/ came out with ten slides at every width, shifted by the offset of a width it wasn't at.
    expect([...home.matchAll(/<div [^>]*>Shot (\w+)<\/div>/g)].map(m => m[1])).toEqual(['one', 'two', 'three', 'four']);
    const row = home.match(/<div ([^>]*)>\s*<div [^>]*>Shot one<\/div>/)?.[1] ?? 'no row';
    expect(row).toContain('data-sq-track="loop"');
    expect(row).not.toMatch(/transform|translate/);
    // Each slide's width follows the window, as many as the site's script shows at that width — which changes where
    // the script says (500 and 1100 px: no stylesheet starts there), found by measuring: those are breakpoints of the
    // copy too (O11).
    const shot = tag(/<div [^>]*>Shot one<\/div>/);
    expect(shot).toMatch(/[" ]w-\[calc\(-40px_\+_100vw\)\]/);
    expect(shot).toMatch(/ w500:w-\[calc\(-25px_\+_50vw\)\]/);
    expect(shot).toMatch(/ lg:w-\[calc\(-20(\.\d+)?px_\+_33\.33\d*vw\)\]/); // (a third of a pixel, as far as px say)
    expect(await fs.readFile(path.join(dir, 'tailwind.config.mjs'), 'utf8')).toMatch(/screens: \{[^}]*w500: '500px'[^}]*lg: '1100px'[^}]*\}/);
    // What turns it was found by clicking (R20–R22): an arrow steps, a dot goes to its slide — the dots that weren't
    // clicked are told from the one that was — and the layout carries the script that turns a track.
    expect(tag(/<button [^>]*>Later<\/button>/)).toContain('data-sq-slide="+1"');
    expect(tag(/<button [^>]*>Earlier<\/button>/)).toContain('data-sq-slide="-1"');
    // (Its dots are made anew on every resize: an element a script makes again in the place of one that is gone is
    // that element — the Astra demo's sliders came out with no dots at all.)
    expect([...home.matchAll(/<span [^>]*data-sq-slide="(\d)"[^>]*><\/span>/g)].map(m => m[1])).toEqual(['0', '1', '2', '3']);
    const dotLooks = [...home.matchAll(/<span [^>]*data-sq-slide="\d" class="([^"]*)"><\/span>/g)].map(m => m[1]);
    expect(dotLooks[0]).toContain('bg-[rgb(0,0,0)]');                                            // the dot that is on
    expect(dotLooks[1]).toContain('bg-[rgb(200,200,200)]');
    expect(await fs.readFile(path.join(dir, 'src/layouts/SiteLayout.astro'), 'utf8')).toMatch(/<script>[\s\S]*data-sq-track[\s\S]*<\/script>\s*<\/body>/);
    // An arrow that does nothing where the row rests (back, at the start of a row that ends) is tried again once the
    // other one has turned the row (R23).
    expect(tag(/<button [^>]*>On<\/button>/)).toContain('data-sq-slide="+1"');
    expect(tag(/<button [^>]*>Back<\/button>/)).toContain('data-sq-slide="-1"');
    // A row that turns by itself (R29): how often is measured, and it rests on its first slide whatever slide it was
    // on when each width was looked at.
    const ticker = home.match(/<div ([^>]*)>\s*<div [^>]*>News one<\/div>/)?.[1] ?? 'no ticker';
    expect(ticker).toMatch(/data-sq-track="" data-sq-auto="1[123]00"/);
    expect(ticker).not.toMatch(/transform|translate/);
    // What a probed click opened (the menu behind the Menu button) is in the copy, hidden — not lost with its links.
    expect(home).toMatch(/<ul [^>]*class="[^"]*\bhidden\b[^"]*"[^>]*>\s*<li[^>]*>\s*<a [^>]*>About us<\/a>/);
    // …and the button opens it there (growth ledger, L): the click's look was measured, the menu waits for the button's
    // state on the part that holds both, and the layout carries the one script that flips it.
    const toggle = tag(/<button [^>]*>Menu<\/button>/).match(/data-sq-toggle="(d\d+) (c\d+)"/);
    expect(toggle).not.toBeNull();
    expect(tag(/<ul [^>]*>\s*<li[^>]*>\s*<a [^>]*>About us<\/a>/)).toContain(`group-data-[sq-open=${toggle[2]}]/${toggle[1]}:block`);
    expect(home).toMatch(new RegExp(`<header class="[^"]*group/${toggle[1]}[^"]*">`));
    expect(await fs.readFile(path.join(dir, 'src/layouts/SiteLayout.astro'), 'utf8')).toMatch(/<script>[\s\S]*data-sq-toggle[\s\S]*<\/script>\s*<\/body>/);
    // Controls that show only inside the open menu are clicked there too (L15): its own close button leads back, the
    // submenu's button opens the submenu.
    expect(tag(/<button [^>]*>Close<\/button>/)).toContain(`data-sq-pick="${toggle[1]}"`);
    const more = tag(/<button [^>]*>More<\/button>/).match(/data-sq-toggle="(d\d+) (c\d+)"/);
    expect(more).not.toBeNull();
    expect(tag(/<ul [^>]*>\s*<li[^>]*>\s*<a [^>]*>Deep link<\/a>/)).toContain(`group-data-[sq-open=${more[2]}]/${more[1]}:block`);
    // A control needs no ARIA and no <button>: a <div> the page marks as clickable is clicked too, wherever the site
    // keeps the state (here a class on <body>).
    const burger = tag(/<div [^>]*>Burger<\/div>/).match(/data-sq-toggle="(d\d+) (c\d+)"/);
    expect(burger).not.toBeNull();
    expect(tag(/<nav [^>]*>\s*<a [^>]*>Drawer link<\/a>/)).toContain(`group-data-[sq-open=${burger[2]}]/${burger[1]}:block`);
    // A menu whose script says its state twice — a class on <body> and the same thing inline on the panel (Astra's
    // phone menu, which no copy opened): what a click set is told by the page as a whole, not by each attribute alone.
    // And it is set again as what changed — the class that came — not as the whole attribute: <body>'s class also says
    // what belongs to the width it was read at (`wide`, above), and no other part may pick that up as the menu's doing.
    // A panel that opens with a transition is looked at where the transition ends: put back for a moment, it still
    // looks open while it starts to close, and the click counted for nothing.
    const side = tag(/<button [^>]*>Side nav<\/button>/).match(/data-sq-toggle="(d\d+) (c\d+)"/);
    expect(side).not.toBeNull();
    expect(tag(/<div [^>]*>\s*<a [^>]*>Side link<\/a>/)).toContain(`group-data-[sq-open=${side[2]}]/${side[1]}:h-[40px]`);
    const phone = tag(/<button [^>]*>Phone nav<\/button>/).match(/data-sq-toggle="(d\d+) (c\d+)"/);
    expect(phone).not.toBeNull();
    expect(tag(/<nav [^>]*>\s*<a [^>]*>Phone link<\/a>/)).toContain(`group-data-[sq-open=${phone[2]}]/${phone[1]}:block`);
    // …and "back at rest" is what shows: a drawer that is shut again is shut, whatever its script left written inside
    // it (Astra picks the drawer's content inline on the first opening and leaves it) — so its own button is its way
    // back, and the copy's drawer can be shut. Without that the menu opened and stayed.
    const offc = tag(/<button [^>]*>Canvas nav<\/button>/).match(/data-sq-(?:toggle|pick)="(d\d+) (c\d+)"/);
    expect(offc).not.toBeNull();
    expect(tag(/<button [^>]*>Shut canvas<\/button>/)).toContain(`data-sq-pick="${offc[1]}"`);
    // Hover looks (growth ledger, J): a link's own, with its transition; a submenu its parent's hover shows — kept in the
    // copy though hidden at every width — from the breakpoint where the site shows it.
    const link = tag(/<a [^>]*>Hover link<\/a>/);
    for (const cls of ['hover:text-[rgb(0,0,255)]', '[transition:color_0.2s]']) expect(link).toContain(cls);
    expect(tag(/<div class="[^"]*">Submenu item<\/div>/)).toMatch(/class="hidden md:group-hover\/d\d+:block"/);
    expect(home).toMatch(/<div class="[^"]*group\/d\d+[^"]*">\s*Products/);
    // …and the preview's CSS has those rules: what a part looks like under the pointer, read from the rules that match it hovered.
    const hovered = (text, prop) => preview(page).getByText(text, { exact: true }).evaluate((el, prop) => {
      const found = [];
      const walk = rules => { for (const rule of rules) {
        if (rule.cssRules?.length && rule.selectorText === undefined) walk(rule.cssRules);
        else if (rule.selectorText?.includes(':hover') && el.matches(rule.selectorText.replaceAll(':hover', '')) && rule.style[prop]) found.push(rule.style[prop]);
      } };
      for (const sheet of el.ownerDocument.styleSheets) walk(sheet.cssRules);
      return found.join(' | ');
    }, prop);
    await expect.poll(() => hovered('Hover link', 'color'), { timeout: BOOT }).toMatch(/rgb\(0[, ]+0[, ]+255/);
    expect(await hovered('Submenu item', 'display')).toContain('block'); // Astro's CSS and the canvas's live Tailwind both carry it
    // The menu in the preview: hidden at rest, shown once its group says the button is open. (The state is set here by
    // hand: the canvas keeps clicks for selecting; the script itself is tested in app emit.test.ts.)
    const menuShows = open => preview(page).getByRole('button', { name: 'Menu' }).evaluate((button, [group, id, open]) => {
      const scope = button.closest(`[class~="group/${group}"]`);
      if (open) scope.dataset.sqOpen = id; else delete scope.dataset.sqOpen;
      return getComputedStyle(scope.querySelector('ul')).display;
    }, [toggle[1], toggle[2], open]);
    expect(await menuShows(false)).toBe('none');
    expect(await menuShows(true)).toBe('block');
    expect(await menuShows(false)).toBe('none');
    await fs.access(path.join(dir, 'src/pages/about/index.astro'));
    await fs.access(path.join(dir, 'src/pages/über-uns/index.astro'));                             // a slug keeps its letters: the address must not change
    expect(await fs.readFile(path.join(dir, 'tailwind.config.mjs'), 'utf8')).toContain('corePlugins: { preflight: false }');
    // The head, in the editor's SEO shape (growth ledger, D): the page's values on its layout tag, site-wide tags in the layout.
    expect(homePage).toMatch(new RegExp(`<SiteLayout [^>]*image=\\{"${file('png')}"\\}[^>]*shareTitle=\\{"Fixture hero share"\\}`));
    expect(homePage).not.toContain('canonical=');                                                   // a canonical to the page itself says nothing
    expect(homePage).toMatch(/<script type="application\/ld\+json">\s*\{\s*"@context": "https:\/\/schema.org",/);
    const aboutPage = await fs.readFile(path.join(dir, 'src/pages/about/index.astro'), 'utf8');
    expect(aboutPage).toMatch(new RegExp(`<SiteLayout [^>]* noindex canonical=\\{"${origin}/"\\}`));
    const layout = await fs.readFile(path.join(dir, 'src/layouts/SiteLayout.astro'), 'utf8');
    expect(layout).toMatch(new RegExp(`<link rel="icon" href="${file('png')}"`));
    expect(layout).toContain('<meta property="og:site_name" content="Fixture" />');
    expect(layout).toContain('{Astro.site && <meta property="og:url" content={new URL(Astro.url.pathname, Astro.site).href} />}');
    expect(homePage).not.toContain('old.example');
    expect(await fs.readFile(path.join(dir, 'astro.config.mjs'), 'utf8')).toContain(`site: '${origin}'`);
    // A sitemap type is a collection whatever its URLs (flat names → the site root); its German dates are dates (growth ledger, C).
    const one = await fs.readFile(path.join(dir, 'src/content/news/hello-one.mdx'), 'utf8');
    expect(one).toMatch(/^date: 2026-10-03T08:00:00Z$/m);
    expect(one).toMatch(/^ogTitle: "Eins teilen"$/m);
    const newsRoute = await fs.readFile(path.join(dir, 'src/pages/[slug].astro'), 'utf8');
    expect(newsRoute).toContain('toLocaleDateString("de"');
    expect(newsRoute).toContain('shareTitle={post.data.ogTitle ?? `${post.data.title} - Neues`}');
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
    expect(item('click', /^button "Menu"/)).toBeUndefined();                                // works in the copy (its click is replayed): nothing to rebuild
    expect(report.items.some(i => /Later|Earlier|News one|Shot one|Step one|"On"|"Back"/.test(i.what))).toBe(false); // the sliders turn in the copy: nothing to rebuild
    const details = item('click', /^button "Details"/);                                     // builds what it shows with a script: can't be replayed
    expect(details?.pages).toEqual(['/', '/about/', '/über-uns/']);                                       // one item for every page with it
    expect(details?.content).toBe('Built on click');                                        // what the click showed
    expect(item('popup', /Subscribe now/)?.detail).toEqual({ source: 'overlay' });
    expect(item('popup', /^Cookie banner$/)?.detail).toEqual({ source: 'consent' });     // found by heuristics: no name
    expect(item('form', /^form/)?.detail).toEqual({ form: { method: 'GET', action: '/', fields: ['search'] } });
    expect(report.items.some(i => /Fixture hero|About hero/.test(i.what))).toBe(false);    // a finite entrance animation is just its end
    // What the copy doesn't have is in the report too, never dropped silently (growth ledger, F): a page the site refused
    // (its 404 text is not imported as a page), a link to a page that wasn't imported, a part with nothing to copy, other languages.
    expect(item('page', /^\/gone\/$/)?.detail).toEqual({ why: 'HTTP 404' });
    await expect(fs.access(path.join(dir, 'src/pages/gone/index.astro'))).rejects.toThrow();
    expect(item('link', /^\/category\/news\/$/)?.pages).toEqual(['/', '/about/', '/über-uns/']);
    expect(item('left', /^canvas$/)?.pages).toEqual(['/', '/about/', '/über-uns/']);
    expect(item('note', /^languages$/)?.detail).toEqual({ why: 'fr' });                    // German is imported (the news); French is not
    expect(item('click', /Like/)).toBeUndefined();                                          // its POST was cancelled: no effect…
    expect(writes).toBe(0);                                                                 // …and the live site was never written to

    // The editor's Import tab: a group per kind, each part by name; a click shows one on the canvas; Copy prompt at the
    // top hands everything left to an agent.
    await expect(page.getByRole('tab', { name: 'Import', exact: true })).toHaveAttribute('aria-selected', 'true'); // a fresh import opens on it (H9)
    const panel = page.getByTestId('import-report-panel');
    await expect(panel.getByText('Reacts to clicks', { exact: true })).toBeVisible();
    await panel.screenshot({ path: test.info().outputPath('import-panel.png') });
    // Copy prompt: one prompt for everything — context, how parts like these are rebuilt, every task — and no sending.
    await panel.getByRole('button', { name: 'Copy prompt for everything left' }).click();
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toMatch(/^# Rebuild \d+ parts[\s\S]*## Context[\s\S]*## How parts like these are usually rebuilt[\s\S]*### 1\. /);
    await expect(panel.getByRole('button', { name: /send/i })).toHaveCount(0);
    // A checklist: a click on a part opens its page with it selected (the way a Layers click selects it) and in view;
    // Resolve (on hover) files it under Resolved — saved in the report, and out of the prompt.
    await panel.getByText('Details', { exact: true }).click();
    await expect(page.getByTestId('design-bar-heading')).toHaveText(/button/i, { timeout: 20_000 });
    await page.screenshot({ path: test.info().outputPath('import-row-selected.png') });
    await panel.getByText('Details', { exact: true }).hover(); // (an element screenshot would drop the hover)
    await page.screenshot({ path: test.info().outputPath('import-panel-hover.png') });
    await panel.getByRole('button', { name: 'Resolve: Details' }).click();
    await expect.poll(async () => JSON.parse(await fs.readFile(path.join(dir, '.starquix/import-report.json'), 'utf8'))
      .items.find(i => i.what === 'button "Details"')?.done, { timeout: 20_000 }).toBe(true);
    await expect(panel.getByText('Resolved', { exact: true })).toBeVisible();
    // "Compare with live site": the live pages and the running copy, shot alike; the result goes in the report.
    await panel.getByRole('button', { name: 'Compare with live site' }).first().click();
    await expect(panel.getByText('Comparing with the live site…', { exact: true })).toBeVisible();
    await panel.screenshot({ path: test.info().outputPath('import-panel-comparing.png') });
    await expect(panel.getByText('Compared with the live site', { exact: true })).toBeVisible({ timeout: 420_000 });
    await expect(panel.getByText(/^\d+\.\d %$/).first()).toBeVisible();
    await panel.screenshot({ path: test.info().outputPath('import-panel-compared.png') });
    await expect.poll(async () => JSON.parse(await fs.readFile(path.join(dir, '.starquix/import-report.json'), 'utf8')).compare?.pages.map(p => p.route),
      { timeout: 30_000 }).toEqual(['/', '/about/', '/über-uns/', '/posts/a/', '/hello-one/']); // one page per template
  } finally {
    await app?.close();
    server.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
});
