// Page-side capture for WordPress import. settle() and extractPage() run INSIDE the captured page, in our own
// isolated world (executeJavaScriptInIsolatedWorld): no imports, no closures — everything arrives as arguments.
export const PROPS = [
  'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'box-sizing',
  'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'align-self', 'align-content',
  'flex-grow', 'flex-shrink', 'flex-basis', 'order', 'row-gap', 'column-gap',
  'grid-template-columns', 'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end',
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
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
  // Small type and rendering details that still move text: one tabular-nums column re-wrapped a title on eidel.io.
  'font-variant-numeric', 'font-feature-settings', 'font-stretch', 'word-spacing', 'text-indent', 'text-shadow', 'text-rendering',
  '-webkit-font-smoothing', 'overflow-wrap', 'word-break', 'hyphens', 'list-style-position', 'text-underline-offset',
  'text-decoration-color', 'text-decoration-style', 'text-decoration-thickness', 'text-overflow', 'vertical-align',
  'grid-template-rows', 'justify-items', 'justify-self', 'aspect-ratio', 'filter', 'backdrop-filter', 'mix-blend-mode',
  'background-clip', 'transform-origin',
];
// Read as authored (computed, not used values: `auto`, `40%`, `64px`) via computedStyleMap, so the copy keeps the
// layout's intent instead of the pixels one width happened to produce.
// getComputedStyle resolves these to used px (CSSOM's resolved-value special cases). Not line-height: the typed OM
// rounds a unitless 1.3333… to 1.33333, and text drifts by sub-pixels; its px value is exact at each breakpoint.
export const AUTHORED = ['width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'top', 'right', 'bottom', 'left', 'flex-basis', 'grid-template-columns',
  'grid-template-rows', 'transform-origin'];
// Keep in sync with INHERITED in app/src/services/wpImport/types.ts.
export const INHERITED = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
  'text-align', 'text-transform', 'white-space', 'visibility', 'list-style-type', 'font-variant-numeric', 'font-feature-settings',
  'font-stretch', 'word-spacing', 'text-indent', 'text-shadow', 'text-rendering', '-webkit-font-smoothing', 'overflow-wrap',
  'word-break', 'hyphens', 'list-style-position', 'text-underline-offset'];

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

/** One sample: every numbered node's computed props and box at the current width. */
export function extractStyles(props, authored) {
  const own = new Set(authored);
  // shortcut: a length exactly the viewport's height reads as 100vh (min-h-screen); a fixed box that tall is misread.
  const vh = `${innerHeight}px`;
  const out = [];
  for (const el of document.querySelectorAll('[data-sq-n]')) {
    const cs = getComputedStyle(el);
    const map = el.computedStyleMap();
    const r = el.getBoundingClientRect();
    out[+el.getAttribute('data-sq-n')] = {
      v: props.map(p => {
        if (!own.has(p)) return cs.getPropertyValue(p);
        const v = map.get(p)?.toString() ?? cs.getPropertyValue(p);
        return v === vh && /height/.test(p) ? '100vh' : v;
      }),
      w: r.width, h: r.height,
    };
  }
  return out;
}

/** The page once: its element tree (numbered for extractStyles), UA defaults, breakpoints, head, font sources. */
export function extractStructure(props, inherited, authored) {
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
    return Object.fromEntries(props.map(p => [p, (authored.includes(p) && map.get(p)?.toString()) || cs.getPropertyValue(p)]));
  };
  const defaults = {};
  for (const [key, el] of probes) defaults[key] = read(el);
  const uaSets = {};
  const flag = (key, p) => { (uaSets[key] ??= []).includes(p) || uaSets[key].push(p); };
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
  return {
    nodes, defaults, uaSets, assets: [...assets], breakpoints: { mobileMax, tabletMax },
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
