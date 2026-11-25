/**
 * WordPress import: captured pages → the files of an Astro + Tailwind project (the "new project" scaffold, minus its
 * home page, with Tailwind's preflight off — styles were captured against browser defaults).
 */
import { SCAFFOLD_FILES } from '@/services/projectImport/createFilesTruthProject';
import type { ImportEntry } from '@/services/projectImport/processFolder';
import { escapeHtml } from '@/utils/escapeHtml';
import { VOID_ELEMENTS } from '@/utils/staticMarkup';
import { escapeAstroBraces } from '../../../../preview-template/src/plugins/sq-prop-fallback.js';
import { decodePage, type OutNode } from './decode';
import { splitSite, type Site } from './site';
import { bindSlots, buildCollections } from './collections';
import { extractComponents } from './components';
import { RAW_CLASS, rawCss } from './classes';
import type { WpIr } from './types';

export interface CapturedPage { url: string; ir: WpIr }
export interface CapturedAsset { url: string; bytes: Uint8Array | null }
export interface CapturedFonts { css: string; files: Array<{ path: string; bytes: Uint8Array }> }

// Preflight off the way normalizeForEditorial and the canvas do it. Not `applyBaseStyles: false`: that drops the
// injected @tailwind directives, so a built site would ship no utilities at all (the canvas hides it: live Tailwind).
// Markdown renders the captured text as it was: no Shiki restyling of <pre>, no smart quotes, no autolinked URLs.
function literalMarkdown(config: string): string {
  const out = config.replace('  integrations:', '  markdown: { syntaxHighlight: false, smartypants: false, gfm: false },\n  integrations:');
  if (out === config) throw new Error('wpImport: the scaffold astro.config.mjs changed shape');
  return out;
}

function noPreflight(config: string): string {
  const out = config.replace('  theme:', '  corePlugins: { preflight: false }, // styles were captured against browser defaults\n  theme:');
  if (out === config) throw new Error('wpImport: the scaffold tailwind.config.mjs changed shape');
  return out;
}

const usesActive = (nodes: Array<OutNode | string>): boolean =>
  nodes.some((n) => typeof n !== 'string' && (!!n.expr || usesActive(n.children)));
const el = (tag: string, expr?: Record<string, string>): OutNode => ({ tag, attrs: {}, classes: [], children: [], ...(expr ? { expr } : {}) });

/** The site layout: <head>, the page column's wrappers, header and footer components around the page's <slot />, and a
 * named slot beside a wrapper where some page has parts of its own there. */
function layoutSource(site: Site): string {
  const header = site.header.length ? [el('SiteHeader', usesActive(site.header) ? { active: 'active' } : undefined)] : [];
  const footer = site.footer.length ? [el('SiteFooter', usesActive(site.footer) ? { active: 'active' } : undefined)] : [];
  const named = new Set(site.pages.flatMap((p) => Object.keys(p.slots)));
  const slot = (name: string): OutNode[] => (named.has(name) ? [{ ...el('slot'), attrs: { name } }] : []);
  let column: Array<OutNode | string> = [...header, el('slot'), ...footer];
  for (let d = site.frame.length - 1; d >= 0; d--)
    column = [...slot(`before-${d}`), { ...site.frame[d], children: column }, ...slot(`after-${d}`)];
  return `---
import '../styles/wp-fonts.css';
import '../styles/wp-base.css';
import '../styles/wp-raw.css';
${header.length ? "import SiteHeader from '../components/SiteHeader.astro';\n" : ''}${footer.length ? "import SiteFooter from '../components/SiteFooter.astro';\n" : ''}type Meta = { property: string; content: string };
interface Props { title?: string; description?: string; lang?: string; meta?: Meta[]; bodyClass?: string; active?: string }
const { title = '', description = '', lang = 'en', meta = [], bodyClass = '', active = '' } = Astro.props;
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
${column.map((c) => (typeof c === 'string' ? escape(c) : renderNode(c, 2))).join('\n')}
  </body>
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
export const textOut = (s: string) => (/\n| {2}/.test(s) ? `{${JSON.stringify(s)}}` : escape(s));

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
function assetLocalPath(url: string): string {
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
    const inner = n.children.map((c) => (typeof c === 'string' ? textOut(c) : renderNode(c, depth + 1, inline))).join(inline ? '' : '\n');
    return inline ? `${pad}{${n.expr!.cond} && (<>${inner}</>)}` : `${pad}{${n.expr!.cond} && (\n${inner}\n${pad})}`;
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

function renderPage(ir: WpIr, bodyClasses: string[], page: Site['pages'][number], path: string, uses: string[] = []): string {
  const up = '../'.repeat(path.split('/').length - 2);
  const props = `title={${JSON.stringify(ir.head.title)}} description={${JSON.stringify(ir.head.description)}} `
    + `lang={${JSON.stringify(ir.head.lang)}} meta={${JSON.stringify(ir.head.meta)}} bodyClass={${JSON.stringify(bodyClasses.join(' '))}}`
    + (page.active ? ` active={${JSON.stringify(page.active)}}` : '');
  const beside = Object.entries(page.slots).flatMap(([slot, nodes]) => nodes.map((n) => ({ ...n, attrs: { ...n.attrs, slot } })));
  const inner = [...page.content, ...beside].map((c) => (typeof c === 'string' ? `  ${textOut(c)}` : renderNode(c, 1))).join('\n');
  const own = uses.map((c) => `import ${c} from '${up}components/${c}.astro';\n`).join('');
  return `---\nimport SiteLayout from '${up}layouts/SiteLayout.astro';\n${own}---\n<SiteLayout ${props}>\n${inner}\n</SiteLayout>\n`;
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

export function buildProject(pages: CapturedPage[], assets: CapturedAsset[], fonts: CapturedFonts): ImportEntry[] {
  const enc = new TextEncoder();
  const files = new Map<string, Uint8Array>();
  const text = (path: string, body: string) => files.set(path, enc.encode(body));
  for (const [path, body] of Object.entries(SCAFFOLD_FILES)) if (path !== 'src/pages/index.astro') text(path, body);
  text('tailwind.config.mjs', noPreflight(SCAFFOLD_FILES['tailwind.config.mjs']));
  text('astro.config.mjs', literalMarkdown(SCAFFOLD_FILES['astro.config.mjs']));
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
  const linkMap = new Map<string, string>();
  for (const p of pages) { linkMap.set(p.url, routeOf(p.url)); linkMap.set(p.ir.url, routeOf(p.url)); }
  const decoded: Array<{ page: CapturedPage; path: string; route: string; body: OutNode }> = [];
  const paths = new Set<string>();
  for (const p of pages) {
    const path = pagePath(p.url);
    if (paths.has(path)) continue; // two URLs that sanitize alike: the first wins
    paths.add(path);
    const defaults = borderBox
      ? Object.fromEntries(Object.entries(p.ir.defaults).map(([tag, d]) => [tag, { ...d, 'box-sizing': 'border-box' }]))
      : p.ir.defaults;
    decoded.push({ page: p, path, route: routeOf(p.url), body: decodePage(p.ir, { assetMap, linkMap, defaults }) });
  }
  const site = splitSite(decoded);
  text('src/layouts/SiteLayout.astro', layoutSource(site));
  if (site.header.length) text('src/components/SiteHeader.astro', componentSource(site.header));
  if (site.footer.length) text('src/components/SiteFooter.astro', componentSource(site.footer));
  const collections = buildCollections(decoded.map((d, k) => ({ route: d.route, head: d.page.ir.head, bodyClasses: d.body.classes,
    active: site.pages[k].active, content: site.pages[k].content, beside: Object.keys(site.pages[k].slots).length > 0 })));
  for (const [path, body] of Object.entries(collections.files)) text(path, body);
  // Pages that stay pages: their entry lists became Blog lists (collections), their repeated blocks components.
  const standalone = decoded.flatMap((d, k) => (collections.entries.has(k) ? [] : [k]));
  const taken = new Set([...files.keys()].flatMap((f) => f.match(/^src\/components\/(?:.*\/)?([\w$]+)\.astro$/)?.slice(1) ?? []));
  const blocks = extractComponents(standalone.map((k) => ({ route: decoded[k].route,
    content: collections.pages.get(k)?.content ?? site.pages[k].content })), taken);
  for (const [path, body] of Object.entries(blocks.files)) text(path, body);
  standalone.forEach((k, i) => {
    const d = decoded[k];
    const slots = collections.pages.get(k)?.slots;
    const source = renderPage(d.page.ir, d.body.classes, { ...site.pages[k], content: blocks.contents[i] }, d.path, blocks.imports[i]);
    // Blog lists: bound by the editor's own writer.
    text(d.path, slots ? bindSlots(source, slots, d.path, (f) => (files.has(f) ? new TextDecoder().decode(files.get(f)) : null)) : source);
  });
  // Raw classes in use anywhere (pages, layout, components, entries) → their CSS.
  const used = [...files.values()].flatMap((b) => new TextDecoder().decode(b).match(RAW_CLASS) ?? []);
  text('src/styles/wp-raw.css', rawCss(used));
  return [...files].map(([path, content]) => ({ path, content }));
}
