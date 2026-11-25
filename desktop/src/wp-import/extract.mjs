// Page-side capture for WordPress import. settle(), steady(), extractStructure() and extractStyles() run INSIDE the captured page, in our own
// isolated world (executeJavaScriptInIsolatedWorld): no imports, no closures — everything arrives as arguments.
// Every property the browser computes is captured (extractStructure lists them at run time), except what can't change a
// static page's look — motion, interaction, scrolling, print, SVG-only geometry, custom properties (their uses come
// resolved) — and logical duplicates of physical ones. Two shorthands the browser doesn't list stand in for their longhands.
export const NOT_VISUAL = /^(--|animation|transition|will-change|cursor|pointer-events|user-select|-webkit-user-|caret|scroll-|overscroll|touch-action|speak|-webkit-tap-|view-transition|anchor-|position-anchor|position-try|position-visibility|timeline-|interactivity|interest|reading-|page$|orphans|widows|print-color|-webkit-print|d$|cx$|cy$|r$|rx$|ry$|x$|y$|marker|stop-|flood-|lighting-|fill|stroke|shape-rendering|vector-effect|paint-order|dominant-baseline|alignment-baseline|baseline-shift|text-anchor|buffered-rendering|mask-type|clip-rule|color-interpolation|color-rendering|field-sizing|white-space-collapse$|text-wrap-mode$|-webkit-border-(horizontal|vertical)-spacing$|border-(start|end)-(start|end)-radius$)|(^|-)(block|inline)(-|$)/;
export const SHORTHANDS = ['white-space', 'border-spacing'];
// Values are read as computed (computedStyleMap: `auto`, `40%`, `50% 50%`, translate(-50%)), never resolved against the
// element's box (getComputedStyle turns those into the pixels one page and width happened to produce). Except
// line-height: the typed OM rounds a unitless 1.3333… to 1.33333 and text drifts by sub-pixels; its px value is exact.
export const RESOLVED = ['line-height'];
// The CSS properties that inherit (the specs' "Inherited: yes"), as Chromium names them. Travels in the IR (`inherited`).
export const INHERITED = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variant-ligatures',
  'font-variant-caps', 'font-variant-numeric', 'font-variant-east-asian', 'font-variant-alternates', 'font-variant-position',
  'font-variant-emoji', 'font-feature-settings', 'font-variation-settings', 'font-kerning', 'font-optical-sizing', 'font-palette',
  'font-size-adjust', 'font-synthesis-weight', 'font-synthesis-style', 'font-synthesis-small-caps', 'line-height', 'letter-spacing',
  'word-spacing', 'text-align', 'text-align-last', 'text-indent', 'text-transform', 'text-shadow', 'text-rendering',
  'text-underline-offset', 'text-underline-position', 'text-decoration-skip-ink', 'text-emphasis-color', 'text-emphasis-position',
  'text-emphasis-style', 'text-orientation', 'text-wrap-style', 'text-size-adjust', 'text-spacing-trim', 'text-autospace',
  'white-space', 'word-break', 'overflow-wrap', 'line-break', 'hyphens', 'hyphenate-character', 'hyphenate-limit-chars', 'tab-size',
  'visibility', 'list-style-type', 'list-style-position', 'list-style-image', 'border-collapse', 'border-spacing', 'caption-side',
  'empty-cells', 'direction', 'writing-mode', 'quotes', 'image-rendering', 'image-orientation', 'color-scheme', 'accent-color',
  'forced-color-adjust', 'math-depth', 'math-style', 'math-shift', 'ruby-position', 'ruby-align', 'text-combine-upright',
  '-webkit-font-smoothing', '-webkit-text-fill-color', '-webkit-text-stroke-color', '-webkit-text-stroke-width',
  '-webkit-text-security', '-webkit-locale', '-webkit-rtl-ordering', '-webkit-line-break'];

export async function settle() {
  for (let step = 0, y = 0; step < 40 && y < document.documentElement.scrollHeight; step++, y += innerHeight) {
    scrollTo(0, y);
    await new Promise(r => setTimeout(r, 150));
  }
  scrollTo(0, 0);
  await new Promise(r => setTimeout(r, 150)); // like every step: what reacts to the scroll back reacts now
  const pending = [...document.images].filter(img => !img.complete);
  await Promise.all(pending.map(img => new Promise(r => {
    img.addEventListener('load', r); img.addEventListener('error', r); setTimeout(r, 5000);
  })));
  await document.fonts.ready;
}

/** The page at rest, as a visitor reads it: open modal dialogs (popups, overlays — transient UI, not content) closed, the
 *  scroll lock they leave on <html>/<body> lifted, animations and transitions at their end. Runs before every sample.
 *  Returns what each removed overlay says (its label, heading or text) for the import report. */
export function steady() {
  globalThis.__sqObserver?.disconnect(); // capture.mjs quiet() is done counting DOM changes
  const removed = [];
  for (const d of document.querySelectorAll('dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"]')) {
    const r = d.getBoundingClientRect(); // a closed one (hidden, or parked off-screen like an off-canvas menu) is left alone
    if (!d.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue;
    let overlay = d.matches(':modal') ? d : null; // a dialog in the page's flow is content; one on a fixed layer is an overlay
    for (let e = d; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === 'fixed') overlay = e;
    if (!overlay) continue;
    removed.push((d.getAttribute('aria-label') || d.querySelector('h1, h2, h3, h4')?.innerText || d.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120));
    overlay.remove();
  }
  // Locked = the page can't show its own length: the viewport (html's overflow, else body's) or body clips it, or a root is fixed.
  const html = document.documentElement, body = document.body;
  const clips = v => v === 'hidden' || v === 'clip';
  const locks = () => {
    const h = getComputedStyle(html), b = getComputedStyle(body);
    return (clips(h.overflowY !== 'visible' ? h.overflowY : b.overflowY) && html.scrollHeight > innerHeight)
      + (clips(b.overflowY) && body.scrollHeight > body.clientHeight + 1) + (h.position === 'fixed') + (b.position === 'fixed');
  };
  let n = locks();
  if (n) {
    // The lock is a class or an inline style a script put on a root: drop each one whose removal unlocks, keep the rest.
    const tryDrop = (el, attr, drop) => {
      const before = el.getAttribute(attr);
      drop();
      const m = locks();
      if (m >= n) el.setAttribute(attr, before); else n = m;
    };
    for (const el of [html, body]) {
      for (const c of [...el.classList]) tryDrop(el, 'class', () => el.classList.remove(c));
      for (const p of [...el.style]) tryDrop(el, 'style', () => el.style.removeProperty(p));
    }
    if (n) for (const el of [html, body]) { // locked from elsewhere (an injected sheet, :has()): override it
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed') el.style.setProperty('position', 'static', 'important');
      if (clips(cs.overflowY)) el.style.setProperty('overflow-y', 'visible', 'important');
    }
  }
  for (const a of document.getAnimations()) {
    try { a.finish(); } catch { a.cancel(); } // an endless one (spinner, marquee) can't finish: it rests at its start
  }
  return removed;
}

/** Scroll pins let go — GSAP ScrollTrigger's, the library most pinned sections are built with. A static page has no scroll
 *  timeline: a pinned section sits in its place in the flow, without the scroll room the pin added; animations keep their
 *  state. Runs in the PAGE's world (the library lives there), before every sample: a resize can pin again. */
export function unpin() {
  for (const t of window.ScrollTrigger?.getAll?.() ?? []) {
    if (!t.pin) continue;
    t.pin.setAttribute?.('data-sq-pinned', ''); // for the import report (behavior.mjs collect): worlds share only the DOM
    t.kill(true, true); // revert the pin, keep the animation
  }
}

/** One sample at the current width: every numbered node's box and the props that differ from its UA default
 *  (extractStructure left the props and defaults in this isolated world). */
export function extractStyles(resolved) {
  const { props, keys, defaults, pseudos } = globalThis.__sq;
  const own = new Set(resolved);
  // shortcut: a length exactly the viewport's height reads as 100vh (min-h-screen); a fixed box that tall is misread.
  const vh = `${innerHeight}px`;
  const out = [];
  for (const el of document.querySelectorAll('[data-sq-n]')) {
    const cs = getComputedStyle(el);
    const map = el.computedStyleMap();
    const r = el.getBoundingClientRect();
    const n = +el.getAttribute('data-sq-n');
    const d = defaults[keys[n]];
    const s = {};
    props.forEach((p, k) => {
      let v = own.has(p) ? cs.getPropertyValue(p) : map.get(p)?.toString() ?? cs.getPropertyValue(p);
      if (v === vh && /height/.test(p)) v = '100vh';
      if (v !== d[p]) s[k] = v;
    });
    out[n] = { s, w: r.width, h: r.height };
  }
  // Pseudo-element spans: their host's ::before/::after (no typed OM for pseudo-elements: getComputedStyle).
  for (const [k, host, which] of pseudos) {
    const el = document.querySelector(`[data-sq-n="${host}"]`);
    if (!el) continue;
    const cs = getComputedStyle(el, which);
    const d = defaults[keys[k]];
    const s = {};
    props.forEach((p, j) => { const v = cs.getPropertyValue(p); if (v !== d[p]) s[j] = v; });
    out[k] = { s, w: parseFloat(cs.width) || 0, h: parseFloat(cs.height) || 0 };
  }
  return out;
}

/** The page once: its element tree (numbered for extractStyles), UA defaults, breakpoints, head, font sources. */
export function extractStructure(notVisual, shorthands, inherited, resolved) {
  const hidden = new RegExp(notVisual);
  const props = [...new Set([...getComputedStyle(document.documentElement)].filter(p => !hidden.test(p)).concat(shorthands))];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'TEMPLATE', 'TITLE', 'BASE', 'HEAD']);
  // The app's ATTRS (app/src/services/wpImport/decode.ts) is the allow-list; this one only limits what is captured.
  const ATTRS = ['href', 'src', 'alt', 'id', 'title', 'target', 'rel', 'type', 'name', 'placeholder', 'value', 'for',
    'aria-label', 'role', 'allow', 'allowfullscreen', 'loading', 'colspan', 'rowspan', 'rows', 'cols'];
  const abs = u => { try { return new URL(u, location.href).href; } catch { return u; } };
  const inline = el => !!el && getComputedStyle(el).display.startsWith('inline');
  // Inline content around a whitespace run: visible text or an inline element (comments skipped).
  const inlineAt = (c, dir) => {
    while (c && c.nodeType === Node.COMMENT_NODE) c = c[dir];
    return !!c && (c.nodeType === Node.TEXT_NODE ? c.nodeValue.trim() !== '' : c.nodeType === Node.ELEMENT_NODE && inline(c));
  };
  const nodes = [];
  const assets = new Set();
  // ::before / ::after with a plain string as content (a clearfix's "", an icon glyph, a bullet) become spans: first and
  // last child of their host, styled like any node. counter()/attr()/url() contents are left out (shortcut: add them if
  // real sites need them).
  const pseudos = [];
  const NO_PSEUDO = new Set(['IMG', 'INPUT', 'BR', 'HR', 'VIDEO', 'IFRAME', 'CANVAS', 'SELECT', 'TEXTAREA', 'svg']);
  const cssString = v => {
    const m = /^"((?:[^"\\]|\\.)*)"$/.exec(v);
    return m ? m[1].replace(/\\([0-9a-f]{1,6}) ?|\\(.)/gi, (_s, hex, ch) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : ch)) : null;
  };
  const pseudo = (el, host, which) => {
    const pcs = getComputedStyle(el, which);
    const text = cssString(pcs.content);
    if (text === null || pcs.display === 'none') return null;
    const k = nodes.length;
    nodes.push({ tag: 'span', parent: host, attrs: {}, children: text ? [text] : [] });
    pseudos.push([k, host, which]);
    return k;
  };
  const walk = (el, parent) => {
    const i = nodes.length;
    el.setAttribute('data-sq-n', String(i));
    const node = { tag: el.tagName.toLowerCase(), parent, attrs: {}, children: [] };
    // The UA styles a[href] and input[type=…] apart from a bare tag; their defaults are measured apart too.
    const ua = ['href', 'type'].filter(a => el.hasAttribute(a)).map(a => (a === 'type' ? `[type=${el.getAttribute(a).toLowerCase()}]` : `[${a}]`)).join('');
    if (ua) node.ua = node.tag + ua;
    nodes.push(node);
    for (const a of ATTRS) if (el.hasAttribute(a)) node.attrs[a] = el.getAttribute(a);
    if (node.attrs.href && !node.attrs.href.startsWith('#')) node.attrs.href = abs(node.attrs.href); // '#…' stays this page's anchor
    if (node.tag === 'img') { const src = el.currentSrc || el.src; if (src) { node.attrs.src = src; assets.add(src); } }
    else if (node.attrs.src) node.attrs.src = abs(node.attrs.src);
    if (node.tag === 'svg') { node.raw = el.outerHTML; return i; }
    const before = NO_PSEUDO.has(el.tagName) ? null : pseudo(el, i, '::before');
    if (before !== null) node.children.push(before);
    for (const c of el.childNodes) {
      if (c.nodeType === Node.TEXT_NODE) {
        const keep = !/^(normal|nowrap)$/.test(getComputedStyle(el).whiteSpace); // pre, pre-wrap, pre-line, break-spaces
        // CSS white space only: \s would also eat U+00A0, and a no-break space must stay unbreakable.
        const t = keep ? c.nodeValue : c.nodeValue.replace(/[ \t\n\r\f]+/g, ' ');
        if (keep ? t !== '' : /[^ \t\n\r\f]/.test(t)) node.children.push(t);
        // A whitespace run is a space (a line-break opportunity) inside an inline element (`<a> </a>`) or between
        // inline content; at a block's edges and around blocks it collapses away.
        else if (t && (inline(el) || (inlineAt(c.previousSibling, 'previousSibling') && inlineAt(c.nextSibling, 'nextSibling')))) node.children.push(' ');
      } else if (c.nodeType === Node.ELEMENT_NODE && !SKIP.has(c.tagName)) node.children.push(walk(c, i));
    }
    const after = NO_PSEUDO.has(el.tagName) ? null : pseudo(el, i, '::after');
    if (after !== null) node.children.push(after);
    return i;
  };
  walk(document.body, -1);

  // UA defaults per tag (and a[href], input[type=…]), from a clean same-origin frame. Then uaSets: under a body with
  // another font size, which UA values are font-relative (p margin 1em); under a body with odd inherited values,
  // which inherited props the UA sets on the element itself.
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
  document.documentElement.appendChild(frame);
  const doc = frame.contentDocument;
  const probes = new Map();
  for (const n of nodes) {
    const key = n.ua ?? n.tag;
    if (probes.has(key)) continue;
    const el = doc.createElement(n.tag);
    if (n.ua?.includes('[href]')) el.setAttribute('href', '#');
    const type = n.ua?.match(/\[type=([^\]]*)\]/)?.[1];
    if (type !== undefined) el.setAttribute('type', type);
    doc.body.appendChild(el);
    probes.set(key, el);
  }
  const read = el => {
    const cs = frame.contentWindow.getComputedStyle(el);
    const map = el.computedStyleMap();
    return Object.fromEntries(props.map(p => [p, (!resolved.includes(p) && map.get(p)?.toString()) || cs.getPropertyValue(p)]));
  };
  const defaults = {};
  for (const [key, el] of probes) defaults[key] = read(el);
  const uaSets = {};
  const flag = (key, p) => { (uaSets[key] ??= []).includes(p) || uaSets[key].push(p); };
  // Any inherited prop the UA gives the element a value of its own (table border-spacing 2px, th bold): it differs from
  // the plain body's. The odd body below catches the ones that happen to match it (a black link on a black body).
  const body = read(doc.body);
  for (const [key] of probes) for (const p of inherited) if (defaults[key][p] !== body[p]) flag(key, p);
  doc.body.style.fontSize = '17px';
  for (const [key, el] of probes) {
    const now = read(el);
    for (const p of props) if (!inherited.includes(p) && now[p] !== defaults[key][p]) flag(key, p);
  }
  const ODD = { color: 'rgb(1, 2, 3)', 'font-family': 'sq-odd', 'font-size': '17px', 'font-weight': '300', 'font-style': 'oblique 10deg',
    'line-height': '23px', 'letter-spacing': '1px', 'text-align': 'right', 'text-transform': 'lowercase', 'white-space': 'pre-line',
    'list-style-type': 'square' };
  for (const [p, v] of Object.entries(ODD)) doc.body.style.setProperty(p, v);
  const bodyCs = frame.contentWindow.getComputedStyle(doc.body);
  for (const [key, el] of probes) {
    const cs = frame.contentWindow.getComputedStyle(el);
    for (const p of inherited) if (p in ODD && cs.getPropertyValue(p) !== bodyCs.getPropertyValue(p)) flag(key, p);
  }
  // Props whose UA value is the text colour (currentcolor: borders, outline, decoration, emphasis…): they take the odd colour.
  const followsColor = new Set();
  for (const el of probes.values()) {
    const cs = frame.contentWindow.getComputedStyle(el);
    for (const p of props) if (p !== 'color' && cs.getPropertyValue(p) === ODD.color) followsColor.add(p); // inherited ones too (-webkit-text-fill-color)
  }
  frame.remove();

  // Elementor prints its breakpoints in an inline script (page globals are invisible from an isolated world).
  // None found: captureRanges falls back to Elementor's defaults.
  let mobileMax, tabletMax;
  for (const s of document.scripts) {
    const t = s.textContent || '';
    if (!t.includes('elementorFrontendConfig')) continue;
    const mobile = t.match(/"mobile":\{[^{}]*?"value":(\d+)/), tablet = t.match(/"tablet":\{[^{}]*?"value":(\d+)/);
    const legacy = t.match(/"breakpoints":\{"xs":0,"sm":\d+,"md":(\d+),"lg":(\d+)/);
    if (mobile && tablet) { mobileMax = +mobile[1]; tabletMax = +tablet[1]; }
    else if (legacy) { mobileMax = +legacy[1] - 1; tabletMax = +legacy[2] - 1; }
    break;
  }
  globalThis.__sq = { props, keys: nodes.map(n => n.ua ?? n.tag), defaults, pseudos }; // for extractStyles, same world
  return {
    nodes, props, defaults, uaSets, followsColor: [...followsColor], assets: [...assets], breakpoints: { mobileMax, tabletMax },
    head: {
      title: document.title,
      description: document.querySelector('meta[name="description"]')?.content ?? '',
      lang: document.documentElement.lang || 'en',
      meta: [...document.querySelectorAll('meta[property^="og:"]')].map(m => ({ property: m.getAttribute('property'), content: m.content })),
      // When the page says it was published, every way it says it, in order: Open Graph, schema.org JSON-LD, <time datetime>
      // (the importer takes the first on the day the page shows: they differ in clock — UTC or the site's).
      published: [document.querySelector('meta[property="article:published_time"]')?.content,
        ...[...document.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1]),
        ...[...document.querySelectorAll('time[datetime]')].map(t => t.getAttribute('datetime'))].filter(Boolean),
    },
    fonts: [...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/^["']|["']$/g, '')))],
    sheets: [...document.querySelectorAll('link[rel~="stylesheet"]')].map(l => l.href).filter(h => /^https?:/.test(h)),
    inlineCss: [...document.querySelectorAll('style')].map(s => s.textContent).join('\n'),
  };
}
