# WordPress Import (Experiment) Implementation Plan

> **Superseded (2026-11-26).** Kept as history. The rules changed while building: what the code does now is in
> `2026-11-24-wordpress-import-experiment-log.md`, and each decision in the two ledgers
> (`2026-11-25-wordpress-import-needs-ai-ledger.md`, `2026-11-26-wordpress-import-growth-ledger.md`).

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A local test build of the desktop app that imports a live WordPress site by URL into an editable Astro + Tailwind project, so we can try it on a few real sites.

**Architecture:** The desktop main process renders each page in a hidden, sandboxed window, samples computed styles at 6 widths (two per WordPress range), and compacts them into an IR (`desktop/src/wp-import/`). The editor turns the IR into an Astro project, emitting exact Tailwind classes mobile-first with editor breakpoints `base` / `md:` / `lg:` (`app/src/services/wpImport/`). The result goes through the existing `importFilesTruthProject`, so nothing downstream changes.

**Tech Stack:** Electron 44 (BrowserWindow, `session.fetch`, `executeJavaScriptInIsolatedWorld`), Astro 7 + Tailwind v3 (the existing scaffold), Vitest (app + desktop), Playwright Electron e2e.

**Design:** `docs/plans/2026-11-24-wordpress-import-design.md`. Interactive parts: issue #13 (not in this plan).

**Stakes:** low-blast, reversible. Experiment branch `experiment/wordpress-import` only; never merged to main without a decision. Nothing pushed unless asked.

---

## Ground rules for this experiment

- Work in `/Users/olegmayhopar/Projects/starquix/app/.worktrees/wordpress-import` (branch `experiment/wordpress-import`).
- **Mobile-first, editor breakpoints.** The editor's class parser only knows `sm md lg xl 2xl` prefixes (`app/src/core/classes/parser.ts:40`); `max-[767px]:` would be read as a base class. Default Elementor ranges map almost 1:1: mobile ≤767 → base, tablet 768–1024 → `md:` (768), desktop ≥1025 → `lg:` (1024). Exactly 1024px shows desktop instead of tablet. Custom Elementor breakpoints drift (logged, not fixed).
- **Exact values.** `pt-[37px]`; anything without a utility → arbitrary property `[prop:value]`.
- **No Tailwind preflight** in the generated project: styles were captured against browser defaults.
- **Shortcuts** get a code comment `shortcut: <limit>, <when to upgrade>`.
- Commit after every task. Commit messages: `experiment(wp-import): …`.

## Out of scope (follow-ups after we've played with it)

Header/footer → shared layout, repeated sections → components, repeated values → variables, collections per post type, hover / `::before` / `::after` / icon fonts → SVG, interactive report + agent prompts (#13), screenshot comparison report, `srcset`, tracking scripts, font-picker registration, zip import.

---

### Task 0: Worktree deps + baseline

**Step 1: Install deps**

```bash
cd /Users/olegmayhopar/Projects/starquix/app/.worktrees/wordpress-import
(cd app && npm ci) && (cd desktop && npm ci)
```

If root `npm ci` is needed by `scripts/build-snapshot.js`, run it too.

**Step 2: Record the baseline (write the numbers into the experiment log in Task 12)**

```bash
(cd app && npm run test:run 2>&1 | tail -15)
(cd desktop && npm test 2>&1 | tail -15)
node scripts/build-snapshot.js --check; echo "snapshot exit $?"
```

Expected: record pass/fail counts and the **names** of any failing tests. "No regressions" later means: same failing set.

---

### Task 1: Page discovery (desktop, pure)

**Files:**
- Create: `desktop/src/wp-import/discover.mjs`
- Test: `desktop/test/wp-discover.test.mjs`

**Step 1: Write the failing test**

```js
// desktop/test/wp-discover.test.mjs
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
```

**Step 2: Run it — expect FAIL (module not found)**

Run: `cd desktop && npx vitest run test/wp-discover.test.mjs`

**Step 3: Implement**

```js
// desktop/src/wp-import/discover.mjs
// WordPress import: which pages to capture — the site's sitemap, pages before posts, same origin only.
const CANDIDATES = ['/wp-sitemap.xml', '/sitemap_index.xml', '/sitemap.xml'];
const SKIP = /users|author|taxonom|category|post_tag|tag-sitemap|format/i;
const locs = xml => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));

function sameOrigin(href, home) {
  try { const url = new URL(href); return url.origin === home.origin ? url : null; } catch { return null; }
}

export async function discoverPages(siteUrl, fetchText, max = 12) {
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
```

**Step 4: Run it — expect PASS** (same command)

**Step 5: Commit**

```bash
git add desktop/src/wp-import/discover.mjs desktop/test/wp-discover.test.mjs
git commit -m "experiment(wp-import): discover pages from the site's sitemap"
```

---

### Task 2: Input validation + capture widths (desktop, pure)

**Files:**
- Create: `desktop/src/wp-import/validate.mjs`, `desktop/src/wp-import/widths.mjs`
- Test: `desktop/test/wp-validate.test.mjs`

**Step 1: Write the failing test**

```js
// desktop/test/wp-validate.test.mjs
import { describe, it, expect } from 'vitest';
import { httpUrl, urlList, fontSources } from '../src/wp-import/validate.mjs';
import { captureRanges } from '../src/wp-import/widths.mjs';

describe('wp-import IPC validation', () => {
  it('accepts http(s) only', () => {
    expect(httpUrl('https://ex.com/a')).toBe('https://ex.com/a');
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 42, 'x'.repeat(3000)]) expect(() => httpUrl(bad)).toThrow();
  });
  it('caps lists and font sources', () => {
    expect(() => urlList(['https://a.com/'], 0)).toThrow();
    expect(fontSources({ pageUrl: 'https://a.com/', sheets: ['https://a.com/s.css'], inlineCss: 1, families: ['A', 2] }))
      .toEqual({ pageUrl: 'https://a.com/', sheets: ['https://a.com/s.css'], inlineCss: '', families: ['A'] });
  });
});

describe('captureRanges', () => {
  it('samples each WordPress range twice and names its editor breakpoint', () => {
    expect(captureRanges()).toEqual([
      { bp: 'base', samples: [375, 767] }, { bp: 'md', samples: [768, 1024] }, { bp: 'lg', samples: [1280, 1440] },
    ]);
    expect(captureRanges({ mobileMax: 880, tabletMax: 1200 })).toEqual([
      { bp: 'base', samples: [375, 880] }, { bp: 'md', samples: [881, 1200] }, { bp: 'lg', samples: [1280, 1440] },
    ]);
  });
  it('ignores nonsense breakpoints', () => {
    expect(captureRanges({ mobileMax: 5000, tabletMax: 10 })).toEqual(captureRanges());
  });
});
```

**Step 2: Run — expect FAIL.** `cd desktop && npx vitest run test/wp-validate.test.mjs`

**Step 3: Implement**

```js
// desktop/src/wp-import/validate.mjs
// The editor is trusted (validateSender), but what it forwards came from a remote page: shapes and sizes are checked here.
export function httpUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('Invalid URL');
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http(s) URLs can be imported');
  return url.href;
}
export function urlList(value, max) {
  if (!Array.isArray(value) || value.length > max) throw new Error('Invalid URL list');
  return value.map(httpUrl);
}
export function fontSources(value) {
  if (!value || typeof value !== 'object') throw new Error('Invalid font sources');
  return {
    pageUrl: httpUrl(value.pageUrl),
    sheets: urlList(value.sheets, 200),
    inlineCss: typeof value.inlineCss === 'string' ? value.inlineCss.slice(0, 5_000_000) : '',
    families: Array.isArray(value.families) ? value.families.filter(f => typeof f === 'string').slice(0, 200) : [],
  };
}
```

```js
// desktop/src/wp-import/widths.mjs
// WordPress ranges → editor breakpoints (app/src/store/types.ts: base 375, md 768, lg 1024). Two samples per
// range let the editor tell a % width from a fixed one.
// shortcut: ranges always land on base/md/lg; a custom Elementor breakpoint drifts to them — map to the nearest editor
// breakpoint if real sites need it.
export function captureRanges({ mobileMax = 767, tabletMax = 1024 } = {}) {
  if (!(mobileMax >= 320 && mobileMax < tabletMax && tabletMax < 1400)) ({ mobileMax, tabletMax } = { mobileMax: 767, tabletMax: 1024 });
  return [
    { bp: 'base', samples: [375, mobileMax] },
    { bp: 'md', samples: [mobileMax + 1, tabletMax] },
    { bp: 'lg', samples: [Math.max(tabletMax + 1, 1280), 1440] },
  ];
}
```

**Step 4: Run — expect PASS.**

**Step 5: Commit** — `git add desktop/src/wp-import/validate.mjs desktop/src/wp-import/widths.mjs desktop/test/wp-validate.test.mjs && git commit -m "experiment(wp-import): IPC validation and capture widths"`

---

### Task 3: Fonts (desktop, pure)

**Files:**
- Create: `desktop/src/wp-import/fonts.mjs`
- Test: `desktop/test/wp-fonts.test.mjs`

**Step 1: Write the failing test**

```js
// desktop/test/wp-fonts.test.mjs
import { describe, it, expect } from 'vitest';
import { fontFaces, usedFaces, collectFonts, localFontName } from '../src/wp-import/fonts.mjs';

const CSS = `@font-face{font-family:"Open Sans";src:url(../fonts/os.woff2) format("woff2"),url(data:font/woff2;base64,AAAA) format("woff2")}
@font-face{font-family:Unused;src:url(/u.woff2)}`;

describe('fonts', () => {
  it('reads @font-face rules with absolute URLs, data: kept', () => {
    const faces = fontFaces(CSS, 'https://ex.com/wp-content/css/site.css');
    expect(faces.map(f => f.family)).toEqual(['Open Sans', 'Unused']);
    expect(faces[0].urls).toEqual(['https://ex.com/wp-content/fonts/os.woff2']);
    expect(faces[0].css).toContain('url("data:font/woff2;base64,AAAA")');
  });
  it('keeps only families the page drew with', () => {
    expect(usedFaces(fontFaces(CSS, 'https://ex.com/'), ['open sans']).map(f => f.family)).toEqual(['Open Sans']);
  });
  it('downloads used font files and points the CSS at /fonts', async () => {
    const url = 'https://ex.com/wp-content/fonts/os.woff2';
    const out = await collectFonts(
      { pageUrl: 'https://ex.com/', sheets: ['https://ex.com/wp-content/css/site.css'], inlineCss: '', families: ['Open Sans'] },
      async () => CSS, async u => (u === url ? new Uint8Array([1]) : null));
    expect(out.files).toEqual([{ path: `public/fonts/${localFontName(url)}`, bytes: new Uint8Array([1]) }]);
    expect(out.css).toContain(`url("/fonts/${localFontName(url)}")`);
    expect(out.css).not.toContain('Unused');
  });
});
```

**Step 2: Run — expect FAIL.** `cd desktop && npx vitest run test/wp-fonts.test.mjs`

**Step 3: Implement**

```js
// desktop/src/wp-import/fonts.mjs
// @font-face rules of the families a page actually drew with → font files in the project's public/fonts.
export function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function localFontName(url) {
  const base = new URL(url).pathname.split('/').pop() || 'font';
  return `${hash(url)}-${base.replace(/[^\w.-]/g, '_')}`.slice(0, 120);
}
export function fontFaces(cssText, baseUrl) {
  const faces = [];
  for (const [rule] of cssText.matchAll(/@font-face\s*\{[^}]*\}/g)) {
    const family = rule.match(/font-family\s*:\s*(['"]?)([^;'"}]+)\1/i)?.[2].trim();
    if (!family) continue;
    const urls = [];
    const css = rule.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (_m, _q, ref) => {
      if (ref.startsWith('data:')) return `url("${ref}")`;
      let abs;
      try { abs = new URL(ref, baseUrl).href; } catch { return 'url("")'; }
      urls.push(abs);
      return `url("${abs}")`;
    });
    faces.push({ family, css, urls });
  }
  return faces;
}
export function usedFaces(faces, families) {
  const want = new Set(families.map(f => f.toLowerCase()));
  return faces.filter(f => want.has(f.family.toLowerCase()));
}
// shortcut: @import inside stylesheets is not followed; add it if real sites load fonts that way.
export async function collectFonts(sources, fetchText, fetchBytes) {
  const texts = [{ css: sources.inlineCss, base: sources.pageUrl }];
  for (const href of sources.sheets.slice(0, 60)) {
    const css = await fetchText(href).catch(() => null);
    if (typeof css === 'string') texts.push({ css, base: href });
  }
  const faces = usedFaces(texts.flatMap(t => fontFaces(t.css, t.base)), sources.families);
  const local = new Map();
  const files = [];
  for (const url of new Set(faces.flatMap(f => f.urls))) {
    const bytes = await fetchBytes(url).catch(() => null);
    if (!bytes) continue; // an unfetchable font (e.g. an Adobe kit) stays remote
    const name = localFontName(url);
    local.set(url, `/fonts/${name}`);
    files.push({ path: `public/fonts/${name}`, bytes });
  }
  const css = faces.map(f => f.css.replace(/url\("([^"]+)"\)/g, (m, u) => (local.has(u) ? `url("${local.get(u)}")` : m))).join('\n');
  return { css, files };
}
```

**Step 4: Run — expect PASS.**

**Step 5: Commit** — `git add desktop/src/wp-import/fonts.mjs desktop/test/wp-fonts.test.mjs && git commit -m "experiment(wp-import): copy the fonts a page actually uses"`

---

### Task 4: Compaction — capture samples → IR (desktop, pure)

**Files:**
- Create: `desktop/src/wp-import/compact.mjs`
- Test: `desktop/test/wp-compact.test.mjs`

**Step 1: Write the failing test**

```js
// desktop/test/wp-compact.test.mjs
import { it, expect } from 'vitest';
import { compact } from '../src/wp-import/compact.mjs';

const PROPS = ['display', 'color', 'padding-top', 'box-sizing'];
const UA = { display: 'block', color: 'rgb(0, 0, 0)', 'padding-top': '0px', 'box-sizing': 'content-box' };
const nodes = [
  { tag: 'body', parent: -1, attrs: {}, children: [1, 2] },
  { tag: 'div', parent: 0, attrs: {}, children: ['Hi'] },
  { tag: 'div', parent: 0, attrs: {}, children: [3] },
  { tag: 'p', parent: 2, attrs: {}, children: ['inside hidden'] },
];
const s = (display, pad, w) => ({ v: [display, 'rgb(34, 34, 34)', pad, 'border-box'], w, h: 10, cw: w });
const perWidth = [
  [s('block', '0px', 375), s('block', '8px', 375), s('none', '0px', 0), s('block', '0px', 0)],
  [s('block', '0px', 767), s('block', '16px', 767), s('none', '0px', 0), s('block', '0px', 0)],
];

it('keeps what differs from UA defaults or the parent, drops hidden subtrees', () => {
  const out = compact({ nodes, defaults: { body: UA, div: UA, p: UA }, perWidth, props: PROPS, inherited: ['color'] });
  expect(out[0].style).toEqual({ color: ['rgb(34, 34, 34)', 'rgb(34, 34, 34)'], 'box-sizing': ['border-box', 'border-box'] });
  expect(out[1].style).toEqual({ 'padding-top': ['8px', '16px'], 'box-sizing': ['border-box', 'border-box'] });
  expect(out[0].children).toEqual([1]);
  expect(out[2]).toBeNull();
  expect(out[3]).toBeNull();
  expect(out[1].box).toEqual([[375, 10], [767, 10]]);
  expect(out[1].pcw).toEqual([375, 767]);
});
```

**Step 2: Run — expect FAIL.** `cd desktop && npx vitest run test/wp-compact.test.mjs`

**Step 3: Implement**

```js
// desktop/src/wp-import/compact.mjs
// Capture samples → IR: a property stays only where it differs from the UA default (inherited ones: from the parent)
// at some sample. box-sizing always stays: the editor decides site-wide whether border-box is the default.
// Nodes hidden at every sample go, with their subtree. shortcut: hidden content (closed tabs, slides 2+) is dropped;
// the interactive report (#13) needs it.
export function compact({ nodes, defaults, perWidth, props, inherited, always = ['box-sizing'] }) {
  const inh = new Set(inherited);
  const at = (s, i) => perWidth[s][i] ?? perWidth[0][i];
  const di = props.indexOf('display');
  const hidden = [];
  nodes.forEach((node, i) => {
    hidden[i] = (node.parent >= 0 && hidden[node.parent]) || !at(0, i) || perWidth.every((_, s) => at(s, i).v[di] === 'none');
  });
  return nodes.map((node, i) => {
    if (hidden[i]) return null;
    const samples = perWidth.map((_, s) => at(s, i));
    const style = {};
    props.forEach((p, k) => {
      const vals = samples.map(x => x.v[k]);
      const ref = s => (inh.has(p) && node.parent >= 0 ? at(s, node.parent).v[k] : defaults[node.tag]?.[p]);
      if (always.includes(p) || vals.some((v, s) => v !== ref(s))) style[p] = vals;
    });
    return {
      tag: node.tag, parent: node.parent, attrs: node.attrs, ...(node.raw ? { raw: node.raw } : {}),
      children: node.children.filter(c => typeof c === 'string' || !hidden[c]),
      style,
      box: samples.map(x => [x.w, x.h]),
      pcw: samples.map((x, s) => (node.parent >= 0 ? at(s, node.parent).cw : x.w)),
    };
  });
}
```

**Step 4: Run — expect PASS.**

**Step 5: Commit** — `git add desktop/src/wp-import/compact.mjs desktop/test/wp-compact.test.mjs && git commit -m "experiment(wp-import): compact capture samples into the IR"`

---

### Task 5: Page-side extractor + capture + IPC (desktop, Electron)

No unit test: this needs real layout. Task 11's Electron e2e covers it end to end.

**Files:**
- Create: `desktop/src/wp-import/extract.mjs`, `desktop/src/wp-import/capture.mjs`
- Modify: `desktop/src/main.mjs` (imports at the top; handlers after `handle('status', …)` near line 130)
- Modify: `desktop/src/preload.cjs` (inside `exposeInMainWorld('sqDesktop', {…})`)

**Step 1: Extractor** (runs INSIDE the page; must stay self-contained)

```js
// desktop/src/wp-import/extract.mjs
// Page-side capture for WordPress import. settle() and extractPage() run INSIDE the captured page, in our own
// isolated world (executeJavaScriptInIsolatedWorld): no imports, no closures — everything arrives as arguments.
export const PROPS = [
  'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'box-sizing',
  'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'align-self', 'align-content',
  'flex-grow', 'flex-shrink', 'flex-basis', 'order', 'row-gap', 'column-gap',
  'grid-template-columns', 'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end',
  'min-width', 'min-height', 'max-width', 'max-height',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
  'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
  'text-align', 'text-transform', 'text-decoration-line', 'white-space',
  'opacity', 'overflow-x', 'overflow-y', 'box-shadow', 'object-fit', 'object-position', 'transform', 'visibility', 'list-style-type',
];
// Keep in sync with INHERITED in app/src/services/wpImport/types.ts.
export const INHERITED = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
  'text-align', 'text-transform', 'white-space', 'visibility', 'list-style-type'];

export async function settle() {
  for (let step = 0, y = 0; step < 40 && y < document.documentElement.scrollHeight; step++, y += innerHeight) {
    scrollTo(0, y);
    await new Promise(r => setTimeout(r, 150));
  }
  scrollTo(0, 0);
  const pending = [...document.images].filter(img => !img.complete);
  await Promise.all(pending.map(img => new Promise(r => {
    img.addEventListener('load', r); img.addEventListener('error', r); setTimeout(r, 5000);
  })));
  await document.fonts.ready;
}

export function extractPage(mode, props) {
  if (mode === 'styles') {
    const out = [];
    for (const el of document.querySelectorAll('[data-sq-n]')) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const cw = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      out[+el.getAttribute('data-sq-n')] = { v: props.map(p => cs.getPropertyValue(p)), w: r.width, h: r.height, cw };
    }
    return out;
  }
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'TEMPLATE', 'TITLE', 'BASE', 'HEAD']);
  const ATTRS = ['href', 'src', 'alt', 'id', 'title', 'target', 'rel', 'type', 'name', 'placeholder', 'value', 'for',
    'aria-label', 'role', 'allow', 'allowfullscreen', 'loading', 'colspan', 'rowspan'];
  const abs = u => { try { return new URL(u, location.href).href; } catch { return u; } };
  const inline = el => !!el && getComputedStyle(el).display.startsWith('inline');
  const nodes = [];
  const assets = new Set();
  const walk = (el, parent) => {
    const i = nodes.length;
    el.setAttribute('data-sq-n', String(i));
    const node = { tag: el.tagName.toLowerCase(), parent, attrs: {}, children: [] };
    nodes.push(node);
    for (const a of ATTRS) if (el.hasAttribute(a)) node.attrs[a] = el.getAttribute(a);
    if (node.attrs.href) node.attrs.href = abs(node.attrs.href);
    if (node.tag === 'img') { const src = el.currentSrc || el.src; if (src) { node.attrs.src = src; assets.add(src); } }
    else if (node.attrs.src) node.attrs.src = abs(node.attrs.src);
    if (node.tag === 'svg') { node.raw = el.outerHTML; return i; }
    for (const c of el.childNodes) {
      if (c.nodeType === Node.TEXT_NODE) {
        const t = c.nodeValue.replace(/\s+/g, ' ');
        if (t.trim()) node.children.push(t);
        else if (t && inline(c.previousElementSibling) && inline(c.nextElementSibling)) node.children.push(' ');
      } else if (c.nodeType === Node.ELEMENT_NODE && !SKIP.has(c.tagName)) node.children.push(walk(c, i));
    }
    return i;
  };
  walk(document.body, -1);

  // UA defaults per tag, from a clean same-origin frame.
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
  document.documentElement.appendChild(frame);
  const defaults = {};
  for (const tag of new Set(nodes.map(n => n.tag))) {
    const el = frame.contentDocument.createElement(tag);
    frame.contentDocument.body.appendChild(el);
    const cs = frame.contentWindow.getComputedStyle(el);
    defaults[tag] = Object.fromEntries(props.map(p => [p, cs.getPropertyValue(p)]));
  }
  frame.remove();

  // Elementor prints its breakpoints in an inline script (page globals are invisible from an isolated world).
  let mobileMax = 767, tabletMax = 1024;
  for (const s of document.scripts) {
    const t = s.textContent || '';
    if (!t.includes('elementorFrontendConfig')) continue;
    const mobile = t.match(/"mobile":\{[^{}]*?"value":(\d+)/), tablet = t.match(/"tablet":\{[^{}]*?"value":(\d+)/);
    const legacy = t.match(/"breakpoints":\{"xs":0,"sm":\d+,"md":(\d+),"lg":(\d+)/);
    if (mobile && tablet) { mobileMax = +mobile[1]; tabletMax = +tablet[1]; }
    else if (legacy) { mobileMax = +legacy[1] - 1; tabletMax = +legacy[2] - 1; }
    break;
  }
  return {
    nodes, defaults, assets: [...assets], breakpoints: { mobileMax, tabletMax },
    head: {
      title: document.title,
      description: document.querySelector('meta[name="description"]')?.content ?? '',
      lang: document.documentElement.lang || 'en',
      meta: [...document.querySelectorAll('meta[property^="og:"]')].map(m => ({ property: m.getAttribute('property'), content: m.content })),
    },
    fonts: [...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/^["']|["']$/g, '')))],
    sheets: [...document.querySelectorAll('link[rel~="stylesheet"]')].map(l => l.href).filter(h => /^https?:/.test(h)),
    inlineCss: [...document.querySelectorAll('style')].map(s => s.textContent).join('\n'),
  };
}
```

**Step 2: Capture orchestrator**

```js
// desktop/src/wp-import/capture.mjs
// WordPress import, main side: render a page in a hidden sandboxed window of its own in-memory session, sample
// computed styles at 6 widths, return the IR. Sites are untrusted: no preload, no node, no permissions, no downloads,
// no popups, no navigating away; our scripts run in an isolated world the page's scripts can't patch.
import { BrowserWindow, session } from 'electron';
import { PROPS, INHERITED, extractPage, settle } from './extract.mjs';
import { compact } from './compact.mjs';
import { captureRanges } from './widths.mjs';
import { discoverPages } from './discover.mjs';
import { collectFonts } from './fonts.mjs';

const WORLD = 1999;
const MAX_ASSET = 25 * 1024 * 1024;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

export function createWpCapture() {
  let ses = null;
  function captureSession() {
    if (ses) return ses;
    ses = session.fromPartition('wp-capture'); // no "persist:": its cookies die with the app
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', event => event.preventDefault());
    return ses;
  }
  const fetchText = url => withTimeout(captureSession().fetch(url), 15_000).then(r => (r.ok ? r.text() : null));
  async function fetchBytes(url) {
    const response = await withTimeout(captureSession().fetch(url), 30_000);
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > MAX_ASSET ? null : bytes;
  }
  const run = (win, fn, ...args) =>
    win.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(${fn})(...${JSON.stringify(args)})` }]);

  async function capture(url) {
    const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: {
      session: captureSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
    } });
    const contents = win.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault()); // the page can't leave mid-capture
    contents.setAudioMuted(true);
    contents.setUserAgent(contents.getUserAgent().replace(/ (Electron|Starquix|starquix-desktop)\/\S+/gi, ''));
    try {
      await withTimeout(win.loadURL(url), 60_000);
      await withTimeout(run(win, settle), 30_000);
      const structure = await run(win, extractPage, 'structure', PROPS);
      const ranges = captureRanges(structure.breakpoints);
      const perWidth = [];
      for (const width of ranges.flatMap(r => r.samples)) {
        win.setContentSize(width, 900);
        await sleep(400); // shortcut: fixed settle time after a resize; wait on a layout signal if captures come out mixed
        perWidth.push(await run(win, extractPage, 'styles', PROPS));
      }
      const finalUrl = contents.getURL();
      return {
        url: finalUrl, head: structure.head, ranges, defaults: structure.defaults, assets: structure.assets,
        nodes: compact({ nodes: structure.nodes, defaults: structure.defaults, perWidth, props: PROPS, inherited: INHERITED }),
        fontSources: { pageUrl: finalUrl, sheets: structure.sheets, inlineCss: structure.inlineCss, families: structure.fonts },
      };
    } finally {
      win.destroy();
    }
  }

  return {
    discover: url => discoverPages(url, fetchText),
    capture,
    async assets(urls) {
      const out = new Array(urls.length);
      let next = 0;
      const worker = async () => {
        while (next < urls.length) { const k = next++; out[k] = { url: urls[k], bytes: await fetchBytes(urls[k]).catch(() => null) }; }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      return out;
    },
    fonts: sources => collectFonts(sources, fetchText, fetchBytes),
  };
}
```

**Step 3: Wire IPC in `desktop/src/main.mjs`**

Add to the imports at the top:

```js
import { createWpCapture } from './wp-import/capture.mjs';
import { httpUrl, urlList, fontSources } from './wp-import/validate.mjs';
```

After `handle('status', …)` (around line 130):

```js
// WordPress import (experiment, docs/plans/2026-11-24-wordpress-import-design.md).
const wp = createWpCapture();
handle('wp-discover', url => wp.discover(httpUrl(url)));
handle('wp-capture', url => wp.capture(httpUrl(url)));
handle('wp-assets', urls => wp.assets(urlList(urls, 2000)));
handle('wp-fonts', sources => wp.fonts(fontSources(sources)));
```

**Step 4: Expose in `desktop/src/preload.cjs`** (next to `exists:`)

```js
  /** WordPress import (experiment): discover pages, capture one page as IR, fetch assets / fonts. */
  wpImport: {
    discover: url => ipcRenderer.invoke('sq:wp-discover', url),
    capture: url => ipcRenderer.invoke('sq:wp-capture', url),
    assets: urls => ipcRenderer.invoke('sq:wp-assets', urls),
    fonts: sources => ipcRenderer.invoke('sq:wp-fonts', sources),
  },
```

**Step 5: Sanity-run the desktop unit suite** — `cd desktop && npm test`. Expected: the baseline from Task 0 plus the new wp-* files passing.

**Step 6: Commit** — `git add desktop/src/wp-import/extract.mjs desktop/src/wp-import/capture.mjs desktop/src/main.mjs desktop/src/preload.cjs && git commit -m "experiment(wp-import): capture a page in a sandboxed window, expose over IPC"`

---

### Task 6: IR types + validation (app)

**Files:**
- Create: `app/src/services/wpImport/types.ts`
- Create: `app/src/services/wpImport/__tests__/fixtures.ts`
- Test: `app/src/services/wpImport/__tests__/types.test.ts`

**Step 1: Test fixture helper** (used by Tasks 6–10)

```ts
// app/src/services/wpImport/__tests__/fixtures.ts
import type { IrNode, WpIr } from '../types';

const UA = { display: 'block', position: 'static', color: 'rgb(0, 0, 0)', 'flex-direction': 'row', 'margin-left': '0px',
  'margin-right': '0px', 'max-width': 'none', 'object-fit': 'fill', 'box-sizing': 'content-box', 'padding-top': '0px' };
const INLINE = ['a', 'span', 'strong', 'img'];

export const six = (...v: string[]): string[] => (v.length === 1 ? Array(6).fill(v[0]) : v);

/** Node i defaults: parent 0 (body is -1), 1000px wide in a 1000px parent at every sample. */
export function makeIr(nodes: Array<Partial<IrNode> & { tag: string }>): WpIr {
  return {
    url: 'https://ex.com/',
    head: { title: 'Home', description: 'Desc', lang: 'en', meta: [] },
    ranges: [{ bp: 'base', samples: [375, 767] }, { bp: 'md', samples: [768, 1024] }, { bp: 'lg', samples: [1280, 1440] }],
    defaults: Object.fromEntries(['body', 'div', 'section', 'p', 'a', 'img', 'span', 'h1', 'strong']
      .map((t) => [t, { ...UA, display: INLINE.includes(t) ? 'inline' : 'block' }])),
    nodes: nodes.map((n, i) => ({
      parent: i === 0 ? -1 : 0, attrs: {}, children: [], style: {},
      box: Array.from({ length: 6 }, () => [1000, 100] as [number, number]), pcw: Array(6).fill(1000), ...n,
    })),
    assets: [],
    fontSources: { pageUrl: 'https://ex.com/', sheets: [], inlineCss: '', families: [] },
  };
}
```

**Step 2: Write the failing test**

```ts
// app/src/services/wpImport/__tests__/types.test.ts
import { describe, it, expect } from 'vitest';
import { parseIr, valueAt } from '../types';
import { makeIr, six } from './fixtures';

describe('parseIr', () => {
  it('accepts a well-formed capture', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'p', children: ['Hi'] }]);
    expect(parseIr(ir)).toBe(ir);
  });
  it.each([
    ['no body first', { nodes: [null] }],
    ['a tag that is not a tag', { nodes: [{ ...makeIr([{ tag: 'body' }]).nodes[0], tag: 'x y' }] }],
    ['a child pointing backwards', { nodes: makeIr([{ tag: 'body', children: [0] }]).nodes }],
    ['a style with the wrong sample count', { nodes: makeIr([{ tag: 'body', style: { color: ['a'] } }]).nodes }],
  ])('rejects %s', (_name, patch) => {
    expect(() => parseIr({ ...makeIr([{ tag: 'body' }]), ...patch })).toThrow(/Bad capture/);
  });
});

describe('valueAt', () => {
  it('reads the range’s widest sample, inherits from the parent, else the UA default', () => {
    const ir = makeIr([
      { tag: 'body', style: { color: six('a', 'b', 'c', 'd', 'e', 'f') }, children: [1] },
      { tag: 'p', children: ['x'] },
    ]);
    expect(valueAt(ir, 0, 'color', 1)).toBe('d');
    expect(valueAt(ir, 1, 'color', 2)).toBe('f');
    expect(valueAt(ir, 1, 'padding-top', 0)).toBe('0px');
  });
});
```

**Step 3: Run — expect FAIL.** `cd app && npx vitest run src/services/wpImport/__tests__/types.test.ts`

**Step 4: Implement**

```ts
// app/src/services/wpImport/types.ts
/**
 * WordPress import IR: what desktop/src/wp-import/capture.mjs returns for one page. It crosses a trust boundary
 * (a remote page's DOM), so parseIr checks every shape before anything is generated from it.
 */
export type Bp = 'base' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
export interface IrRange { bp: Bp; samples: [number, number] }
export interface IrNode {
  tag: string;
  parent: number;
  attrs: Record<string, string>;
  raw?: string;
  children: Array<number | string>;
  /** prop → one value per sample (ranges × 2), only props that differ from the UA default / parent somewhere. */
  style: Record<string, string[]>;
  box: Array<[number, number]>;
  /** Parent content-box width per sample. */
  pcw: number[];
}
export interface WpIr {
  url: string;
  head: { title: string; description: string; lang: string; meta: Array<{ property: string; content: string }> };
  ranges: IrRange[];
  defaults: Record<string, Record<string, string>>;
  nodes: Array<IrNode | null>;
  assets: string[];
  fontSources: { pageUrl: string; sheets: string[]; inlineCss: string; families: string[] };
}

// Keep in sync with INHERITED in desktop/src/wp-import/extract.mjs.
export const INHERITED = new Set(['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
  'letter-spacing', 'text-align', 'text-transform', 'white-space', 'visibility', 'list-style-type']);

const BPS = new Set(['base', 'sm', 'md', 'lg', 'xl', '2xl']);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isStrings = (v: unknown) => !!v && typeof v === 'object' && Object.values(v).every(isStr);
function fail(what: string): never { throw new Error(`Bad capture: ${what}`); }

export function parseIr(value: unknown): WpIr {
  const ir = value as WpIr;
  if (!ir || typeof ir !== 'object' || !isStr(ir.url)) fail('url');
  const h = ir.head;
  if (!h || !isStr(h.title) || !isStr(h.description) || !isStr(h.lang) || !Array.isArray(h.meta)
    || !h.meta.every((m) => isStr(m?.property) && isStr(m?.content))) fail('head');
  if (!Array.isArray(ir.ranges) || ir.ranges.length === 0 || !ir.ranges.every((r) =>
    BPS.has(r?.bp) && Array.isArray(r.samples) && r.samples.length === 2 && r.samples.every(Number.isFinite))) fail('ranges');
  const samples = ir.ranges.length * 2;
  if (!ir.defaults || typeof ir.defaults !== 'object' || !Object.values(ir.defaults).every(isStrings)) fail('defaults');
  if (!Array.isArray(ir.nodes) || ir.nodes[0]?.tag !== 'body') fail('nodes');
  ir.nodes.forEach((n, i) => {
    if (n === null) return;
    if (!isStr(n.tag) || !/^[a-z][a-z0-9-]*$/.test(n.tag) || !Number.isInteger(n.parent) || n.parent >= i || !isStrings(n.attrs)) fail(`node ${i}`);
    if (!Array.isArray(n.children) || !n.children.every((c) => isStr(c) || (Number.isInteger(c) && c > i && c < ir.nodes.length))) fail(`node ${i} children`);
    if (!n.style || typeof n.style !== 'object'
      || !Object.values(n.style).every((v) => Array.isArray(v) && v.length === samples && v.every(isStr))) fail(`node ${i} style`);
    if (!Array.isArray(n.box) || n.box.length !== samples || !Array.isArray(n.pcw) || n.pcw.length !== samples) fail(`node ${i} box`);
    if (n.raw !== undefined && !isStr(n.raw)) fail(`node ${i} raw`);
  });
  if (!Array.isArray(ir.assets) || !ir.assets.every(isStr)) fail('assets');
  const f = ir.fontSources;
  if (!f || !isStr(f.pageUrl) || !Array.isArray(f.sheets) || !isStr(f.inlineCss) || !Array.isArray(f.families)) fail('fontSources');
  return ir;
}

/** `prop` of node i at range r. shortcut: the range's widest sample wins; use both samples per prop if % paddings drift. */
export function valueAt(ir: WpIr, i: number, prop: string, r: number): string {
  for (let n = ir.nodes[i]; n; n = n.parent >= 0 ? ir.nodes[n.parent] : null) {
    const vals = n.style[prop];
    if (vals) return vals[r * 2 + 1];
    if (!INHERITED.has(prop)) return ir.defaults[n.tag]?.[prop] ?? '';
  }
  return ir.defaults.body?.[prop] ?? '';
}
```

**Step 5: Run — expect PASS.**

**Step 6: Commit** — `git add app/src/services/wpImport && git commit -m "experiment(wp-import): IR types and validation"`

---

### Task 7: One CSS declaration → one Tailwind class (app)

**Files:**
- Create: `app/src/services/wpImport/classes.ts`
- Test: `app/src/services/wpImport/__tests__/classes.test.ts`

**Step 1: Write the failing test**

```ts
// app/src/services/wpImport/__tests__/classes.test.ts
import { it, expect } from 'vitest';
import { classFor } from '../classes';

it.each([
  ['padding-top', '37px', 'pt-[37px]'],
  ['margin-top', '-10px', 'mt-[-10px]'],
  ['display', 'none', 'hidden'],
  ['flex-direction', 'column', 'flex-col'],
  ['color', 'rgb(34, 34, 34)', 'text-[rgb(34,34,34)]'],
  ['font-size', '48px', 'text-[48px]'],
  ['font-family', '"Open Sans", sans-serif', "[font-family:'Open_Sans',sans-serif]"],
  ['line-height', 'normal', '[line-height:normal]'],
  ['box-shadow', 'rgba(0, 0, 0, 0.1) 0px 2px 4px 0px', 'shadow-[rgba(0,0,0,0.1)_0px_2px_4px_0px]'],
  ['border-top-style', 'solid', '[border-top-style:solid]'],
  ['background-image', 'url("https://x.com/a_b.png")', "bg-[url('https://x.com/a\\_b.png')]"],
  ['transform', 'matrix(1, 0, 0, 1, 10, 0)', '[transform:matrix(1,0,0,1,10,0)]'],
])('%s: %s → %s', (prop, value, cls) => {
  expect(classFor(prop, value)).toBe(cls);
});
```

**Step 2: Run — expect FAIL.** `cd app && npx vitest run src/services/wpImport/__tests__/classes.test.ts`

**Step 3: Implement**

```ts
// app/src/services/wpImport/classes.ts
/**
 * WordPress import: one computed declaration → one Tailwind class, exact value. The editor tidies values to the
 * scale when the user edits. Anything without a utility (or a bare keyword like `normal`, which Tailwind's scale
 * would misread) becomes an arbitrary property `[prop:value]`.
 */
const KEYWORD: Record<string, Record<string, string>> = {
  display: { block: 'block', flex: 'flex', grid: 'grid', inline: 'inline', 'inline-block': 'inline-block', 'inline-flex': 'inline-flex',
    'inline-grid': 'inline-grid', none: 'hidden', contents: 'contents', 'list-item': 'list-item', table: 'table',
    'table-row': 'table-row', 'table-cell': 'table-cell' },
  position: { static: 'static', relative: 'relative', absolute: 'absolute', fixed: 'fixed', sticky: 'sticky' },
  'flex-direction': { row: 'flex-row', column: 'flex-col', 'row-reverse': 'flex-row-reverse', 'column-reverse': 'flex-col-reverse' },
  'flex-wrap': { wrap: 'flex-wrap', nowrap: 'flex-nowrap', 'wrap-reverse': 'flex-wrap-reverse' },
  'justify-content': { 'flex-start': 'justify-start', start: 'justify-start', center: 'justify-center', 'flex-end': 'justify-end',
    end: 'justify-end', 'space-between': 'justify-between', 'space-around': 'justify-around', 'space-evenly': 'justify-evenly' },
  'align-items': { 'flex-start': 'items-start', start: 'items-start', center: 'items-center', 'flex-end': 'items-end', end: 'items-end',
    baseline: 'items-baseline', stretch: 'items-stretch' },
  'align-self': { auto: 'self-auto', 'flex-start': 'self-start', start: 'self-start', center: 'self-center', 'flex-end': 'self-end',
    end: 'self-end', stretch: 'self-stretch', baseline: 'self-baseline' },
  'align-content': { 'flex-start': 'content-start', center: 'content-center', 'flex-end': 'content-end',
    'space-between': 'content-between', 'space-around': 'content-around', stretch: 'content-stretch' },
  'text-align': { left: 'text-left', start: 'text-start', center: 'text-center', right: 'text-right', end: 'text-end', justify: 'text-justify' },
  'text-transform': { uppercase: 'uppercase', lowercase: 'lowercase', capitalize: 'capitalize', none: 'normal-case' },
  'font-style': { italic: 'italic', normal: 'not-italic' },
  'text-decoration-line': { underline: 'underline', 'line-through': 'line-through', overline: 'overline', none: 'no-underline' },
  'white-space': { normal: 'whitespace-normal', nowrap: 'whitespace-nowrap', pre: 'whitespace-pre', 'pre-line': 'whitespace-pre-line',
    'pre-wrap': 'whitespace-pre-wrap' },
  'overflow-x': { visible: 'overflow-x-visible', hidden: 'overflow-x-hidden', auto: 'overflow-x-auto', scroll: 'overflow-x-scroll', clip: 'overflow-x-clip' },
  'overflow-y': { visible: 'overflow-y-visible', hidden: 'overflow-y-hidden', auto: 'overflow-y-auto', scroll: 'overflow-y-scroll', clip: 'overflow-y-clip' },
  'object-fit': { contain: 'object-contain', cover: 'object-cover', fill: 'object-fill', none: 'object-none', 'scale-down': 'object-scale-down' },
  visibility: { visible: 'visible', hidden: 'invisible' },
  'box-sizing': { 'border-box': 'box-border', 'content-box': 'box-content' },
  'background-repeat': { repeat: 'bg-repeat', 'no-repeat': 'bg-no-repeat', 'repeat-x': 'bg-repeat-x', 'repeat-y': 'bg-repeat-y' },
  'background-size': { cover: 'bg-cover', contain: 'bg-contain', auto: 'bg-auto' },
};
const ARBITRARY: Record<string, string> = {
  top: 'top', right: 'right', bottom: 'bottom', left: 'left', 'z-index': 'z',
  'padding-top': 'pt', 'padding-right': 'pr', 'padding-bottom': 'pb', 'padding-left': 'pl',
  'margin-top': 'mt', 'margin-right': 'mr', 'margin-bottom': 'mb', 'margin-left': 'ml',
  'row-gap': 'gap-y', 'column-gap': 'gap-x',
  'min-width': 'min-w', 'min-height': 'min-h', 'max-width': 'max-w', 'max-height': 'max-h',
  'flex-grow': 'grow', 'flex-shrink': 'shrink', 'flex-basis': 'basis', order: 'order',
  'font-size': 'text', 'line-height': 'leading', 'letter-spacing': 'tracking', 'font-weight': 'font',
  color: 'text', 'background-color': 'bg', 'background-image': 'bg', opacity: 'opacity', 'box-shadow': 'shadow',
  'border-top-width': 'border-t', 'border-right-width': 'border-r', 'border-bottom-width': 'border-b', 'border-left-width': 'border-l',
  'border-top-color': 'border-t', 'border-right-color': 'border-r', 'border-bottom-color': 'border-b', 'border-left-color': 'border-l',
  'border-top-left-radius': 'rounded-tl', 'border-top-right-radius': 'rounded-tr',
  'border-bottom-right-radius': 'rounded-br', 'border-bottom-left-radius': 'rounded-bl',
  'grid-template-columns': 'grid-cols', 'grid-column-start': 'col-start', 'grid-column-end': 'col-end',
  'grid-row-start': 'row-start', 'grid-row-end': 'row-end', 'object-position': 'object',
};
const isKeyword = (v: string) => /^[a-z-]+$/i.test(v);

export function escapeArbitrary(value: string): string {
  return value.trim().replace(/"/g, "'").replace(/,\s+/g, ',').replace(/_/g, '\\_').replace(/\s+/g, '_');
}

export function classFor(prop: string, value: string): string {
  const keyword = KEYWORD[prop]?.[value];
  if (keyword) return keyword;
  const prefix = ARBITRARY[prop];
  if (prefix && !isKeyword(value)) return `${prefix}-[${escapeArbitrary(value)}]`;
  return `[${prop}:${escapeArbitrary(value)}]`;
}
```

**Step 4: Run — expect PASS.**

**Step 5: Commit** — `git add app/src/services/wpImport/classes.ts app/src/services/wpImport/__tests__/classes.test.ts && git commit -m "experiment(wp-import): computed style → exact Tailwind class"`

---

### Task 8: Width/height from the rendered result (app)

**Files:**
- Create: `app/src/services/wpImport/size.ts`
- Test: `app/src/services/wpImport/__tests__/size.test.ts`

**Step 1: Write the failing test**

```ts
// app/src/services/wpImport/__tests__/size.test.ts
import { describe, it, expect } from 'vitest';
import { widthClass, heightClass } from '../size';
import { makeIr, six } from './fixtures';

const boxes = (w: number[], h = 50) => w.map((x) => [x, h] as [number, number]);

describe('widthClass', () => {
  const row = (box: Array<[number, number]>, pcw: number[], style = {}) =>
    makeIr([{ tag: 'body', children: [1] }, { tag: 'div', style: { display: six('flex') }, children: [2] },
      { tag: 'div', parent: 1, box, pcw, style, children: ['x'] }]);

  it('a column that fills on mobile and is 40% from tablet up', () => {
    const ir = row(boxes([375, 767, 307.2, 409.6, 456, 456]), [375, 767, 768, 1024, 1140, 1140]);
    expect([0, 1, 2].map((r) => widthClass(ir, 2, r))).toEqual(['w-full', 'w-[40%]', 'w-[40%]']);
  });
  it('a fixed-width box in a fluid parent', () => {
    const ir = row(boxes([300, 300, 300, 300, 300, 300]), [375, 767, 768, 1024, 1140, 1140]);
    expect(widthClass(ir, 2, 1)).toBe('w-[300px]');
  });
  it('absolute: the widest sample', () => {
    const ir = row(boxes([50, 52, 54, 55, 56, 57]), Array(6).fill(1000), { position: six('absolute') });
    expect(widthClass(ir, 2, 2)).toBe('w-[57px]');
  });
  it('a block that fills its block parent, and an inline element, need none', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2] }, { tag: 'p', children: ['x'] }, { tag: 'a', children: ['y'], box: boxes(Array(6).fill(40)) }]);
    expect(widthClass(ir, 1, 0)).toBeNull();
    expect(widthClass(ir, 2, 0)).toBeNull();
  });
});

describe('heightClass', () => {
  it('a fluid image keeps its aspect; a covered one keeps its height', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2] }, { tag: 'img' },
      { tag: 'img', style: { 'object-fit': six('cover') }, box: boxes(Array(6).fill(1000), 320) }]);
    expect(heightClass(ir, 1, 0)).toBe('h-auto');
    expect(heightClass(ir, 2, 0)).toBe('h-[320px]');
  });
  it('an empty box keeps its height; content decides otherwise', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2] }, { tag: 'div' }, { tag: 'div', children: ['x'] }]);
    expect(heightClass(ir, 1, 0)).toBe('h-[100px]');
    expect(heightClass(ir, 2, 0)).toBeNull();
  });
});
```

**Step 2: Run — expect FAIL.** `cd app && npx vitest run src/services/wpImport/__tests__/size.test.ts`

**Step 3: Implement**

```ts
// app/src/services/wpImport/size.ts
/**
 * WordPress import: width/height classes from what the browser drew. We see sizes, not intent, so each range's two
 * samples decide: fills its parent → nothing / w-full; same share of the parent → %; same px → px.
 */
import { valueAt, type WpIr } from './types';

const REPLACED = new Set(['img', 'video', 'iframe', 'svg', 'canvas']);
const near = (a: number, b: number) => Math.abs(a - b) <= 1;
const px = (n: number) => `${Math.round(n * 100) / 100}px`;

export function widthClass(ir: WpIr, i: number, r: number): string | null {
  const n = ir.nodes[i]!;
  const [wl, wh] = [n.box[r * 2][0], n.box[r * 2 + 1][0]];
  const [pl, ph] = [n.pcw[r * 2], n.pcw[r * 2 + 1]];
  const display = valueAt(ir, i, 'display', r);
  if (display === 'none') return null;
  const position = valueAt(ir, i, 'position', r);
  if (position === 'absolute' || position === 'fixed') return `w-[${px(wh)}]`; // shortcut: widest sample; % offsets drift
  const parentDisplay = n.parent >= 0 ? valueAt(ir, n.parent, 'display', r) : 'block';
  if (/grid/.test(parentDisplay)) return null; // the grid track decides
  const replaced = REPLACED.has(n.tag);
  if (!replaced && display.startsWith('inline')) return null; // content decides
  const fills = near(wl, pl) && near(wh, ph);
  const maxW = parseFloat(valueAt(ir, i, 'max-width', r));
  const capped = !Number.isNaN(maxW) && near(wl, Math.min(maxW, pl)) && near(wh, Math.min(maxW, ph));
  if (!replaced && !/flex/.test(parentDisplay) && (fills || capped)) return null; // a block fills / max-width caps it
  if (fills) return 'w-full';
  const [ratioLo, ratioHi] = [(wl / pl) * 100, (wh / ph) * 100];
  if (Number.isFinite(ratioHi) && Math.abs(ratioLo - ratioHi) < 0.5) return `w-[${Math.round(ratioHi * 100) / 100}%]`;
  if (near(wl, wh)) return `w-[${px(wh)}]`;
  return `w-[${px(wh)}]`; // shortcut: no rule explains it, the widest sample wins; fit a calc() if real sites need it
}

export function heightClass(ir: WpIr, i: number, r: number): string | null {
  const n = ir.nodes[i]!;
  const h = n.box[r * 2 + 1][1];
  if (valueAt(ir, i, 'display', r) === 'none') return null;
  const position = valueAt(ir, i, 'position', r);
  if (position === 'absolute' || position === 'fixed') return `h-[${px(h)}]`;
  if (REPLACED.has(n.tag)) {
    const w = widthClass(ir, i, r);
    const fluid = w === null || w === 'w-full' || w.endsWith('%]');
    return n.tag === 'img' && fluid && valueAt(ir, i, 'object-fit', r) === 'fill' ? 'h-auto' : `h-[${px(h)}]`;
  }
  return n.children.length === 0 && h > 0 ? `h-[${px(h)}]` : null; // an empty box (spacer, background) keeps its height
}
```

**Step 4: Run — expect PASS.**

**Step 5: Commit** — `git add app/src/services/wpImport/size.ts app/src/services/wpImport/__tests__/size.test.ts && git commit -m "experiment(wp-import): width and height from the rendered page"`

---

### Task 9: Decode a page — mobile-first classes, wrapper collapse, links, assets (app)

**Files:**
- Create: `app/src/services/wpImport/decode.ts`
- Test: `app/src/services/wpImport/__tests__/decode.test.ts`

**Step 1: Write the failing test**

```ts
// app/src/services/wpImport/__tests__/decode.test.ts
import { describe, it, expect } from 'vitest';
import { decodePage, type OutNode, type DecodeContext } from '../decode';
import type { WpIr } from '../types';
import { makeIr, six } from './fixtures';

const ctx = (ir: WpIr, extra: Partial<DecodeContext> = {}): DecodeContext =>
  ({ assetMap: new Map(), linkMap: new Map(), defaults: ir.defaults, ...extra });
const first = (n: OutNode) => n.children[0] as OutNode;

describe('decodePage', () => {
  it('emits mobile-first: base, then md: only where it changes', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'div', style: { display: six('flex'), 'flex-direction': six('column', 'column', 'row', 'row', 'row', 'row') }, children: ['x'] }]);
    expect(first(decodePage(ir, ctx(ir))).classes).toEqual(['flex', 'flex-col', 'md:flex-row']);
  });

  it('inherited values equal to the parent are not repeated', () => {
    const ir = makeIr([{ tag: 'body', style: { color: six('rgb(34, 34, 34)') }, children: [1] },
      { tag: 'p', style: { color: six('rgb(34, 34, 34)') }, children: ['Hi'] }]);
    const body = decodePage(ir, ctx(ir));
    expect(body.classes).toEqual(['text-[rgb(34,34,34)]']);
    expect(first(body).classes).toEqual([]);
  });

  it('a wrapper that draws and lays out nothing collapses into its child', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'div', children: [2] }, { tag: 'section', parent: 1, children: ['x'] }]);
    expect(first(decodePage(ir, ctx(ir))).tag).toBe('section');
  });

  it('links to captured pages go local, javascript: links lose href, images use the copied asset', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2, 3] },
      { tag: 'a', attrs: { href: 'https://ex.com/about/#team' }, children: ['About'] },
      { tag: 'a', attrs: { href: 'javascript:void(0)' }, children: ['Menu'] },
      { tag: 'img', attrs: { src: 'https://ex.com/a.png', alt: 'A', width: '10' } }]);
    const out = decodePage(ir, ctx(ir, {
      linkMap: new Map([['https://ex.com/about/', '/about/']]),
      assetMap: new Map([['https://ex.com/a.png', '/wp-assets/x.png']]),
    }));
    expect(out.children.map((c) => (c as OutNode).attrs)).toEqual([{ href: '/about/#team' }, {}, { src: '/wp-assets/x.png', alt: 'A' }]);
  });

  it('equal auto margins centre a capped block', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'div', children: ['x'], box: Array.from({ length: 6 }, () => [800, 50] as [number, number]),
      style: { 'margin-left': six('100px'), 'margin-right': six('100px'), 'max-width': six('800px') } }]);
    expect(first(decodePage(ir, ctx(ir))).classes).toEqual(['ml-auto', 'mr-auto', 'max-w-[800px]']);
  });

  it('inline SVG is scrubbed and sized', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'svg', raw: '<svg width="1em" onclick="x()"><script>x()</script><path d="M0"/></svg>', box: Array.from({ length: 6 }, () => [24, 24] as [number, number]) }]);
    expect(first(decodePage(ir, ctx(ir))).raw).toBe('<svg width="24" height="24"><path d="M0"/></svg>');
  });
});
```

**Step 2: Run — expect FAIL.** `cd app && npx vitest run src/services/wpImport/__tests__/decode.test.ts`

**Step 3: Implement**

```ts
// app/src/services/wpImport/decode.ts
/**
 * WordPress import: IR → element tree with classes. Mobile-first: a class goes on at the first range it differs from
 * the default (or parent, for inherited props) and again only where the value changes.
 */
import { classFor } from './classes';
import { heightClass, widthClass } from './size';
import { INHERITED, valueAt, type IrNode, type WpIr } from './types';

export interface OutNode { tag: string; attrs: Record<string, string>; classes: string[]; children: Array<OutNode | string>; raw?: string }
export interface DecodeContext { assetMap: Map<string, string>; linkMap: Map<string, string>; defaults: WpIr['defaults'] }
interface Decl { cls: string; isDefault: boolean }

const KEEP = new Set(('a abbr address article aside b blockquote br button caption cite code dd del details dfn div dl dt em figcaption '
  + 'figure footer form h1 h2 h3 h4 h5 h6 header hr i iframe img input ins kbd label legend li main mark nav ol p picture pre q s '
  + 'section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul video svg body').split(' '));
const DROP = new Set(['source', 'track', 'map', 'area', 'object', 'embed', 'canvas', 'audio']);
const COLLAPSIBLE = new Set(['div', 'span', 'picture']);
const ATTRS = new Set(['href', 'src', 'alt', 'id', 'title', 'target', 'rel', 'type', 'name', 'placeholder', 'value', 'for',
  'aria-label', 'role', 'allow', 'allowfullscreen', 'loading', 'colspan', 'rowspan']);
const CHILD_OF_FLEX = ['flex-grow', 'flex-shrink', 'flex-basis', 'order', 'align-self',
  'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end'];
const OFFSETS = ['top', 'right', 'bottom', 'left', 'z-index'];
const SIDES = ['top', 'right', 'bottom', 'left'];

function decls(ir: WpIr, i: number, r: number, ctx: DecodeContext): Map<string, Decl> {
  const n = ir.nodes[i]!;
  const parentDisplay = n.parent >= 0 ? valueAt(ir, n.parent, 'display', r) : 'block';
  const inFlexOrGrid = /flex|grid/.test(parentDisplay);
  const position = valueAt(ir, i, 'position', r);
  const out = new Map<string, Decl>();
  for (const prop of Object.keys(n.style)) {
    let value = valueAt(ir, i, prop, r);
    let isDefault = INHERITED.has(prop) && n.parent >= 0
      ? value === valueAt(ir, n.parent, prop, r)
      : value === (ctx.defaults[n.tag]?.[prop] ?? '');
    const side = SIDES.find((s) => prop === `border-${s}-color` || prop === `border-${s}-style`);
    if (side && valueAt(ir, i, `border-${side}-width`, r) === '0px') isDefault = true;
    if (OFFSETS.includes(prop) && position === 'static') isDefault = true;
    if (CHILD_OF_FLEX.includes(prop) && !inFlexOrGrid) isDefault = true;
    if (prop === 'background-image') value = value.replace(/url\("?([^")]+)"?\)/g, (m, u) => (ctx.assetMap.has(u) ? `url("${ctx.assetMap.get(u)}")` : m));
    let cls = classFor(prop, value);
    if (prop === 'grid-template-columns' && !isDefault) {
      const tracks = value.split(' ').map(parseFloat);
      if (tracks.length && tracks.every((t) => t > 0)) {
        const min = Math.min(...tracks);
        cls = `grid-cols-[${tracks.map((t) => `${Math.round((t / min) * 100) / 100}fr`).join('_')}]`;
      }
    }
    out.set(prop, { cls, isDefault });
  }
  const [ml, mr] = [valueAt(ir, i, 'margin-left', r), valueAt(ir, i, 'margin-right', r)];
  const [w, pcw] = [n.box[r * 2 + 1][0], n.pcw[r * 2 + 1]];
  if (!inFlexOrGrid && ml === mr && parseFloat(ml) > 0 && Math.abs(parseFloat(ml) * 2 + w - pcw) <= 1) {
    out.set('margin-left', { cls: 'ml-auto', isDefault: false });
    out.set('margin-right', { cls: 'mr-auto', isDefault: false });
  }
  const wc = widthClass(ir, i, r);
  const hc = heightClass(ir, i, r);
  out.set('w', { cls: wc ?? 'w-auto', isDefault: wc === null });
  out.set('h', { cls: hc ?? 'h-auto', isDefault: hc === null });
  return out;
}

function localHref(href: string, linkMap: Map<string, string>): string | null {
  if (/^\s*javascript:/i.test(href)) return null;
  try {
    const url = new URL(href);
    const hash = url.hash;
    url.hash = '';
    const local = linkMap.get(url.href);
    return local ? local + hash : href;
  } catch {
    return href;
  }
}

function cleanAttrs(n: IrNode, ctx: DecodeContext): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(n.attrs)) if (ATTRS.has(k)) out[k] = v;
  if (out.href !== undefined) {
    const href = localHref(out.href, ctx.linkMap);
    if (href === null) delete out.href; else out.href = href;
  }
  if (out.src !== undefined) {
    out.src = ctx.assetMap.get(out.src) ?? out.src;
    if (!/^(https?:|\/|data:image\/)/.test(out.src)) delete out.src;
  }
  return out;
}

// shortcut: regex scrub of inline SVG (scripts, on* handlers); use a real sanitizer before this ships.
const scrubSvg = (svg: string) =>
  svg.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+\s*=\s*"[^"]*"/gi, '').replace(/\son\w+\s*=\s*'[^']*'/gi, '');
// shortcut: the SVG gets its desktop size only; per-range sizes and site CSS on it (fill, margins) are lost.
const sizeSvg = (svg: string, [w, h]: [number, number]) => svg.replace(/^<svg\b[^>]*>/i, (open) =>
  open.replace(/\s(width|height)\s*=\s*"[^"]*"/gi, '').replace(/^<svg/i, `<svg width="${Math.round(w)}" height="${Math.round(h)}"`));

function decodeNode(ir: WpIr, i: number, ctx: DecodeContext): OutNode | null {
  const n = ir.nodes[i];
  if (!n || DROP.has(n.tag)) return null;
  if (n.raw) return { tag: 'svg', attrs: {}, classes: [], children: [], raw: sizeSvg(scrubSvg(n.raw), n.box[n.box.length - 1]) };
  const classes: string[] = [];
  let prev = new Map<string, Decl>();
  ir.ranges.forEach((range, r) => {
    const cur = decls(ir, i, r, ctx);
    const prefix = range.bp === 'base' ? '' : `${range.bp}:`;
    for (const [slot, d] of cur) {
      const before = prev.get(slot);
      if (r === 0 || !before ? !d.isDefault : before.cls !== d.cls) classes.push(prefix + d.cls);
    }
    prev = cur;
  });
  const tag = KEEP.has(n.tag) ? n.tag : 'div';
  const attrs = cleanAttrs(n, ctx);
  const children = n.children.flatMap((c) => (typeof c === 'string' ? [c] : decodeNode(ir, c, ctx) ?? []));
  if (COLLAPSIBLE.has(tag) && classes.length === 0 && Object.keys(attrs).length === 0
    && children.length === 1 && typeof children[0] !== 'string') return children[0];
  return { tag, attrs, classes, children };
}

export function decodePage(ir: WpIr, ctx: DecodeContext): OutNode {
  return decodeNode(ir, 0, ctx)!;
}
```

**Step 4: Run — expect PASS.**

**Step 5: Commit** — `git add app/src/services/wpImport/decode.ts app/src/services/wpImport/__tests__/decode.test.ts && git commit -m "experiment(wp-import): decode the IR into a mobile-first element tree"`

---

### Task 10: Emit the Astro project (app)

**Files:**
- Create: `app/src/services/wpImport/emit.ts`
- Test: `app/src/services/wpImport/__tests__/emit.test.ts`

**Step 1: Write the failing test**

```ts
// app/src/services/wpImport/__tests__/emit.test.ts
import { describe, it, expect } from 'vitest';
import { buildProject, collectAssetUrls, pagePath, renderNode, routeOf } from '../emit';
import { validateAstroFolder } from '@/services/projectImport/createFilesTruthProject';
import { makeIr, six } from './fixtures';

const text = (entries: Array<{ path: string; content: Uint8Array }>, path: string) =>
  new TextDecoder().decode(entries.find((e) => e.path === path)?.content);

describe('paths', () => {
  it.each([
    ['https://ex.com/', 'src/pages/index.astro', '/'],
    ['https://ex.com/about/', 'src/pages/about/index.astro', '/about/'],
    ['https://ex.com/a/b', 'src/pages/a/b/index.astro', '/a/b/'],
    ['https://ex.com/%C3%BCber/', 'src/pages/-ber/index.astro', '/-ber/'],
  ])('%s → %s', (url, file, route) => {
    expect(pagePath(url)).toBe(file);
    expect(routeOf(url)).toBe(route);
  });
});

describe('renderNode', () => {
  it('keeps inline content on one line and escapes Astro-significant text', () => {
    expect(renderNode({ tag: 'p', attrs: {}, classes: ['pt-[8px]'], children: ['a {b} <c> ', { tag: 'strong', attrs: {}, classes: [], children: ['x'] }, '.'] }, 1))
      .toBe('  <p class="pt-[8px]">a &#123;b&#125; &lt;c&gt; <strong>x</strong>.</p>');
  });
  it('puts block children on their own lines; void tags self-close', () => {
    expect(renderNode({ tag: 'div', attrs: {}, classes: [], children: [{ tag: 'img', attrs: { src: '/x.png', alt: '' }, classes: ['w-full'], children: [] }] }, 0))
      .toBe('<div>\n  <img src="/x.png" alt="" class="w-full" />\n</div>');
  });
});

describe('buildProject', () => {
  it('writes an Astro + Tailwind project the importer accepts', () => {
    const home = makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: ['Hello'], style: { 'box-sizing': six('border-box') } }]);
    const about = { ...makeIr([{ tag: 'body', children: [1] }, { tag: 'p', children: ['About'] }]), url: 'https://ex.com/about/' };
    const entries = buildProject(
      [{ url: 'https://ex.com/', ir: home }, { url: 'https://ex.com/about/', ir: about }],
      [{ url: 'https://ex.com/a.png', bytes: new Uint8Array([1]) }, { url: 'https://ex.com/gone.png', bytes: null }],
      { css: '@font-face{}', files: [{ path: 'public/fonts/x.woff2', bytes: new Uint8Array([2]) }, { path: '../evil', bytes: new Uint8Array([3]) }] },
    );
    const paths = entries.map((e) => e.path);
    expect(validateAstroFolder(entries)).toEqual({ ok: true });
    expect(paths).toEqual(expect.arrayContaining(['src/pages/index.astro', 'src/pages/about/index.astro', 'src/layouts/WpPage.astro',
      'src/styles/wp-fonts.css', 'src/styles/wp-base.css', 'public/fonts/x.woff2', 'tailwind.config.mjs']));
    expect(paths.some((p) => p.startsWith('public/wp-assets/') && p.endsWith('.png'))).toBe(true);
    expect(paths).not.toContain('../evil');
    expect(text(entries, 'astro.config.mjs')).toContain('applyBaseStyles: false');
    expect(text(entries, 'src/pages/index.astro')).toContain("import WpPage from '../layouts/WpPage.astro';");
    expect(text(entries, 'src/pages/about/index.astro')).toContain("import WpPage from '../../layouts/WpPage.astro';");
    expect(text(entries, 'src/pages/index.astro')).toContain('<h1>Hello</h1>');
    expect(text(entries, 'src/styles/wp-base.css')).toContain('box-sizing: border-box');
  });

  it('collects background images as assets', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'div', style: { 'background-image': six('url("https://ex.com/bg.jpg")') } }]);
    expect(collectAssetUrls([{ ...ir, assets: ['https://ex.com/a.png', 'data:x'] }])).toEqual(['https://ex.com/a.png', 'https://ex.com/bg.jpg']);
  });
});
```

**Step 2: Run — expect FAIL.** `cd app && npx vitest run src/services/wpImport/__tests__/emit.test.ts`

**Step 3: Implement**

```ts
// app/src/services/wpImport/emit.ts
/**
 * WordPress import: captured pages → the files of an Astro + Tailwind project (the "new project" scaffold, minus its
 * home page, with Tailwind's preflight off — styles were captured against browser defaults).
 */
import { SCAFFOLD_FILES } from '@/services/projectImport/createFilesTruthProject';
import type { ImportEntry } from '@/services/projectImport/processFolder';
import { decodePage, type OutNode } from './decode';
import type { WpIr } from './types';

export interface CapturedPage { url: string; ir: WpIr }
export interface CapturedAsset { url: string; bytes: Uint8Array | null }
export interface CapturedFonts { css: string; files: Array<{ path: string; bytes: Uint8Array }> }

const ASTRO_CONFIG = `import { defineConfig } from 'astro/config';
import tailwind from '@astrojs/tailwind';
import mdx from '@astrojs/mdx';

// WordPress import: styles were captured against browser defaults, so no Tailwind preflight.
export default defineConfig({
  integrations: [tailwind({ applyBaseStyles: false }), mdx()],
});
`;

const LAYOUT = `---
import '../styles/wp-fonts.css';
import '../styles/wp-base.css';
const { title = '', description = '', lang = 'en', meta = [], bodyClass = '' } = Astro.props;
---
<html lang={lang}>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{title}</title>
    {description && <meta name="description" content={description} />}
    {meta.map((m) => <meta property={m.property} content={m.content} />)}
  </head>
  <body class={bodyClass}>
    <slot />
  </body>
</html>
`;

const VOID = new Set(['img', 'br', 'hr', 'input']);
const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');

export function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function assetLocalPath(url: string): string {
  const ext = new URL(url).pathname.match(/\.(png|jpe?g|gif|webp|avif|svg|ico)$/i)?.[0].toLowerCase() ?? '';
  return `/wp-assets/${hash(url)}${ext}`;
}
function segments(url: string): string[] {
  return new URL(url).pathname.split('/').filter(Boolean).map((s) => {
    let decoded = s;
    try { decoded = decodeURIComponent(s); } catch { /* keep it raw */ }
    return decoded.replace(/[^\w-]/g, '-') || 'page';
  });
}
export const routeOf = (url: string) => { const s = segments(url); return s.length ? `/${s.join('/')}/` : '/'; };
export const pagePath = (url: string) => { const s = segments(url); return s.length ? `src/pages/${s.join('/')}/index.astro` : 'src/pages/index.astro'; };

export function collectAssetUrls(irs: WpIr[]): string[] {
  const urls = new Set<string>();
  for (const ir of irs) {
    ir.assets.forEach((u) => urls.add(u));
    for (const n of ir.nodes) for (const v of n?.style['background-image'] ?? []) for (const m of v.matchAll(/url\("?([^")]+)"?\)/g)) urls.add(m[1]);
  }
  return [...urls].filter((u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } });
}

export function renderNode(n: OutNode, depth: number, inline = false): string {
  const pad = inline ? '' : '  '.repeat(depth);
  if (n.raw) return `${pad}<Fragment set:html={${JSON.stringify(n.raw)}} />`;
  const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('')
    + (n.classes.length ? ` class="${escapeAttr(n.classes.join(' '))}"` : '');
  if (VOID.has(n.tag)) return `${pad}<${n.tag}${attrs} />`;
  const flow = inline || n.children.some((c) => typeof c === 'string'); // text inside: no added whitespace
  const inner = n.children.map((c) => (typeof c === 'string' ? escapeText(c) : renderNode(c, depth + 1, flow))).join(flow ? '' : '\n');
  if (!inner) return `${pad}<${n.tag}${attrs}></${n.tag}>`;
  return flow ? `${pad}<${n.tag}${attrs}>${inner}</${n.tag}>` : `${pad}<${n.tag}${attrs}>\n${inner}\n${pad}</${n.tag}>`;
}

function renderPage(ir: WpIr, body: OutNode, path: string): string {
  const up = '../'.repeat(path.split('/').length - 2);
  const props = `title={${JSON.stringify(ir.head.title)}} description={${JSON.stringify(ir.head.description)}} `
    + `lang={${JSON.stringify(ir.head.lang)}} meta={${JSON.stringify(ir.head.meta)}} bodyClass={${JSON.stringify(body.classes.join(' '))}}`;
  const inner = body.children.map((c) => (typeof c === 'string' ? `  ${escapeText(c)}` : renderNode(c, 1))).join('\n');
  return `---\nimport WpPage from '${up}layouts/WpPage.astro';\n---\n<WpPage ${props}>\n${inner}\n</WpPage>\n`;
}

function borderBoxSite(pages: CapturedPage[]): boolean {
  let border = 0;
  let total = 0;
  for (const { ir } of pages) for (const n of ir.nodes) {
    const v = n?.style['box-sizing']?.[1];
    if (v) { total++; if (v === 'border-box') border++; }
  }
  return total > 0 && border / total > 0.5;
}

export function buildProject(pages: CapturedPage[], assets: CapturedAsset[], fonts: CapturedFonts): ImportEntry[] {
  const enc = new TextEncoder();
  const files = new Map<string, Uint8Array>();
  const text = (path: string, body: string) => files.set(path, enc.encode(body));
  for (const [path, body] of Object.entries(SCAFFOLD_FILES)) if (path !== 'src/pages/index.astro') text(path, body);
  text('astro.config.mjs', ASTRO_CONFIG);
  const assetMap = new Map<string, string>();
  for (const a of assets) {
    if (!a.bytes) continue;
    const local = assetLocalPath(a.url);
    assetMap.set(a.url, local);
    files.set(`public${local}`, a.bytes);
  }
  for (const f of fonts.files) if (/^public\/fonts\/[\w.-]+$/.test(f.path)) files.set(f.path, f.bytes);
  text('src/styles/wp-fonts.css', fonts.css);
  const borderBox = borderBoxSite(pages);
  text('src/styles/wp-base.css', borderBox ? '*, ::before, ::after { box-sizing: border-box; }\n' : '');
  text('src/layouts/WpPage.astro', LAYOUT);
  const linkMap = new Map<string, string>();
  for (const p of pages) { linkMap.set(p.url, routeOf(p.url)); linkMap.set(p.ir.url, routeOf(p.url)); }
  for (const p of pages) {
    const path = pagePath(p.url);
    if (files.has(path)) continue; // two URLs that sanitize alike: the first wins
    const defaults = borderBox
      ? Object.fromEntries(Object.entries(p.ir.defaults).map(([tag, d]) => [tag, { ...d, 'box-sizing': 'border-box' }]))
      : p.ir.defaults;
    text(path, renderPage(p.ir, decodePage(p.ir, { assetMap, linkMap, defaults }), path));
  }
  return [...files].map(([path, content]) => ({ path, content }));
}
```

**Step 4: Run — expect PASS.**

**Step 5: Commit** — `git add app/src/services/wpImport/emit.ts app/src/services/wpImport/__tests__/emit.test.ts && git commit -m "experiment(wp-import): emit the Astro project"`

---

### Task 11: Import by URL — orchestrator + modal field (app) and Electron e2e

**Invoke the `design-system` skill before touching the modal** (mandatory for app UI).

**Files:**
- Create: `app/src/services/wpImport/importFromUrl.ts`
- Test: `app/src/services/wpImport/__tests__/importFromUrl.test.ts`
- Modify: `app/src/components/ImportProjectModal.tsx`
- Test: `app/src/components/ImportProjectModal.url.test.tsx`
- Test: `desktop/e2e/wp-import.spec.mjs`

**Step 1: Write the failing orchestrator test**

```ts
// app/src/services/wpImport/__tests__/importFromUrl.test.ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import { importFromUrl, normalizeSiteUrl } from '../importFromUrl';
import { makeIr } from './fixtures';

vi.mock('@/services/projectImport/createFilesTruthProject', async (original) => ({
  ...(await original<typeof import('@/services/projectImport/createFilesTruthProject')>()),
  importFilesTruthProject: vi.fn(async () => ({ projectId: 'browser_w', fileCount: 1, skipped: 0 })),
}));

afterEach(() => { delete (globalThis as { sqDesktop?: unknown }).sqDesktop; });

describe('importFromUrl', () => {
  it('captures every page it can, skips the ones it cannot, then imports', async () => {
    const { importFilesTruthProject } = await import('@/services/projectImport/createFilesTruthProject');
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: {
      discover: vi.fn(async () => ['https://ex.com/', 'https://ex.com/broken/']),
      capture: vi.fn(async (url: string) => {
        if (url.includes('broken')) throw new Error('boom');
        return makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: ['Hi'] }]);
      }),
      assets: vi.fn(async () => []),
      fonts: vi.fn(async () => ({ css: '', files: [] })),
    } };
    const progress = vi.fn();
    await expect(importFromUrl('https://ex.com/', 'Ex', progress)).resolves.toMatchObject({ projectId: 'browser_w' });
    expect(progress.mock.calls).toEqual([[0, 2], [1, 2], [2, 2]]);
    const [entries, name] = vi.mocked(importFilesTruthProject).mock.calls[0];
    expect(name).toBe('Ex');
    expect(entries.map((e) => e.path)).toContain('src/pages/index.astro');
  });

  it('needs the desktop app', async () => {
    await expect(importFromUrl('https://ex.com/', 'Ex')).rejects.toThrow('Website import needs the Starquix desktop app.');
  });

  it('accepts a bare domain', () => {
    expect(normalizeSiteUrl(' ex.com ')).toBe('https://ex.com/');
  });
});
```

Run: `cd app && npx vitest run src/services/wpImport/__tests__/importFromUrl.test.ts` → FAIL.

**Step 2: Implement the orchestrator**

```ts
// app/src/services/wpImport/importFromUrl.ts
/** WordPress import (experiment): live site URL → captured by the desktop app → a files-truth Astro project. */
import { importFilesTruthProject, type FilesTruthImportResult } from '@/services/projectImport/createFilesTruthProject';
import { buildProject, collectAssetUrls, type CapturedAsset, type CapturedFonts, type CapturedPage } from './emit';
import { parseIr, type WpIr } from './types';

export interface DesktopWpImport {
  discover(url: string): Promise<string[]>;
  capture(url: string): Promise<unknown>;
  assets(urls: string[]): Promise<CapturedAsset[]>;
  fonts(sources: WpIr['fontSources']): Promise<CapturedFonts>;
}
export const desktopWpImport = (): DesktopWpImport | null =>
  (globalThis as { sqDesktop?: { wpImport?: DesktopWpImport } }).sqDesktop?.wpImport ?? null;

export function normalizeSiteUrl(input: string): string {
  const t = input.trim();
  return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).href;
}

const MAX_ASSETS = 1500; // the importer caps a project at 2,000 files

export async function importFromUrl(siteUrl: string, name: string,
  onProgress: (done: number, total: number) => void = () => {}): Promise<FilesTruthImportResult> {
  const wp = desktopWpImport();
  if (!wp) throw new Error('Website import needs the Starquix desktop app.');
  const urls = await wp.discover(siteUrl);
  const pages: CapturedPage[] = [];
  for (const [index, url] of urls.entries()) {
    onProgress(index, urls.length);
    try { pages.push({ url, ir: parseIr(await wp.capture(url)) }); } catch (error) { console.warn('[wp-import] page skipped', url, error); }
  }
  onProgress(urls.length, urls.length);
  if (pages.length === 0) throw new Error('No page of this site could be captured.');
  const assets = await wp.assets(collectAssetUrls(pages.map((p) => p.ir)).slice(0, MAX_ASSETS));
  const fonts = await wp.fonts(pages[0].ir.fontSources);
  return importFilesTruthProject(buildProject(pages, assets, fonts), name);
}
```

Run again → PASS. Commit: `git add app/src/services/wpImport/importFromUrl.ts app/src/services/wpImport/__tests__/importFromUrl.test.ts && git commit -m "experiment(wp-import): import a site by URL"`

**Step 3: Write the failing modal test**

```tsx
// app/src/components/ImportProjectModal.url.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ImportProjectModal } from './ImportProjectModal';

vi.mock('@/services/wpImport/importFromUrl', () => ({
  desktopWpImport: () => ({}),
  normalizeSiteUrl: (u: string) => (u.startsWith('http') ? u : `https://${u}/`),
  importFromUrl: vi.fn(async (_u: string, _n: string, progress: (d: number, t: number) => void) => {
    progress(1, 2);
    return { projectId: 'browser_w', fileCount: 1, skipped: 0 };
  }),
}));

describe('ImportProjectModal — website URL (desktop)', () => {
  it('names the project after the host and imports the site', async () => {
    const onImported = vi.fn();
    render(<ImportProjectModal isOpen onClose={() => {}} onImported={onImported} />);
    fireEvent.change(screen.getByLabelText('Website URL'), { target: { value: 'ex.com' } });
    expect((screen.getByLabelText('Project name') as HTMLInputElement).value).toBe('ex.com');
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(onImported).toHaveBeenCalledWith('browser_w'));
  });
});
```

Run: `cd app && npx vitest run src/components/ImportProjectModal.url.test.tsx` → FAIL (no "Website URL" field).

**Step 4: Change `app/src/components/ImportProjectModal.tsx`** (follow the design-system skill; same Row + Field pattern as "Project name")

- Import: `import { desktopWpImport, importFromUrl, normalizeSiteUrl } from '@/services/wpImport/importFromUrl';`
- `type State = 'idle' | 'reading' | 'importing' | 'capturing' | 'error';`
- State: `const [url, setUrl] = useState('');`, `const [progress, setProgress] = useState<[number, number] | null>(null);`, `const autoName = useRef('');`, `const canImportUrl = desktopWpImport() !== null;`
- `reset` also clears `url`, `progress`, `autoName.current`.
- URL handler (fills the name from the host until the user types their own):

```tsx
  const handleUrl = useCallback((value: string) => {
    setUrl(value);
    setError(null);
    try {
      const host = new URL(normalizeSiteUrl(value)).hostname;
      setName((prev) => { if (prev && prev !== autoName.current) return prev; autoName.current = host; return host; });
    } catch { /* still typing */ }
  }, []);
```

- At the top of `handleImport`, before the folder path:

```tsx
    if (url.trim()) {
      if (!name.trim()) return;
      setState('capturing');
      setError(null);
      try {
        const r = await importFromUrl(normalizeSiteUrl(url), name.trim(), (done, total) => setProgress([done, total]));
        reset();
        onImported(r.projectId);
      } catch (err) {
        console.error('[Import] Website failed', err);
        setError({ title: 'Could not import this website', detail: err instanceof Error ? err.message : String(err) });
        setState('error');
      }
      return;
    }
```

  (add `url` to the `useCallback` deps).
- `const busy = state === 'reading' || state === 'importing' || state === 'capturing';`
- Under the Folder row:

```tsx
        {canImportUrl && (
          <div>
            <Row title="Website URL" size="sm" className="px-0" hover={false} />
            <Field type="text" value={url} onChange={handleUrl} aria-label="Website URL" disabled={busy} placeholder="https://example.com" />
          </div>
        )}
```

- Import button: `disabled={(files.length === 0 && !url.trim()) || !name.trim()}`; label adds `state === 'capturing' ? \`Capturing ${progress?.[0] ?? 0}/${progress?.[1] ?? '…'}…\``.

Run both modal test files → PASS (the existing `ImportProjectModal.test.tsx` has no `sqDesktop`, so its field stays hidden and its tests stay as they were).

Commit: `git add app/src/components/ImportProjectModal.tsx app/src/components/ImportProjectModal.url.test.tsx && git commit -m "experiment(wp-import): website URL field in Import project"`

**Step 5: Electron e2e on a WordPress-like site**

```js
// desktop/e2e/wp-import.spec.mjs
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
  .hero { padding: 80px 40px; background: rgb(240, 240, 240); } .hero h1 { font-size: 48px; margin: 0; }
  .wrap { max-width: 1140px; margin: 0 auto; } .row { display: flex; }
  .col-a { width: 40%; } .col-b { width: 60%; position: relative; padding-left: 24px; }
  .badge { position: absolute; top: 8px; right: 8px; padding: 4px 8px; background: rgb(255, 0, 0); color: rgb(255, 255, 255); }
  @media (max-width: 767px) { .row { flex-direction: column; } .col-a, .col-b { width: 100%; } .hero h1 { font-size: 32px; } }
</style></head><body>
<div class="elementor"><div class="e-con"><div class="e-con-inner"><section class="hero"><div class="wrap"><h1>${title}</h1></div></section></div></div></div>
<div class="wrap"><div class="row"><div class="col-a"><img src="/img/pic.png" alt="Pic" style="width:100%;height:auto"></div>
<div class="col-b"><p>Hello <strong>world</strong> and <a href="/about/">about us</a>.</p><span class="badge">New</span></div></div></div>
<script>document.body.dataset.js = '1';</script></body></html>`;

test('W1: a WordPress-like site imports by URL as an Astro project', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-wp-'));
  let origin = '';
  const site = {
    '/': ['text/html', () => html('Fixture hero')],
    '/about/': ['text/html', () => html('About hero')],
    '/wp-sitemap.xml': ['application/xml', () => `<sitemapindex><sitemap><loc>${origin}/wp-sitemap-posts-page-1.xml</loc></sitemap></sitemapindex>`],
    '/wp-sitemap-posts-page-1.xml': ['application/xml', () => `<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/about/</loc></url></urlset>`],
    '/img/pic.png': ['image/png', () => PNG],
  };
  const server = http.createServer((req, res) => {
    const hit = site[new URL(req.url, 'http://x').pathname];
    if (!hit) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': hit[0] });
    res.end(hit[1]());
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

    const dir = path.join(temp, 'projects', id);
    const home = await fs.readFile(path.join(dir, 'src/pages/index.astro'), 'utf8');
    expect(home).toMatch(/<WpPage[^>]*>\s*<section/);           // the three Elementor wrappers collapsed
    expect(home).toContain('text-[32px]');                        // mobile-first heading size…
    expect(home).toContain('md:text-[48px]');                     // …overridden from tablet up
    expect(home).toMatch(/class="[^"]*\bflex-col\b[^"]*\bmd:flex-row\b/);
    expect(home).toContain('md:w-[40%]');
    expect(home).toContain('absolute');
    expect(home).toContain('href="/about/"');
    expect(home).toMatch(/src="\/wp-assets\/[0-9a-f]{8}\.png"/);
    await fs.access(path.join(dir, 'src/pages/about/index.astro'));
    expect(await fs.readFile(path.join(dir, 'astro.config.mjs'), 'utf8')).toContain('applyBaseStyles: false');
  } finally {
    await app?.close();
    server.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
});
```

Run: `cd desktop && npx playwright test e2e/wp-import.spec.mjs` (same prerequisites as the other Electron specs; if runtime deps are missing, `npm run deps` first).

Expected: PASS. If an assertion on classes fails, read the generated `index.astro` from the test output and fix the rule — don't loosen the assertion.

Commit: `git add desktop/e2e/wp-import.spec.mjs && git commit -m "experiment(wp-import): Electron e2e on a WordPress-like site"`

---

### Task 12: Full gate, test build, play log

**Step 1: Simplify pass** — run `/simplify` over the branch diff (`git diff origin/main...HEAD`), apply what holds, re-run the touched tests.

**Step 2: Full gate, compare with the Task 0 baseline**

```bash
(cd app && npm run test:run 2>&1 | tail -15)
(cd desktop && npm test 2>&1 | tail -15)
node scripts/build-snapshot.js --check; echo "snapshot exit $?"
(cd desktop && npx playwright test e2e/wp-import.spec.mjs)
```

Report as "baseline N failing {…} → now N failing {…}". New failures are yours: fix before building.

**Step 3: Test build (unsigned, separate output folder so a running app is untouched)**

```bash
cd desktop
CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist -- --config.directories.output=dist/wp-experiment
codesign --force --deep --sign - dist/wp-experiment/mac-arm64/Starquix.app # the fuse step breaks the unsigned bundle's signature
```

Output: `desktop/dist/wp-experiment/mac-arm64/Starquix.app`. Without the ad-hoc re-sign macOS kills it on launch (exit 137).

**Step 4: Run it isolated from the real Starquix data** (`SQ_USER_DATA` / `SQ_PROJECTS_ROOT`: `desktop/src/main.mjs:30,45`)

```bash
SQ_USER_DATA="$HOME/StarquixWP/user-data" SQ_PROJECTS_ROOT="$HOME/StarquixWP/projects" STARQUIX_MCP_HOME="$HOME/StarquixWP/mcp" \
  "$PWD/dist/wp-experiment/mac-arm64/Starquix.app/Contents/MacOS/Starquix"
```

Smoke check: Import project → Website URL → a small public WordPress site → project opens, pages listed, text editable.

**Step 5: Play log** — create `docs/plans/2026-11-24-wordpress-import-experiment-log.md`:

```markdown
# WordPress import — experiment log

Baseline (Task 0): app … / desktop … / snapshot …
After (Task 12): app … / desktop … / snapshot … / wp-import e2e …

| Site | Builder | Pages | Time | Looks right | Looks off | Editing feels |
|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |

## Findings → follow-ups
-
```

Commit: `git add docs/plans/2026-11-24-wordpress-import-experiment-log.md && git commit -m "experiment(wp-import): play log"`

Then hand the build to the user with the run command above, and fill the log together while trying the agency's real sites.

---

## Known risks to watch while playing

- Hidden `BrowserWindow` + `setContentSize`: should relayout without being shown (verified only by the e2e).
- `executeJavaScriptInIsolatedWorld` result size on big Elementor pages (thousands of nodes × 6 samples): watch memory and time.
- Classes like `md:w-[40%]`: does the editor's design bar read and edit them per breakpoint?
- Bot protection (Cloudflare) can serve a challenge page instead of the site.
- 1024px exactly shows desktop layout (`lg:` = 1024, Elementor desktop starts at 1025).
