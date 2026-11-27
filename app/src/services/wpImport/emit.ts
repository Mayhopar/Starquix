/**
 * WordPress import: captured pages → the files of an Astro + Tailwind project (the "new project" scaffold, minus its
 * home page, with Tailwind's preflight off — styles were captured against browser defaults).
 */
import { SCAFFOLD_FILES } from '@/services/projectImport/createFilesTruthProject';
import type { ImportEntry } from '@/services/projectImport/processFolder';
import { escapeHtml } from '@/utils/escapeHtml';
import { VOID_ELEMENTS } from '@/utils/staticMarkup';
import { escapeAstroBraces } from '../../../../preview-template/src/plugins/sq-prop-fallback.js';
import { SQ_BLOCK_CONTAINERS } from '@/core/variables/cssGenerator';
import { decodePage, type DecodeContext, type OutNode } from './decode';
import { splitSite, type Site } from './site';
import { bindSlots, buildCollections } from './collections';
import type { WpComment, WpRecord } from './siteContent';
import { extractComponents } from './components';
import { RAW_CLASS, rawCss } from './classes';
import { siteScreens, type Starts } from './screens';
import { headTags, pageSeo, seoAttrs, siteHead, SEO_NAMES, SEO_PROPS, type SiteHead } from './head';
import { editStructuredData, normalizeJsonLd, SeoEditError } from '@/store/seo/headSeo';
import { robotsTxt, setPackageDep, setSiteAddress, setSitemap, sitemapUrlOf, SITEMAP_PKG, SITEMAP_RANGE } from '@/store/seo/siteConfig';
import type { Loss } from './report';
import type { WpIr } from './types';

export interface CapturedPage { url: string; /** Its sitemap type, when the sitemap said (discover.mjs). */ type?: string | null; ir: WpIr }
/** `why`: no bytes because the file is over the size limit (`large`) or past the project's file limit (`cap`); else the download failed. */
export interface CapturedAsset { url: string; bytes: Uint8Array | null; why?: string }
export interface CapturedFonts { css: string; files: Array<{ path: string; bytes: Uint8Array }> }

// Preflight off the way normalizeForEditorial and the canvas do it. Not `applyBaseStyles: false`: that drops the
// injected @tailwind directives, so a built site would ship no utilities at all (the canvas hides it: live Tailwind).
// Markdown renders the captured text as it was: no Shiki restyling of <pre>, no smart quotes, no autolinked URLs.
function literalMarkdown(config: string): string {
  const out = config.replace('  integrations:', '  markdown: { syntaxHighlight: false, smartypants: false, gfm: false },\n  integrations:');
  if (out === config) throw new Error('wpImport: the scaffold astro.config.mjs changed shape');
  return out;
}

/** The scaffold's Tailwind config for a copy: no preflight, and the project's breakpoints — where the site's own
 *  layouts start (screens.ts), so `md:` in the copy switches where the site does, not at the editor's 768. */
function tailwindConfig(config: string, starts: Starts): string {
  const screens = Object.entries(starts).map(([bp, px]) => `${/^\d/.test(bp) ? `'${bp}'` : bp}: '${px}px'`).join(', ');
  const out = config.replace('  theme: {', `  corePlugins: { preflight: false }, // styles were captured against browser defaults\n  // \`screens\`: where this site's own layouts start.\n  theme: { screens: { ${screens} },`);
  if (out === config) throw new Error('wpImport: the scaffold tailwind.config.mjs changed shape');
  return out;
}

const usesActive = (nodes: Array<OutNode | string>): boolean =>
  nodes.some((n) => typeof n !== 'string' && (!!n.expr?.class || usesActive(n.children)));
const el = (tag: string, expr?: Record<string, string>): OutNode => ({ tag, attrs: {}, classes: [], children: [], ...(expr ? { expr } : {}) });

const LAYOUT = 'src/layouts/SiteLayout.astro';
/** The copy's one script (growth ledger, L), in the layout of a site that has a control the import measured. */
const TOGGLES = `    <script>
      // Menus, FAQs, tabs — measured by the import. A click on a control sets its group's data-sq-open; the classes that
      // wait for that state show the rest. data-sq-toggle closes on a second click or Escape; data-sq-pick stays.
      const read = (control) => {
        const [group, id = ''] = (control.dataset.sqToggle ?? control.dataset.sqPick).split(' ');
        return { scope: control.closest('[class~="group/' + group + '"]'), id };
      };
      const set = (scope, id) => {
        if (id) scope.dataset.sqOpen = id; else delete scope.dataset.sqOpen;
        for (const control of scope.querySelectorAll('[data-sq-toggle], [data-sq-pick]')) {
          const its = read(control);
          if (its.scope !== scope) continue;
          for (const state of ['aria-expanded', 'aria-selected']) if (control.hasAttribute(state)) control.setAttribute(state, String(its.id === id));
        }
      };
      document.addEventListener('click', (event) => {
        const control = event.target.closest('[data-sq-toggle], [data-sq-pick]');
        const { scope, id } = control ? read(control) : {};
        if (!scope) return;
        const href = control.getAttribute('href');
        if (!href || href[0] === '#') event.preventDefault(); // a "#" link must not jump to the top; a real one still leads on
        set(scope, 'sqToggle' in control.dataset && scope.dataset.sqOpen === id ? '' : id);
      });
      document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        for (const control of document.querySelectorAll('[data-sq-toggle]')) {
          const { scope, id } = read(control);
          if (scope?.dataset.sqOpen === id) set(scope, '');
        }
      });
    </script>
`;
/** The script that turns sliders (growth ledger, R), in the layout of a site that has one. */
const TRACKS = `    <script>
      // Sliders — measured by the import. A row marked data-sq-track rests with its first slide at the left edge of the
      // part that clips it; this turns it. A control says how — data-sq-slide="+1" or "-1" (a step), or a slide's number
      // (a dot) — and turns the track nearest to it; a sideways swipe turns one step. "loop": the row turns endlessly;
      // data-sq-auto: by itself, every so many ms (not for a visitor who asked for less motion).
      const SPEED = 300;
      const left = (el) => el.getBoundingClientRect().left;
      const put = (el, name, value) => (value === null ? el.removeAttribute(name) : el.setAttribute(name, value));
      const trackOf = (control) => {
        for (let part = control.parentElement; part; part = part.parentElement) { const row = part.querySelector('[data-sq-track]'); if (row) return row; }
      };
      const turns = new Map();
      for (const row of document.querySelectorAll('[data-sq-track]')) {
        let win = row.parentElement; // its window: the first part around it that clips
        while (win.parentElement && getComputedStyle(win).overflowX === 'visible') win = win.parentElement;
        const loop = row.dataset.sqTrack === 'loop';
        const slides = () => [...row.children].filter((slide) => slide.offsetWidth);
        const controls = [...document.querySelectorAll('[data-sq-slide]')].filter((c) => trackOf(c) === row);
        const dots = controls.filter((c) => /^\\d+$/.test(c.dataset.sqSlide));
        let at = 0, lit = dots.find((dot) => dot.dataset.sqSlide === '0'), ending = null;
        const move = (x, ms) => { row.style.transition = ms ? 'transform ' + ms + 'ms' : 'none'; row.style.transform = 'translateX(' + -x + 'px)'; };
        const end = () => { if (ending) { clearTimeout(ending.timer); ending.act(); ending = null; } }; // a turn cut short ends where it was going
        // The dot that is on: the two swap what they say (class, aria) — they differ by that state alone. In a row that
        // ends (\`last\`: its last place), a button that leads no further is disabled there.
        const mark = (last) => {
          if (last !== undefined) for (const c of controls) if ('disabled' in c && /^[+-]/.test(c.dataset.sqSlide)) c.disabled = c.dataset.sqSlide[0] === '-' ? at === 0 : at >= last;
          const now = dots.filter((dot) => +dot.dataset.sqSlide <= at).sort((a, b) => b.dataset.sqSlide - a.dataset.sqSlide)[0];
          if (!now || !lit || now === lit) return;
          for (const name of ['class', 'aria-current', 'aria-selected']) { const was = lit.getAttribute(name); put(lit, name, now.getAttribute(name)); put(now, name, was); }
          lit = now;
        };
        // \`to\`: a slide's number, or — \`step\` — so many slides on from the one in front.
        const turn = (to, step) => {
          end();
          const all = slides(), cs = getComputedStyle(win);
          const wide = all.length > 1 ? left(all[1]) - left(all[0]) : 0;
          const room = all.length ? all[all.length - 1].getBoundingClientRect().right - left(all[0]) - (win.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)) : 0;
          if (!(wide > 0) || room < 1) { at = 0; move(0); return mark(); } // everything shows: the row rests
          if (!loop) { // it ends: its last slide stops at the window's right edge
            const last = Math.ceil(room / wide);
            at = Math.max(0, Math.min(step ? at + to : to, last));
            move(Math.min(at * wide, room), SPEED);
            return mark(last);
          }
          // Endless: the slides coming in are appended as copies, the row slides, the ones that left go — and the row
          // rests at its start again.
          const by = step ? to : to - at, n = Math.min(Math.abs(by), all.length);
          at = (((at + by) % all.length) + all.length) % all.length;
          if (by > 0) {
            row.append(...all.slice(0, n).map((slide) => slide.cloneNode(true)));
            move(n * wide, SPEED);
            ending = { act: () => { all.slice(0, n).forEach((slide) => slide.remove()); move(0); } };
          } else if (by < 0) {
            row.prepend(...all.slice(-n).map((slide) => slide.cloneNode(true)));
            move(n * wide);
            row.getBoundingClientRect(); // laid out there first: the slide back is seen
            move(0, SPEED);
            ending = { act: () => all.slice(-n).forEach((slide) => slide.remove()) };
          }
          if (ending) ending.timer = setTimeout(end, SPEED);
          mark();
        };
        turns.set(row, turn);
        addEventListener('resize', () => { end(); if (!loop && at) turn(at); });
        if (window.top !== window) continue; // in a frame (the editor's canvas) a drag moves parts, and nothing moves by itself
        // A swipe: sideways, 40 px or more. Up and down stays the page's scroll; a mouse doesn't drag a slide's picture
        // off instead; the click a drag ends in is not one.
        win.style.touchAction = 'pan-y';
        let from = null, swiped = false;
        win.addEventListener('dragstart', (event) => event.preventDefault());
        win.addEventListener('pointerdown', (event) => { from = [event.clientX, event.clientY]; swiped = false; });
        win.addEventListener('pointerup', (event) => {
          if (!from) return;
          const [dx, dy] = [event.clientX - from[0], event.clientY - from[1]];
          from = null;
          swiped = Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy);
          if (swiped) turn(dx < 0 ? 1 : -1, true);
        });
        win.addEventListener('click', (event) => { if (swiped) { event.preventDefault(); event.stopPropagation(); swiped = false; } }, true);
        const every = +row.dataset.sqAuto;
        if (every && !matchMedia('(prefers-reduced-motion: reduce)').matches) setInterval(() => {
          if (document.hidden || win.matches(':hover')) return;
          const was = at;
          turn(1, true);
          if (at === was) turn(0); // at its end: from the start again
        }, every);
      }
      document.addEventListener('click', (event) => {
        const control = event.target.closest('[data-sq-slide]');
        const turn = control && turns.get(trackOf(control));
        if (!turn) return;
        const href = control.getAttribute('href');
        if (!href || href[0] === '#') event.preventDefault();
        turn(+control.dataset.sqSlide, /^[+-]/.test(control.dataset.sqSlide));
      });
    </script>
`;
/** The site layout: <head> (head.ts: the editor's SEO shape), the page column's wrappers, header and footer components
 * around the page's <slot />, and a named slot beside a wrapper where some page has parts of its own there.
 * `bodyClass`: the body's classes when every page has the same (written once, here); undefined: a prop per page — as
 * `head.lang` is for the language. `scripts`: what the site's pages need to work (TOGGLES, TRACKS). */
function layoutSource(site: Site, head: SiteHead, bodyClass: string | undefined, scripts: string): string {
  // A page outside the shared header, footer or wrappers says so on its layout tag (site.ts): each is a switch only then.
  const some = (flag: 'bare' | 'noHeader' | 'noFooter') => site.pages.some((p) => p[flag]);
  const part = (name: string, nodes: OutNode[], prop: string, optional: boolean): OutNode[] => {
    const tag = nodes.length ? [el(name, usesActive(nodes) ? { active: 'active' } : undefined)] : [];
    return optional ? [{ ...el('#if', { cond: prop }), children: tag }] : tag; // only a site with the part has pages without it
  };
  const header = part('SiteHeader', site.header, 'header', some('noHeader'));
  const footer = part('SiteFooter', site.footer, 'footer', some('noFooter'));
  const named = new Set(site.pages.flatMap((p) => Object.keys(p.slots)));
  const slot = (name: string): OutNode[] => (named.has(name) ? [{ ...el('slot'), attrs: { name } }] : []);
  let column: Array<OutNode | string> = [...header, el('slot'), ...footer];
  for (let d = site.frame.length - 1; d >= 0; d--)
    column = [...slot(`before-${d}`), { ...site.frame[d], children: column }, ...slot(`after-${d}`)];
  const render = (depth: number) => column.map((c) => (typeof c === 'string' ? escape(c) : renderNode(c, depth))).join('\n');
  const [langProp, bodyProp] = [head.lang === undefined, bodyClass === undefined];
  const switches = ([['bare', 'false', 'bare'], ['header', 'true', 'noHeader'], ['footer', 'true', 'noFooter']] as const).filter(([, , flag]) => some(flag));
  return `---
import '../styles/wp-fonts.css';
import '../styles/wp-base.css';
import '../styles/wp-raw.css';
${site.header.length ? "import SiteHeader from '../components/SiteHeader.astro';\n" : ''}${site.footer.length ? "import SiteFooter from '../components/SiteFooter.astro';\n" : ''}type Meta = { property?: string; name?: string; content: string };
interface Props { title?: string; description?: string; ${SEO_PROPS}; ${langProp ? 'lang?: string; ' : ''}${bodyProp ? 'bodyClass?: string; ' : ''}${switches.map(([name]) => `${name}?: boolean; `).join('')}active?: string }
const { title = '', description = '', ${SEO_NAMES}, ${langProp ? "lang = 'en', " : ''}${bodyProp ? "bodyClass = '', " : ''}${switches.map(([name, on]) => `${name} = ${on}, `).join('')}active = '' } = Astro.props;
---
<html lang=${langProp ? '{lang}' : `"${escape(head.lang!)}"`}>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
${headTags(head).map((line) => `    ${line}`).join('\n')}
  </head>
  <body${bodyProp ? ' class={bodyClass}' : bodyClass ? ` class="${bodyClass.replace(/"/g, '&quot;')}"` : ''}>
${some('bare') ? `    {bare ? <slot /> : (\n      <>\n${render(4)}\n      </>\n    )}` : render(2)}
${scripts}  </body>
</html>
`;
}

/** A shared part as a component: markup only, plus the `active` prop when a link's look depends on it. */
function componentSource(nodes: OutNode[]): string {
  const markup = nodes.map((n) => renderNode(n, 0)).join('\n');
  return usesActive(nodes)
    ? `---\ninterface Props { active?: string }\nconst { active = '' } = Astro.props;\n---\n${markup}\n`
    : `${markup}\n`;
}

const escape = (s: string) => escapeAstroBraces(escapeHtml(s));
// The capture collapses whitespace except where white-space keeps it (pre, pre-line): such text goes out as a string
// expression, which Astro's HTML compression leaves alone.
const textOut = (s: string) => (/\n| {2}/.test(s) ? `{${JSON.stringify(s)}}` : escape(s));

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
function assetLocalPath(url: string): string {
  const ext = new URL(url).pathname.match(/\.(png|jpe?g|gif|webp|avif|svg|ico|mp4|webm|ogv|ogg|mov|m4v|mp3|wav|m4a)$/i)?.[0].toLowerCase() ?? '';
  return `/wp-assets/${hash(url)}${ext}`;
}
/** A URL's path as route folders. Letters of any script stay (the address must not change: /über-uns/, /о-нас/); only
 *  what a route file can't carry (brackets, ?, %, a leading underscore — Astro skips those files…) becomes `-`. */
function segments(url: string, folder = '/'): string[] {
  const { pathname } = new URL(url);
  return (pathname.startsWith(folder) ? pathname.slice(folder.length) : pathname).split('/').filter(Boolean).map((s) => {
    let decoded = s;
    try { decoded = decodeURIComponent(s); } catch { /* keep it raw */ }
    const name = decoded.replace(/[^\p{L}\p{N}\p{M}_.~-]/gu, '-').replace(/^_+/, (lead) => '-'.repeat(lead.length));
    return /^\.*$/.test(name) ? 'page' : name;
  });
}
/** The folder a site lives in, from its home's address (`https://ex.com/shop/` → `/shop/`; a site at the top: `/`). A site
 *  in a folder is a site of its own (growth ledger, H11): its home is the copy's `/`, its pages' routes are told from there. */
export const folderOf = (home: string) => new URL('.', home).pathname;
export const routeOf = (url: string, folder = '/') => { const s = segments(url, folder); return s.length ? `/${s.join('/')}/` : '/'; };
export const pagePath = (url: string, folder = '/') => { const s = segments(url, folder); return s.length ? `src/pages/${s.join('/')}/index.astro` : 'src/pages/index.astro'; };

/** No icon tag anywhere: the browser asks for /favicon.ico by itself, so the copy wants the site's. */
const fallbackIcon = (irs: WpIr[]) => (irs.length && !irs.some((ir) => ir.head.icons?.length) ? new URL('/favicon.ico', irs[0].url).href : null);

/** Every file the copy wants, most wanted first: each page's images and backgrounds, then video and sound, then the
 *  other sizes srcsets list — the importer's limits cut from the end, so no page loses its only image to another page's
 *  sizes or video. */
export function collectAssetUrls(irs: WpIr[]): string[] {
  const urls = new Set<string>();
  for (const ir of irs) {
    ir.assets.forEach((u) => urls.add(u));
    for (const n of ir.nodes) for (const v of n?.style['background-image'] ?? []) for (const m of v.matchAll(/url\("?([^")]+)"?\)/g)) urls.add(m[1]);
    for (const m of ir.head.meta) if (m.property === 'og:image') urls.add(m.content);
    ir.head.icons?.forEach((i) => urls.add(i.href));
  }
  const icon = fallbackIcon(irs);
  if (icon) urls.add(icon);
  const media = (u: string) => /\.(mp4|webm|ogv|ogg|mov|m4v|mp3|wav|m4a)(\?|$)/i.test(u);
  const sizes = irs.flatMap((ir) => ir.assetSizes ?? []);
  return [...new Set([...[...urls].filter((u) => !media(u)), ...[...urls].filter(media), ...sizes])]
    .filter((u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } });
}

/** Does this element keep whitespace (pre, textarea, a whitespace-pre* class)? Its own unprefixed class decides, else the tag. */
function keepsWhitespace(n: OutNode): boolean {
  const own = n.classes.flatMap((c) => c.match(/^(?:whitespace-|\[white-space:)([\w-]+)\]?$/)?.[1] ?? []).pop();
  return own ? /^(pre|break)/.test(own) : n.tag === 'pre' || n.tag === 'textarea';
}

export function renderNode(n: OutNode, depth: number, inline = false): string {
  const pad = inline ? '' : '  '.repeat(depth);
  if (n.raw) return `${pad}<Fragment set:html={${JSON.stringify(n.raw)}} />`;
  // Template bindings (collections.ts): `#expr` is an Astro expression, `#if` shows its child when the condition holds.
  if (n.tag === '#expr') return `${pad}{${n.expr!.value}}`;
  if (n.tag === '#if') {
    // Text or an expression can't stand alone in parentheses: such a part is written on one line, in a fragment.
    const flow = inline || n.children.some((c) => typeof c === 'string' || c.tag === '#expr' || c.tag === '#if');
    const inner = n.children.map((c) => (typeof c === 'string' ? textOut(c) : renderNode(c, depth + 1, flow))).join(flow ? '' : '\n');
    return flow ? `${pad}{${n.expr!.cond} && (<>${inner}</>)}` : `${pad}{${n.expr!.cond} && (\n${inner}\n${pad})}`;
  }
  const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${escape(v)}"`).join('')
    // Classes stay as Tailwind reads them from the source (`[&:not(:last-child)]:…`): only a quote would end the value.
    + (n.classes.length && !n.expr?.class ? ` class="${n.classes.join(' ').replace(/"/g, '&quot;')}"` : '')
    + Object.entries(n.expr ?? {}).map(([k, v]) => ` ${k}={${v}}`).join('');
  if (VOID_ELEMENTS.has(n.tag) || (n.children.length === 0 && (/^[A-Z]/.test(n.tag) || n.tag === 'slot'))) return `${pad}<${n.tag}${attrs} />`;
  // Text inside, or whitespace that renders (pre, pre-line…): no added whitespace, here and below.
  const flow = inline || keepsWhitespace(n) || n.children.some((c) => typeof c === 'string' || c.tag === '#expr');
  const inner = n.children.map((c) => (typeof c === 'string' ? textOut(c) : renderNode(c, depth + 1, flow))).join(flow ? '' : '\n');
  if (!inner) return `${pad}<${n.tag}${attrs}></${n.tag}>`;
  return flow ? `${pad}<${n.tag}${attrs}>${inner}</${n.tag}>` : `${pad}<${n.tag}${attrs}>\n${inner}\n${pad}</${n.tag}>`;
}

/** `attrs`: the page's values for the layout (title, description, SEO, and what the layout takes per page). `jsonLd`: its
 * structured data — one script inside the layout tag, pretty-printed: the form the editor's SEO panel reads and edits. */
function renderPage(attrs: string, page: Site['pages'][number], path: string, uses: string[] = [], jsonLd?: string): string {
  const up = '../'.repeat(path.split('/').length - 2);
  const beside = Object.entries(page.slots).flatMap(([slot, nodes]) => nodes.map((n) => ({ ...n, attrs: { ...n.attrs, slot } })));
  const inner = [...page.content, ...beside].map((c) => (typeof c === 'string' ? `  ${textOut(c)}` : renderNode(c, 1))).join('\n');
  const own = uses.map((c) => `import ${c} from '${up}components/${c}.astro';\n`).join('');
  const data = jsonLd ? `\n  <script type="application/ld+json">\n${normalizeJsonLd(jsonLd)}\n  </script>` : '';
  return `---\nimport SiteLayout from '${up}layouts/SiteLayout.astro';\n${own}---\n<SiteLayout ${attrs}>\n${inner}${data}\n</SiteLayout>\n`;
}

/** A collection route's structured data, by the editor's own writer (built from each entry's fields). A route it can't
 *  read stays without. */
function withPostData(source: string, file: string, layout: string): string {
  try { return editStructuredData({ [file]: source, [LAYOUT]: layout }, file, 'on', true)[file] ?? source; } catch (error) {
    if (error instanceof SeoEditError) return source;
    throw error;
  }
}

function borderBoxSite(pages: CapturedPage[]): boolean {
  let border = 0;
  let total = 0;
  for (const { ir } of pages) for (const n of ir.nodes) {
    const v = n?.style['box-sizing']?.slice(-1)[0];
    if (v) { total++; if (v === 'border-box') border++; }
  }
  return total > 0 && border / total > 0.5;
}

// The page was captured against browser defaults: its block containers lay out as plain blocks — margins collapse through
// wrappers, a clearfix clears. The editor's base rule (core/variables/cssGenerator.ts SQ_BASE_CSS: `display: flow-root`
// on these, so margins stay inside) changes that look — measured on wpbakery.com: a float grid 1,015 px taller. An
// element selector outranks its `:where()`; any utility (`flex`, `hidden`) still wins.
const PLAIN_BLOCKS = `${SQ_BLOCK_CONTAINERS} { display: block; }\n`;

/** The site's own data (siteContent.ts): the records of each collection type, and the comments by post. */
export interface SiteData { records: Map<string, WpRecord[]>; comments: Map<number, WpComment[]> }

/** `live`: where the pages came from — the copy's site address (and the editor's sitemap switch, when the live site had a sitemap).
 *  `losses`: what the copy won't have is added here (report.ts), never dropped silently.
 *  `data`: what the site says it holds (growth ledger, S) — every record of a collection is an entry, captured or not. */
export function buildProject(pages: CapturedPage[], assets: CapturedAsset[], fonts: CapturedFonts, live?: { url: string; sitemap: boolean }, losses: Loss[] = [], data?: SiteData): ImportEntry[] {
  let noticed: Loss[] = [];
  let built = assemble(pages, assets, fonts, live, noticed, data);
  // A type that couldn't be poured after all (S15): built again without its records, so no link leads to an entry that isn't there.
  if (data && built.unpoured.length) {
    noticed = [{ kind: 'note', what: 'unpoured', why: built.unpoured.join(', ') }];
    built = assemble(pages, assets, fonts, live, noticed, { ...data, records: new Map([...data.records].filter(([type]) => !built.unpoured.includes(type))) });
  }
  losses.push(...noticed);
  return built.entries;
}

function assemble(pages: CapturedPage[], assets: CapturedAsset[], fonts: CapturedFonts, live: { url: string; sitemap: boolean } | undefined, losses: Loss[], data?: SiteData): { entries: ImportEntry[]; unpoured: string[] } {
  const enc = new TextEncoder();
  const files = new Map<string, Uint8Array>();
  const text = (path: string, body: string) => files.set(path, enc.encode(body));
  for (const [path, body] of Object.entries(SCAFFOLD_FILES)) if (path !== 'src/pages/index.astro') text(path, body);
  const folder = live ? folderOf(live.url) : '/';
  const { names: screens, starts } = siteScreens(pages);
  text('tailwind.config.mjs', tailwindConfig(SCAFFOLD_FILES['tailwind.config.mjs'], starts));
  let config = literalMarkdown(SCAFFOLD_FILES['astro.config.mjs']);
  if (live) { // a migration keeps its domain; both are the editor's own settings (SEO → Site)
    const origin = new URL(live.url).origin;
    config = setSiteAddress(config, origin);
    if (live.sitemap) {
      config = setSitemap(config, true);
      text('package.json', setPackageDep(SCAFFOLD_FILES['package.json'], SITEMAP_PKG, SITEMAP_RANGE));
      text('public/robots.txt', robotsTxt(null, sitemapUrlOf(origin)) ?? '');
    }
  }
  text('astro.config.mjs', config);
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
  text('src/styles/wp-base.css', PLAIN_BLOCKS + (borderBox ? '*, ::before, ::after { box-sizing: border-box; }\n' : ''));
  // Two addresses that become one file (one file on a case-insensitive disk): the first is the page, and links to the
  // others lead to it.
  const kept = new Map<string, CapturedPage>();
  const linkMap = new Map<string, string>();
  for (const p of pages) {
    const key = pagePath(p.url, folder).normalize('NFC').toLowerCase();
    const page = kept.get(key) ?? kept.set(key, p).get(key)!;
    if (page !== p) losses.push({ kind: 'page', what: new URL(p.url).pathname, why: `twin of ${routeOf(page.url, folder)}` });
    linkMap.set(p.url, routeOf(page.url, folder));
    linkMap.set(p.ir.url, routeOf(page.url, folder));
  }
  // Every record of the site's data is a page of the copy: a link to one leads into it.
  for (const records of data?.records.values() ?? []) for (const r of records) {
    try { const url = new URL(r.link); url.hash = ''; if (!linkMap.has(url.href)) linkMap.set(url.href, routeOf(r.link, folder)); } catch { /* no address: no entry either */ }
  }
  const missing = new Map(assets.flatMap((a) => (a.bytes ? [] : [[a.url, a.why] as const])));
  const noticed = new Set<string>(); // once per page: a style is decoded at every breakpoint
  const decoded = [...kept.values()].flatMap((page) => {
    const defaults = borderBox
      ? Object.fromEntries(Object.entries(page.ir.defaults).map(([tag, d]) => [tag, { ...d, 'box-sizing': 'border-box' }]))
      : page.ir.defaults;
    const route = routeOf(page.url, folder);
    const miss: DecodeContext['miss'] = (kind, what, why) => {
      if (noticed.has(`${kind} ${what} ${route}`)) return;
      noticed.add(`${kind} ${what} ${route}`);
      losses.push({ kind, what, route, why: why ?? missing.get(what) });
    };
    // A page this code can't turn into a copy is one page not imported, with the reason — never the import lost after
    // the whole capture.
    try { return [{ page, path: pagePath(page.url, folder), route, body: decodePage(page.ir, { assetMap, linkMap, defaults, miss, screens }) }]; } catch (error) {
      console.warn('[wp-import] page not built', page.url, error);
      losses.push({ kind: 'page', what: new URL(page.url).pathname, why: `build: ${error instanceof Error ? error.message : String(error)}`.slice(0, 160) });
      return [];
    }
  });
  if (!decoded.length) throw new Error('No page of this site could be built.');
  for (const [, url] of fonts.css.matchAll(/url\("(https?:\/\/[^"]+)"\)/g)) losses.push({ kind: 'file', what: url }); // a font kit tied to the old domain
  const site = splitSite(decoded.map((d) => ({ route: d.route, url: d.page.url, body: d.body })));
  const icon = fallbackIcon(pages.map((p) => p.ir));
  const heads = decoded.map((d) => d.page.ir.head);
  const head = siteHead(heads, assetMap, icon ? assetMap.get(icon) : undefined);
  const bodies = decoded.map((d) => d.body.classes.join(' '));
  const bodyClass = bodies.every((b) => b === bodies[0]) ? bodies[0] ?? '' : undefined;
  const seo = decoded.map((d) => pageSeo(d.page.ir.head, [d.page.url, d.page.ir.url], assetMap));
  // What the layout takes from each page besides its SEO: its language and body classes where pages differ, whether it is
  // outside the shared wrappers, header or footer, and its active link.
  const layoutAttrs = (k: number) => { const p = site.pages[k]; return (head.lang === undefined ? ` lang={${JSON.stringify(heads[k].lang)}}` : '')
    + (bodyClass === undefined ? ` bodyClass={${JSON.stringify(bodies[k])}}` : '') + (p.bare ? ' bare' : '') + (p.noHeader ? ' header={false}' : '')
    + (p.noFooter ? ' footer={false}' : '') + (p.active ? ` active={${JSON.stringify(p.active)}}` : ''); };
  const has = (what: 'control' | 'track') => decoded.some((d) => d.page.ir.nodes.some((n) => n?.[what]));
  const layout = layoutSource(site, head, bodyClass, (has('control') ? TOGGLES : '') + (has('track') ? TRACKS : ''));
  text(LAYOUT, layout);
  if (site.header.length) text('src/components/SiteHeader.astro', componentSource(site.header));
  if (site.footer.length) text('src/components/SiteFooter.astro', componentSource(site.footer));
  const remote = new Map([...assetMap].map(([url, local]) => [local, url]));
  const collections = buildCollections(decoded.map((d, k) => ({ route: d.route, type: d.page.type, head: d.page.ir.head, seo: seo[k], attrs: layoutAttrs(k),
    content: site.pages[k].content, beside: Object.keys(site.pages[k].slots).length > 0 })), starts,
  data && { ...data, routeOf: (link) => routeOf(link, folder), links: linkMap, remote: (value) => remote.get(value) ?? value, lang: head.lang ?? heads[0].lang });
  // What pouring did, one item a kind: counts add up, names are listed.
  for (const what of new Set(collections.notes.map((n) => n.what))) {
    const whys = collections.notes.filter((n) => n.what === what).map((n) => n.why);
    losses.push({ kind: 'note', what, why: whys.every((w) => /^\d+$/.test(w)) ? String(whys.reduce((sum, w) => sum + Number(w), 0)) : whys.join(what === 'poured' ? ';' : ', ') });
  }
  for (const [path, body] of Object.entries(collections.files)) text(path, collections.structured.includes(path) ? withPostData(body, path, layout) : body);
  // Pages that stay pages: their entry lists became Blog lists (collections), their repeated blocks components.
  const standalone = decoded.flatMap((d, k) => (collections.entries.has(k) ? [] : [k]));
  const taken = new Set([...files.keys()].flatMap((f) => f.match(/^src\/components\/(?:.*\/)?([\w$]+)\.astro$/)?.slice(1) ?? []));
  const blocks = extractComponents(standalone.map((k) => ({ route: decoded[k].route,
    content: collections.pages.get(k)?.content ?? site.pages[k].content })), taken);
  for (const [path, body] of Object.entries(blocks.files)) text(path, body);
  standalone.forEach((k, i) => {
    const d = decoded[k];
    const slots = collections.pages.get(k)?.slots;
    const { title, description } = d.page.ir.head;
    const source = renderPage(`title={${JSON.stringify(title)}} description={${JSON.stringify(description)}}${seoAttrs(seo[k])}${layoutAttrs(k)}`,
      { ...site.pages[k], content: blocks.contents[i] }, d.path, blocks.imports[i], seo[k].jsonLd);
    // Blog lists: bound by the editor's own writer.
    text(d.path, slots ? bindSlots(source, slots, d.path, (f) => (files.has(f) ? new TextDecoder().decode(files.get(f)) : null)) : source);
  });
  // What the site says of itself that the copy doesn't carry: scripts (the hosts they came from — analytics, chat), other
  // languages, and the pages it hides from search engines (kept hidden: said so).
  const own = new Set(decoded.map((d) => new URL(d.page.ir.url).host));
  const hosts = [...new Set(heads.flatMap((h) => h.scripts ?? []))].filter((h) => !own.has(h));
  if (hosts.length) losses.push({ kind: 'note', what: 'scripts', why: hosts.join(', ') });
  const spoken = new Set(heads.map((h) => h.lang.split('-')[0]));
  const others = [...new Set(heads.flatMap((h) => h.alternates ?? []))].filter((code) => code !== 'x-default' && !spoken.has(code.split('-')[0]));
  if (others.length) losses.push({ kind: 'note', what: 'languages', why: others.join(', ') });
  if (collections.structured.length) losses.push({ kind: 'note', what: 'data' });
  decoded.forEach((d, k) => { if (seo[k].noindex) losses.push({ kind: 'note', what: 'noindex', route: d.route }); });
  // Raw classes in use anywhere (pages, layout, components, entries) → their CSS.
  const used = [...files].flatMap(([path, b]) => (path.startsWith('src/') && !path.startsWith('src/data/') ? new TextDecoder().decode(b).match(RAW_CLASS) ?? [] : [])); // never the images and videos, nor data (it holds no class)
  text('src/styles/wp-raw.css', rawCss(used, starts));
  return { entries: [...files].map(([path, content]) => ({ path, content })), unpoured: collections.unpoured };
}
