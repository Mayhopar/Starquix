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

/** One sample: every numbered node's computed props and box at the current width. */
export function extractStyles(props) {
  const out = [];
  for (const el of document.querySelectorAll('[data-sq-n]')) {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const cw = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    out[+el.getAttribute('data-sq-n')] = { v: props.map(p => cs.getPropertyValue(p)), w: r.width, h: r.height, cw };
  }
  return out;
}

/** The page once: its element tree (numbered for extractStyles), UA defaults, breakpoints, head, font sources. */
export function extractStructure(props) {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'TEMPLATE', 'TITLE', 'BASE', 'HEAD']);
  // The app's ATTRS (app/src/services/wpImport/decode.ts) is the allow-list; this one only limits what is captured.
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
