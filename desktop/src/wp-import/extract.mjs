// Page-side capture for WordPress import. settle(), steady(), extractStructure() and extractStyles() run INSIDE the captured page, in our own
// isolated world (executeJavaScriptInIsolatedWorld): no imports, no closures — everything arrives as arguments.
// Every property the browser computes is captured (extractStructure lists them at run time), except what can't change a
// static page's look — motion, interaction, scrolling, print, SVG-only geometry (an icon's paint — fill, stroke — is kept:
// site CSS colours inline SVG through it), custom properties (their uses come resolved) — and logical duplicates of physical ones. Two shorthands the browser doesn't list stand in for their longhands.
export const NOT_VISUAL = /^(--|animation|transition|will-change|cursor|pointer-events|user-select|-webkit-user-|caret|scroll-|overscroll|touch-action|speak|-webkit-tap-|view-transition|anchor-|position-anchor|position-try|position-visibility|timeline-|interactivity|interest|reading-|page$|orphans|widows|print-color|-webkit-print|d$|cx$|cy$|r$|rx$|ry$|x$|y$|marker|stop-|flood-|lighting-|shape-rendering|vector-effect|paint-order|dominant-baseline|alignment-baseline|baseline-shift|text-anchor|buffered-rendering|mask-type|clip-rule|color-interpolation|color-rendering|field-sizing|white-space-collapse$|text-wrap-mode$|-webkit-border-(horizontal|vertical)-spacing$|border-(start|end)-(start|end)-radius$)|(^|-)(block|inline)(-|$)/;
export const SHORTHANDS = ['white-space', 'border-spacing'];
// Values are read as computed (computedStyleMap: `auto`, `40%`, `50% 50%`, translate(-50%)), never resolved against the
// element's box (getComputedStyle turns those into the pixels one page and width happened to produce). Except
// line-height, read with care (`value`, in extractStructure): written as a number it stays that number, to its last
// digit — the typed OM's text rounds 1.3333… to 1.33333, and the same height in px lays lines out a 64th of a pixel
// apart from the number (the browser rounds one down and the other to the nearest: 8 px over a long page of
// generatepress.com); written as a length it is its exact px.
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
  '-webkit-text-security', '-webkit-locale', '-webkit-rtl-ordering', '-webkit-line-break',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'stroke-opacity', 'stroke-width'];

export async function settle() {
  // 'instant': under a theme's `scroll-behavior: smooth` a plain scrollTo glides — 150 ms on the page was a quarter of a
  // screen further, and the walk ended a fifth of the way down: what loads when it comes into view (a section's lazy
  // background photo, websitedemos.net) was missing from the copy, most runs.
  const jump = top => { scrollTo({ top, behavior: 'instant' }); return new Promise(r => setTimeout(r, 150)); };
  for (let step = 0, y = 0; step < 40 && y < document.documentElement.scrollHeight; step++, y += innerHeight) await jump(y);
  await jump(0); // like every step: what reacts to the scroll back reacts now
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
  globalThis.__sqObserver?.mo.disconnect(); // capture.mjs quiet() is done counting DOM changes
  globalThis.__sqObserver = null;
  const removed = [];
  for (const d of document.querySelectorAll('dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"]')) {
    const r = d.getBoundingClientRect(); // a closed one (hidden, or parked off-screen like an off-canvas menu) is left alone
    if (!d.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue;
    let overlay = d.matches(':modal') ? d : null; // a dialog in the page's flow is content; one on a fixed layer is an overlay
    for (let e = d; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === 'fixed') overlay = e;
    if (!overlay) continue;
    removed.push((d.getAttribute('aria-label') || d.querySelector('h1, h2, h3, h4')?.innerText || d.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120));
    // Hidden, not taken out: without it the page's own rules would count its siblings anew (`:nth-child`, `:last-child`,
    // `+`) and the page would be sampled in a layout no visitor sees. Hidden at every sample, it isn't in the copy.
    overlay.style.setProperty('display', 'none', 'important');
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
export function extractStyles() {
  const { props, keys, defaults, pseudoStyles, value, adopt } = globalThis.__sq;
  adopt(); // what a script made anew for this width is what it took out (extractStructure)
  const out = [];
  for (const el of document.querySelectorAll('[data-sq-n]')) {
    const cs = getComputedStyle(el);
    const map = el.computedStyleMap();
    const r = el.getBoundingClientRect();
    const n = +el.getAttribute('data-sq-n');
    const d = defaults[keys[n]];
    const s = {};
    props.forEach((p, k) => {
      const v = value(p, cs, map, el);
      if (v !== d[p]) s[k] = v;
    });
    out[n] = { s, w: r.width, h: r.height };
  }
  // Pseudo-element spans: their host's ::before/::after, read like any node (extractStructure pseudoStyles). An origin
  // at the centre of its own box is the default one, not a px pair.
  for (const { k, cs, gone, read } of pseudoStyles()) {
    if (gone) { out[k] = { s: { [props.indexOf('display')]: 'none' }, w: 0, h: 0 }; continue; } // the stylesheet makes none at this width
    const d = defaults[keys[k]];
    const s = {};
    const [w, h] = [parseFloat(cs.width) || 0, parseFloat(cs.height) || 0];
    props.forEach((p, j) => {
      const v = read(p);
      if (p === 'transform-origin' || p === 'perspective-origin') { const [x, y] = v.split(' ').map(parseFloat); if (Math.abs(x - w / 2) < 0.01 && Math.abs(y - h / 2) < 0.01) return; }
      if (v !== d[p]) s[j] = v;
    });
    out[k] = { s, w, h };
  }
  globalThis.__sq.sample = out; // for movedLengths
  return out;
}

/** The pseudo-elements at the window's width now that the tree doesn't have yet (extractStructure latePseudos). */
export function latePseudos() {
  return globalThis.__sq.latePseudos();
}

/** The page's tracks (growth ledger, R) — sliders, told by what they are, not by a library's name: a row of children
 *  wider than the part that clips it (the first part around it whose `overflow-x` isn't `visible`, when that hides:
 *  one that scrolls is no track), which a script moves sideways (an inline `transform`) and which rests with a child
 *  at that window's left edge. → for each, its `row`; its `slides` (the row's children in the flow that have a box, in
 *  one row from left to right); `front`: which of them is at the window's left edge; `fit`: how many the window holds
 *  whole; `period`: after how many slides their content repeats all through the row (their number when it never does)
 *  — the copies a script made for an endless loop. For the looks that follow, in this world: `__sq.rows` (each track's
 *  number, period and slide count), `__sq.rest(track)` (where it rests now, see there) and `__sq.said(slide)`. */
export function tracks() {
  const out = [], rows = [];
  const windowOf = row => {
    let win = row.parentElement;
    while (win && getComputedStyle(win).overflowX === 'visible') win = win.parentElement;
    return win && /^(hidden|clip)$/.test(getComputedStyle(win).overflowX) ? win : null;
  };
  // A row as it stands: its slides and their boxes, its window's own left edge and width (inside its padding), the
  // slide at that edge, how many slides the window holds whole, and how far apart two slides start.
  const look = row => {
    const win = row && windowOf(row);
    if (!win) return null;
    const slides = [...row.children].filter(c => c.offsetWidth > 0 && !/^(absolute|fixed)$/.test(getComputedStyle(c).position));
    const boxes = slides.map(c => c.getBoundingClientRect());
    const cs = getComputedStyle(win), edge = win.getBoundingClientRect().left + win.clientLeft + parseFloat(cs.paddingLeft);
    const room = win.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return { win, slides, boxes, edge, room, step: boxes.length > 1 ? boxes[1].left - boxes[0].left : 0,
      front: boxes.findIndex(b => Math.abs(b.left - edge) <= 1), fit: boxes.filter(b => b.left >= edge - 1 && b.right <= edge + room + 1).length };
  };
  // A slide's content: its markup without what a script marks state with (a copy of a slide is `inert`, has classes
  // and an index of its own) or places it with — of an inline style only what it shows (a background picture).
  const said = slide => slide.outerHTML.replace(/\sstyle="([^"]*)"/g, (_whole, style) => ` ${(style.match(/url\([^)]*\)/g) ?? []).join(' ')}`)
    .replace(/\s(class|id|tabindex|role|inert|hidden|aria-[\w-]+|data-[\w-]+)(="[^"]*")?/g, '');
  for (const row of document.querySelectorAll('[data-sq-n][style*="transform"]')) {
    const now = look(row);
    if (!now || now.slides.length < 2 || now.slides.some(c => !c.hasAttribute('data-sq-n'))) continue;
    const { slides, boxes, edge, room, front, fit } = now;
    if (boxes.some((b, k) => k > 0 && b.left < boxes[k - 1].right - 1)) continue; // not one row, left to right
    if (front < 0 || boxes.at(-1).right - boxes[0].left <= room + 1) continue; // rests elsewhere (R7), or everything shows (R4)
    const says = slides.map(said);
    let period = 1;
    while (period < slides.length && says.some((s, k) => k + period < says.length && s !== says[k + period])) period++;
    const n = +row.getAttribute('data-sq-n');
    rows.push({ n, period, count: slides.length });
    out.push({ row: n, slides: slides.map(c => +c.getAttribute('data-sq-n')), front, period, fit });
  }
  // Where a track rests now. Its row is looked up by number: a script may have made it anew (adopt). `at`: how many
  // slides the row has gone on from its first child (whole steps); `front`: the slide at the window's left edge;
  // `per`: how many slides its script lays the window out for — the window's width in slides when that is a whole
  // number, 0 when the slides have a width of their own (a logo strip holds more of them in a wider window with no
  // script deciding anything).
  globalThis.__sq.rest = t => {
    const row = document.querySelector(`[data-sq-n="${t.n}"]`), now = look(row);
    if (!now || !(now.step > 0)) return { row, at: 0, per: 0 };
    const per = (now.room + now.step - now.boxes[0].width) / now.step;
    return { row, win: now.win, at: Math.round((now.edge - now.boxes[0].left) / now.step), front: now.slides[now.front], per: Math.abs(per - Math.round(per)) < 0.02 ? Math.round(per) : 0 };
  };
  Object.assign(globalThis.__sq, { rows, said });
  return out;
}

/** What the page's scripts have made of it at this width (growth ledger, R19), to tell two widths apart by. `parts`:
 *  per numbered part, its classes, its inline style with the numbers left out (they follow the window) and how many
 *  children it has, as one number; `per`: how many slides each track's script lays its window out for. Not the parts
 *  seen to change by themselves (behavior.mjs watch), nor the inside of a track's window (the slide in front has a
 *  class of its own, whenever that is). */
export function scriptState() {
  const { rows = [], rest, adopt } = globalThis.__sq;
  adopt();
  const restless = globalThis.__sqWatch?.restless() ?? new Set(), live = rows.map(rest);
  const parts = [];
  for (const el of document.querySelectorAll('[data-sq-n]')) {
    if (restless.has(el) || live.some(t => t.win && t.win !== el && t.win.contains(el))) continue;
    const text = `${el.getAttribute('class') ?? ''}|${(el.getAttribute('style') ?? '').replace(/-?\d*\.?\d+/g, '#')}|${el.childElementCount}`;
    let hash = 0;
    for (let k = 0; k < text.length; k++) hash = (hash * 31 + text.charCodeAt(k)) | 0;
    parts[+el.getAttribute('data-sq-n')] = hash;
  }
  return { parts, per: live.map(t => t.per) };
}

/** For each image, the widest file it shows now or names, as [node, address, the file's width]. Names: an attribute of
 *  its own whose name ends in `src` and holds one address (`data-src`, an image CDN's `data-opt-src`) — taken when it
 *  is the same picture, wider: the same shape (not the one a hover or a zoom shows). Every file is loaded once to see
 *  its size. A site may show another file for another window: the copy keeps the widest it saw (capture.mjs).
 *  shortcut: other names a loader may use (`data-orig-file`) aren't asked; add them when a site needs one. */
export async function imageFiles() {
  const known = globalThis.__sq.fileSizes ??= new Map(); // address → its file's [width, height], loading or loaded ([0, 0]: no image)
  const size = src => known.get(src) ?? known.set(src, new Promise(done => {
    const probe = new Image();
    const late = setTimeout(() => { probe.src = ''; done([0, 0]); }, 5000); // dropped: a request in flight keeps the page from rest
    probe.onload = () => { clearTimeout(late); done([probe.naturalWidth, probe.naturalHeight]); };
    probe.onerror = () => { clearTimeout(late); done([0, 0]); };
    probe.src = src;
  })).get(src);
  const address = value => { try { return /^\S+$/.test(value) ? new URL(value, document.baseURI).href : ''; } catch { return ''; } };
  return (await Promise.all([...document.querySelectorAll('img[data-sq-n]')].map(async img => {
    let src = img.currentSrc || img.src;
    if (!/^https?:/.test(src)) return null;
    let [wide, tall] = await size(src);
    for (const a of img.attributes) {
      const named = /.src$/.test(a.name) ? address(a.value) : '';
      if (!/^https?:/.test(named) || named === src) continue;
      const [w, h] = await size(named);
      if (w > wide && Math.abs(w * tall - h * wide) <= 0.02 * h * wide) [src, wide, tall] = [named, w, h];
    }
    return wide > 0 ? [+img.getAttribute('data-sq-n'), src, wide] : null;
  }))).filter(Boolean);
}

/** After the window changed size: the px parts of the last sample's values that moved, as
 *  [node, prop, px now, px in the sample, the part's place among the value's px parts] — what follows the viewport
 *  (vw, vh, a calc or clamp of them, also inside `calc(50% - 600px)`) moves with it; an authored px, %, or auto does not.
 *  A value that became another one altogether (`none` → a length, two parts → three) is no movement. A margin or padding
 *  that is 0 in the sample is looked at too: the sample holds only what differs from the default, and a full-width row's
 *  padding is 0 just where its container meets the window — and grows from there. */
export function movedLengths() {
  const { props, keys, defaults, sample, value, pseudoStyles, adopt } = globalThis.__sq;
  adopt();
  for (const a of document.getAnimations()) { try { a.finish(); } catch { a.cancel(); } } // a resize can start a transition: read where it ends
  const PX = /-?[\d.]+px/g;
  const index = p => props.indexOf(p);
  const OWN = new Set(['transform-origin', 'perspective-origin'].map(index)); // these follow the element's own box, not the window
  const BOX = ['top', 'right', 'bottom', 'left'].flatMap(side => [`margin-${side}`, `padding-${side}`]).map(index).filter(k => k >= 0);
  const out = [];
  const moved = (n, read) => { // one node: its sample against what it says now
    const was = sample[n]?.s;
    if (!was) return;
    const check = (k, before) => {
      if (!before.includes('px') || OWN.has(+k)) return;
      const v = read(props[k]);
      if (v === before) return;
      const then = before.match(PX), now = v.match(PX);
      if (!then || !now || now.length !== then.length || v.replace(PX, '#') !== before.replace(PX, '#')) return;
      then.forEach((px, i) => { if (px !== now[i]) out.push([n, +k, parseFloat(now[i]), parseFloat(px), i]); });
    };
    for (const k in was) check(k, was[k]);
    for (const k of BOX) if (!(k in was)) check(k, defaults[keys[n]][props[k]] ?? '');
  };
  for (const el of document.querySelectorAll('[data-sq-n]')) {
    let cs, map;
    moved(+el.getAttribute('data-sq-n'), p => value(p, cs ??= getComputedStyle(el), map ??= el.computedStyleMap(), el));
  }
  for (const { k, read } of pseudoStyles()) moved(k, read);
  return out;
}

/** The page once: its element tree (numbered for extractStyles), UA defaults, breakpoints, head, font sources. */
/** The style rules that hover (hover.mjs twinRules reads them): each with the preludes of the @-rules around it, its
 *  selector after its parents' (nested rules), its declarations — addresses made whole, the twin lives in another
 *  sheet — and the properties they set. `blocked`: stylesheets this page can't read (another origin's); `fetched`:
 *  their text by address, when the app has fetched it. */
export function hoverRules(fetched = {}) {
  const rules = [], blocked = [];
  const walk = (list, at, chain, base) => {
    for (const rule of list) {
      if (rule.styleSheet) { try { walk(rule.styleSheet.cssRules, at, chain, rule.styleSheet.href ?? base); } catch { blocked.push(rule.styleSheet.href); } continue; } // @import
      if (rule.selectorText === undefined) { if (rule.cssRules) walk(rule.cssRules, [...at, rule.cssText.slice(0, rule.cssText.indexOf('{')).trim()], chain, base); continue; }
      const own = [...chain, rule.selectorText];
      if (rule.style.length && own.some(s => s.includes(':hover'))) {
        rules.push({ at, chain: own, props: [...rule.style],
          decls: rule.style.cssText.replace(/url\((["']?)(.*?)\1\)/g, (m, q, u) => { try { return `url("${new URL(u, base).href}")`; } catch { return m; } }) });
      }
      if (rule.cssRules?.length) walk(rule.cssRules, at, own, base);
    }
  };
  for (const sheet of document.styleSheets) {
    if (sheet.disabled) continue;
    const media = sheet.media.mediaText;
    const at = media && media !== 'all' ? [`@media ${media}`] : [];
    try { walk(sheet.cssRules, at, [], sheet.href ?? document.baseURI); } catch {
      if (fetched[sheet.href] === undefined) { blocked.push(sheet.href); continue; }
      const parsed = new CSSStyleSheet();
      try { parsed.replaceSync(fetched[sheet.href]); walk(parsed.cssRules, at, [], sheet.href); } catch { /* not CSS */ }
    }
  }
  return { rules, blocked };
}

/** Where this page's layout can change (growth ledger, O): the widths its media queries name (`max-width: 1280px` →
 *  1281) — for the queries that hold a rule matching something on the page, its state left out of the match (`a:hover`,
 *  `li::before`): a query for a widget the page doesn't have changes nothing here. `blocked` and `fetched`: as hoverRules. */
export function layoutStarts(fetched = {}) {
  const starts = new Set(), blocked = [];
  const named = text => {
    const out = [];
    for (const [, edge, n, unit] of text.matchAll(/(min|max)-width:\s*([\d.]+)(px|r?em)/g)) {
      const px = n * (unit === 'px' ? 1 : 16);
      out.push(edge === 'max' ? Math.floor(px) + 1 : Math.ceil(px));
    }
    // `(width <= 767px)`: either side may be the last of one layout or the first of the next.
    if (/width\s*[<>]|[<>]=?\s*width/.test(text)) for (const [, n, unit] of text.matchAll(/([\d.]+)(px|r?em)/g)) { const px = Math.floor(n * (unit === 'px' ? 1 : 16)); out.push(px, px + 1); }
    return out;
  };
  const STATE = /::?(?:hover|focus(?:-within|-visible)?|active|visited|checked|before|after|placeholder|selection|first-line|first-letter|marker|-webkit-[\w-]+|-moz-[\w-]+)\b/g;
  const here = selector => { try { return !!document.querySelector(selector.replace(STATE, '')); } catch { return true; } }; // can't tell: counted
  const walk = (list, widths) => {
    for (const rule of list) {
      if (rule.styleSheet) { try { walk(rule.styleSheet.cssRules, [...widths, ...named(rule.media?.mediaText ?? '')]); } catch { blocked.push(rule.styleSheet.href); } continue; } // @import
      if (rule.selectorText === undefined) { if (rule.cssRules) walk(rule.cssRules, rule.media ? [...widths, ...named(rule.media.mediaText)] : widths); continue; }
      if (widths.some(w => !starts.has(w)) && here(rule.selectorText)) widths.forEach(w => starts.add(w));
      if (rule.cssRules?.length) walk(rule.cssRules, widths);
    }
  };
  for (const sheet of document.styleSheets) {
    if (sheet.disabled) continue;
    const widths = named(sheet.media.mediaText);
    try { walk(sheet.cssRules, widths); } catch {
      if (fetched[sheet.href] === undefined) { blocked.push(sheet.href); continue; }
      const parsed = new CSSStyleSheet();
      try { parsed.replaceSync(fetched[sheet.href]); walk(parsed.cssRules, widths); } catch { /* not CSS */ }
    }
  }
  return { starts: [...starts], blocked };
}

/** `table` (hover.mjs twinRules): which numbered parts each twin matches, what it sets, and whose hover it waits for —
 *  worked out once: per part, prop → [the last twin that sets it, the node waited for]. A twin that sets a custom
 *  property, or a property the capture doesn't read (a logical side), may reach any prop: `wide`. */
export function hoverTargets(table) {
  const { props } = globalThis.__sq;
  const index = new Map(props.map((p, k) => [p, k]));
  const parts = new Map();
  table.forEach(twin => {
    let els;
    try { els = document.querySelectorAll(twin.match); } catch { return; }
    const ks = twin.props.map(p => index.get(p));
    for (const el of els) {
      if (!el.hasAttribute('data-sq-n')) continue;
      const by = (twin.by === null ? el : el.parentElement?.closest(twin.by))?.getAttribute('data-sq-n');
      if (by === null || by === undefined) continue; // waits for something that isn't in the copy
      const mine = parts.get(el) ?? parts.set(el, { by: new Map(), wide: null }).get(el);
      for (const k of ks) if (k === undefined) mine.wide = +by; else mine.by.set(k, +by);
    }
  });
  globalThis.__sq.hover = parts;
  return parts.size;
}

/** With the twins applied (capture.mjs): what differs from the last sample on the parts they match, as
 *  [node, prop, value, the node whose hover it waits for] — and each such part's transition. */
export function hoverLooks() {
  const { props, keys, defaults, sample, hover, value } = globalThis.__sq;
  void document.body.offsetWidth; // the twins take effect…
  for (const a of document.getAnimations()) { try { a.finish(); } catch { a.cancel(); } } // …and a transition is read where it ends
  const looks = [], transitions = [];
  for (const [el, mine] of hover) {
    const n = +el.getAttribute('data-sq-n');
    const was = sample[n]?.s;
    if (!was || !el.isConnected) continue;
    const d = defaults[keys[n]];
    const cs = getComputedStyle(el), map = el.computedStyleMap();
    let any = false;
    for (const k of (mine.wide === null ? mine.by.keys() : props.keys())) {
      const p = props[k];
      const v = value(p, cs, map, el);
      if (v === (was[k] ?? d[p])) continue;
      looks.push([n, k, v, mine.by.get(k) ?? mine.wide]);
      any = true;
    }
    if (any) transitions.push([n, cs.transition]);
  }
  return { looks, transitions };
}

export function extractStructure(notVisual, shorthands, inherited, resolved) {
  const hidden = new RegExp(notVisual);
  const props = [...new Set([...getComputedStyle(document.documentElement)].filter(p => !hidden.test(p)).concat(shorthands))];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'TEMPLATE', 'TITLE', 'BASE', 'HEAD']);
  const abs = u => { try { return new URL(u, location.href).href; } catch { return u; } };
  const inline = el => !!el && getComputedStyle(el).display.startsWith('inline');
  // Inline content around a whitespace run: visible text or an inline element (comments skipped).
  const inlineAt = (c, dir) => {
    while (c && c.nodeType === Node.COMMENT_NODE) c = c[dir];
    return !!c && (c.nodeType === Node.TEXT_NODE ? c.nodeValue.trim() !== '' : c.nodeType === Node.ELEMENT_NODE && inline(c));
  };
  const nodes = [];
  const assets = new Set(); // one file per image (the one shown now), videos, audio, posters
  const sizes = new Set(); // the other files a srcset lists
  // A srcset's candidates as [absolute URL, descriptor]: a URL is a run of non-spaces (it may hold commas: a CDN's
  // `/f=auto,w=400/x.png`); a comma ends a candidate only before a space or the end.
  const candidates = srcset => [...srcset.matchAll(/\s*(\S*[^\s,])(?:\s+([^,\s][^,]*?))?\s*(?:,|$)/g)].map(m => [abs(m[1]), m[2] ?? '']);
  // ::before / ::after with a plain string as content (a clearfix's "", an icon glyph, a bullet) become spans: first and
  // last child of their host, styled like any node. counter()/attr()/url() contents are left out (shortcut: add them if
  // real sites need them).
  const pseudos = [];
  const NO_PSEUDO = new Set(['IMG', 'INPUT', 'BR', 'HR', 'VIDEO', 'IFRAME', 'CANVAS', 'SELECT', 'TEXTAREA', 'svg']);
  const cssString = v => {
    const m = /^"((?:[^"\\]|\\.)*)"$/.exec(v);
    return m ? m[1].replace(/\\([0-9a-f]{1,6}) ?|\\(.)/gi, (_s, hex, ch) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : ch)) : null;
  };
  /** What a pseudo-element says, when it is there (it has a box): a plain string (`text`), or one picture (`image`:
   *  `content: url(…)` — the span stays empty and the address travels as its `content`, the app makes it the span's
   *  own ::before); else null. */
  const pseudoSays = (el, which) => {
    const pcs = getComputedStyle(el, which);
    if (pcs.display === 'none') return null;
    const image = /^url\("([^"]+)"\)$/.exec(pcs.content)?.[1];
    const text = image ? '' : cssString(pcs.content);
    return text === null ? null : { text, image };
  };
  const pseudo = (el, host, which) => {
    const says = pseudoSays(el, which);
    if (!says) return null;
    const { text } = says;
    if (says.image) assets.add(says.image);
    const k = nodes.length;
    nodes.push({ tag: 'span', parent: host, attrs: {}, children: text ? [text] : [] });
    pseudos.push([k, host, which]);
    return k;
  };
  // What an element is, to know it again when a script makes it anew (adopt): its tag, what it points at, how much is in it.
  const signs = [];
  const sign = el => `${el.tagName}|${el.getAttribute('src') ?? el.getAttribute('href') ?? ''}|${el.childElementCount}|${el.textContent.length}|${el.textContent.slice(0, 40)}`;
  const walk = (el, parent) => {
    const i = nodes.length;
    el.setAttribute('data-sq-n', String(i));
    signs[i] = sign(el);
    const node = { tag: el.tagName.toLowerCase(), parent, attrs: {}, children: [] };
    // The UA styles a[href] and input[type=…] apart from a bare tag; their defaults are measured apart too.
    const ua = ['href', 'type'].filter(a => el.hasAttribute(a)).map(a => (a === 'type' ? `[type=${el.getAttribute(a).toLowerCase()}]` : `[${a}]`)).join('');
    if (ua) node.ua = node.tag + ua;
    nodes.push(node);
    // Every attribute travels except what the copy never carries as one (class and style arrive as sampled styles; data-*
    // and on* belong to the page's scripts); the app's ATTRS (app/src/services/wpImport/decode.ts) is the one allow-list.
    // State is taken as it is now, not as the markup declared it: a box a script ticked is ticked.
    for (const a of el.attributes) if (!/^(class$|style$|data-|on)/i.test(a.name) && (a.value.length <= 4096 || /^(src|href|srcset|poster)$/.test(a.name))) node.attrs[a.name] = a.value;
    for (const state of ['checked', 'selected', 'muted']) if (typeof el[state] === 'boolean') { if (el[state]) node.attrs[state] = ''; else delete node.attrs[state]; }
    if (node.attrs.href && !node.attrs.href.startsWith('#')) node.attrs.href = abs(node.attrs.href); // '#…' stays this page's anchor
    if (node.tag === 'img') { const src = el.currentSrc || el.src; if (src) { node.attrs.src = src; assets.add(src); } }
    else if (node.attrs.src) node.attrs.src = abs(node.attrs.src);
    if (el.hasAttribute('srcset')) { // written back as `url descriptor, …` (the app's decode.ts splits it so)
      const list = candidates(el.getAttribute('srcset'));
      node.attrs.srcset = list.map(([url, descriptor]) => (descriptor ? `${url} ${descriptor}` : url)).join(', ');
      list.forEach(([url]) => sizes.add(url));
    }
    if (node.tag === 'video' || node.tag === 'audio') {
      if (node.attrs.src) assets.add(node.attrs.src);
      if (node.attrs.poster) { node.attrs.poster = abs(node.attrs.poster); assets.add(node.attrs.poster); }
      // Playback as observed, not as declared: a video a script started is a video that starts by itself.
      if (!el.paused) node.attrs.autoplay = '';
    }
    if (node.tag === 'source' && node.attrs.src && /^(VIDEO|AUDIO)$/.test(el.parentElement.tagName)) assets.add(node.attrs.src);
    if (node.tag === 'svg') {
      // The <svg> is a node like any other (its styles are sampled); only its inside travels as markup. What a <use>
      // points at elsewhere in the page (a hidden sprite's <symbol>) comes along in <defs>.
      // shortcut: a sprite in another file (`<use href="/sprite.svg#id">`) is not inlined: that icon stays blank.
      const ids = [...el.querySelectorAll('use')].map(u => u.getAttribute('href') ?? u.getAttribute('xlink:href') ?? '').filter(h => h.startsWith('#'));
      const defs = [...new Set(ids)].map(h => document.getElementById(h.slice(1))).filter(t => t && !el.contains(t))
        .map(t => t.outerHTML.replace(/ data-sq-n="\d+"/g, '')).join('');
      node.raw = (defs ? `<defs>${defs}</defs>` : '') + el.innerHTML;
      return i;
    }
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
  for (const n of [...nodes, { tag: 'span' }]) { // a span always: a pseudo-element may turn up at another width (latePseudos)
    const key = n.ua ?? n.tag;
    if (probes.has(key)) continue;
    // A real <svg> (its namespace): the UA clips it (overflow: hidden) — a default, not a class on every icon.
    const el = n.tag === 'svg' ? doc.createElementNS('http://www.w3.org/2000/svg', 'svg') : doc.createElement(n.tag);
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

  // For the samples that follow, in this same world. `value`: a prop as computed (see RESOLVED for the ones read resolved).
  const own = new Set(resolved);
  // A line as high as the element lays one out, in 64ths of a px (what layout counts in): one line of its own type,
  // looked at inside it for a moment. undefined where it can't hold one (an image).
  const lineOf = el => {
    const probe = document.createElement('span');
    probe.style.cssText = 'display:block;position:absolute;visibility:hidden;margin:0;border:0;padding:0;font:inherit;white-space:nowrap';
    probe.textContent = 'x';
    try { el.append(probe); } catch { return undefined; }
    const high = probe.getBoundingClientRect().height;
    probe.remove();
    return high > 0 ? Math.floor(high * 64 + 1e-6) : undefined;
  };
  const lines = new WeakMap(); // element → the number its line height is, for what the browser told of it
  const value = (p, cs, map, el) => {
    const typed = map.get(p);
    if (!own.has(p)) return typed?.toString() ?? cs.getPropertyValue(p);
    if (typed?.unit !== 'number') return cs.getPropertyValue(p);
    // A number, in the six digits a site build keeps of one (its CSS minifier writes `1.3333333` as `1.33333`): the one
    // that lays a line out as high as the page does, to the 64th of a px. Mostly that is the number itself (`1.65`).
    // But the browser tells one number for two it lays out differently: `1.3333333` as a stylesheet wrote it comes to
    // 19.984 px on 15 px of type, `calc(2 / 1.5)` to 32 px on 24 (Tailwind 4 writes its line heights so) — where
    // `1.33333` would make 31.984 and every line below sit a 64th lower. Where the number told and the height
    // computed disagree, the element's own line says which; a child with the same number and type size as its parent
    // is the same.
    const six = v => Number(v.toPrecision(6)), told = six(typed.value);
    const px = parseFloat(cs.getPropertyValue(p)), size = parseFloat(cs.fontSize);
    if (!(px > 0 && size > 0 && told > 0)) return String(told);
    const key = `${typed.value} ${size}`, above = el && lines.get(el.parentElement);
    if (above?.key === key) { lines.set(el, above); return above.number; }
    const lays = number => Math.floor(Math.fround(Math.fround(number) * size) * 64 + 1e-6); // as a written number lays out
    let high = lays(typed.value);
    if (high !== Math.floor(px * 64 + 1e-6)) high = (el && lineOf(el)) ?? high;
    const digit = 10 ** (Math.floor(Math.log10(told)) - 5); // one in its sixth digit
    const number = String([told, six(told + digit), six(told - digit)].find(v => lays(v) === high) ?? told);
    if (el) lines.set(el, { key, number });
    return number;
  };
  // A pseudo-element has no typed OM, and getComputedStyle says its box — size, insets, margins, paddings, grid tracks —
  // as the px it came to, `auto` and `100%` alike: a hero's overlay (`inset: 0`) or a section's backdrop (`width: 100%`)
  // would be copied 375 px wide and cover part of it between samples. Without a box it says what computedStyleMap says
  // for an element: the page's own value, variables and rem worked out, whatever sheet or layer it came from.
  // `pseudoStyles()`: for each pseudo-element in the copy its node, its style and `read(prop)` — the box read while it
  // was `display: none`, the rest as it stands (without a box a transform reads `none`). A page whose own
  // `display … !important` outweighs ours keeps the px.
  const BOX = props.filter(p => /^(width|height|(margin-|padding-)?(top|right|bottom|left)|grid-template-(columns|rows))$/.test(p));
  const pseudoStyles = () => {
    const live = pseudos.map(([k, host, which]) => ({ k, host, which, el: document.querySelector(`[data-sq-n="${host}"]`) })).filter(x => x.el);
    if (!live.length) return [];
    const sheet = document.createElement('style');
    sheet.textContent = live.map(x => `${`[data-sq-n="${x.host}"]`.repeat(5)}${x.which} { display: none !important; }`).join('\n');
    document.head.appendChild(sheet);
    const bare = live.map(x => { const cs = getComputedStyle(x.el, x.which); return Object.fromEntries(BOX.map(p => [p, cs.getPropertyValue(p)])); });
    sheet.remove();
    for (const a of document.getAnimations()) { try { a.finish(); } catch { a.cancel(); } } // a box that comes back starts its animation again: read where it ends
    return live.map(({ k, which, el }, at) => { const cs = getComputedStyle(el, which); return { k, cs, gone: !pseudoSays(el, which), read: p => bare[at][p] ?? cs.getPropertyValue(p) }; });
  };
  // A pseudo-element a stylesheet makes only from or up to some width isn't there when the tree is read (themeisle.com:
  // a card's dark overlay below 960 px). `latePseudos()`: the ones at the window's width now that the tree lacks — each
  // numbered on, as [node, host, which, text, its picture's address or ''].
  const keys = nodes.map(n => n.ua ?? n.tag);
  const latePseudos = () => {
    const have = new Set(pseudos.map(([, host, which]) => host + which));
    const found = [];
    for (const el of document.querySelectorAll('[data-sq-n]')) {
      if (NO_PSEUDO.has(el.tagName)) continue;
      const host = +el.getAttribute('data-sq-n');
      for (const which of ['::before', '::after']) {
        const says = have.has(host + which) ? null : pseudoSays(el, which);
        if (!says) continue;
        found.push([keys.length, host, which, says.text, says.image ?? '']);
        pseudos.push([keys.length, host, which]);
        keys.push('span');
      }
    }
    return found;
  };
  // A script may make parts of the page anew when the window changes (a slider renders its dots again at every
  // resize; its copies of the slides at every breakpoint of its own): the new elements have no number, the numbered
  // ones are gone — and the part was missing from the copy (the Astra demo's sliders had no dots). `adopt()`: an
  // element without a number that is what a gone child of the same parent was (same tag, same address, as much in it)
  // is that child, and so on down. Every reader that goes by number starts with it.
  const adopt = () => {
    const here = new Set([...document.querySelectorAll('[data-sq-n]')].map(el => +el.getAttribute('data-sq-n')));
    const into = (el, n) => {
      const fresh = [...el.children].filter(c => !c.hasAttribute('data-sq-n') && !SKIP.has(c.tagName));
      const gone = fresh.length ? nodes[n].children.filter(c => typeof c === 'number' && !here.has(c)) : [];
      for (const c of fresh) {
        const its = sign(c), k = gone.findIndex(g => signs[g] === its);
        if (k < 0) continue;
        const [g] = gone.splice(k, 1);
        c.setAttribute('data-sq-n', String(g));
        here.add(g);
        into(c, g);
      }
    };
    for (const el of document.querySelectorAll('[data-sq-n]')) into(el, +el.getAttribute('data-sq-n'));
  };
  globalThis.__sq = { props, keys, defaults, value, pseudoStyles, latePseudos, adopt };
  const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent);
  const icons = [...document.querySelectorAll('link[rel~="icon" i], link[rel="apple-touch-icon" i]')].filter(l => /^https?:/.test(l.href)).slice(0, 8)
    .map(l => ({ rel: l.rel.toLowerCase(), href: l.href, sizes: l.getAttribute('sizes') ?? '', type: l.type }));
  // What the page says of itself to search engines and share cards: `property` metas (og:*, article:*) and twitter:* names
  // as written (an image address made absolute), robots, canonical, icons, structured data, other languages.
  const meta = [...document.querySelectorAll('meta[property][content], meta[name^="twitter:"][content]')].slice(0, 80).map(m => {
    const key = m.hasAttribute('property') ? 'property' : 'name', id = m.getAttribute(key);
    return { [key]: id, content: /^(og|twitter):image$/.test(id) ? abs(m.content) : m.content };
  });
  return {
    nodes, props, defaults, uaSets, followsColor: [...followsColor], assets: [...assets], assetSizes: [...sizes],
    head: {
      title: document.title,
      description: document.querySelector('meta[name="description"]')?.content ?? '',
      lang: document.documentElement.lang || 'en',
      meta, icons,
      robots: document.querySelector('meta[name="robots" i]')?.content ?? '',
      canonical: document.querySelector('link[rel="canonical" i]')?.href ?? '',
      jsonLd: jsonLd.filter(t => t.length < 100_000).slice(0, 8),
      // Not copied, but said in the report: where its scripts come from (analytics, chat), and its other languages.
      scripts: [...new Set([...document.scripts].flatMap(s => { try { return s.src ? [new URL(s.src).host] : []; } catch { return []; } }))].slice(0, 40),
      alternates: [...new Set([...document.querySelectorAll('link[rel="alternate" i][hreflang]')].map(l => l.hreflang))].slice(0, 40),
      // When the page says it was published, every way it says it, in order: Open Graph, schema.org JSON-LD, <time datetime>
      // (the importer takes the first on the day the page shows: they differ in clock — UTC or the site's).
      published: [document.querySelector('meta[property="article:published_time"]')?.content,
        ...jsonLd.map(t => t.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1]),
        ...[...document.querySelectorAll('time[datetime]')].map(t => t.getAttribute('datetime'))].filter(Boolean),
    },
    fonts: [...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/^["']|["']$/g, '')))],
    sheets: [...document.querySelectorAll('link[rel~="stylesheet"]')].map(l => l.href).filter(h => /^https?:/.test(h)),
    inlineCss: [...document.querySelectorAll('style')].map(s => s.textContent).join('\n'),
  };
}
