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
import type { WpIr } from './types';

export interface CapturedPage { url: string; ir: WpIr }
export interface CapturedAsset { url: string; bytes: Uint8Array | null }
export interface CapturedFonts { css: string; files: Array<{ path: string; bytes: Uint8Array }> }

// Preflight off the way normalizeForEditorial and the canvas do it. Not `applyBaseStyles: false`: that drops the
// injected @tailwind directives, so a built site would ship no utilities at all (the canvas hides it: live Tailwind).
function noPreflight(config: string): string {
  const out = config.replace('  theme:', '  corePlugins: { preflight: false }, // styles were captured against browser defaults\n  theme:');
  if (out === config) throw new Error('wpImport: the scaffold tailwind.config.mjs changed shape');
  return out;
}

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

const escape = (s: string) => escapeAstroBraces(escapeHtml(s));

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

export function renderNode(n: OutNode, depth: number, inline = false): string {
  const pad = inline ? '' : '  '.repeat(depth);
  if (n.raw) return `${pad}<Fragment set:html={${JSON.stringify(n.raw)}} />`;
  const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${escape(v)}"`).join('')
    + (n.classes.length ? ` class="${escape(n.classes.join(' '))}"` : '');
  if (VOID_ELEMENTS.has(n.tag)) return `${pad}<${n.tag}${attrs} />`;
  const flow = inline || n.children.some((c) => typeof c === 'string'); // text inside: no added whitespace
  const inner = n.children.map((c) => (typeof c === 'string' ? escape(c) : renderNode(c, depth + 1, flow))).join(flow ? '' : '\n');
  if (!inner) return `${pad}<${n.tag}${attrs}></${n.tag}>`;
  return flow ? `${pad}<${n.tag}${attrs}>${inner}</${n.tag}>` : `${pad}<${n.tag}${attrs}>\n${inner}\n${pad}</${n.tag}>`;
}

function renderPage(ir: WpIr, body: OutNode, path: string): string {
  const up = '../'.repeat(path.split('/').length - 2);
  const props = `title={${JSON.stringify(ir.head.title)}} description={${JSON.stringify(ir.head.description)}} `
    + `lang={${JSON.stringify(ir.head.lang)}} meta={${JSON.stringify(ir.head.meta)}} bodyClass={${JSON.stringify(body.classes.join(' '))}}`;
  const inner = body.children.map((c) => (typeof c === 'string' ? `  ${escape(c)}` : renderNode(c, 1))).join('\n');
  return `---\nimport WpPage from '${up}layouts/WpPage.astro';\n---\n<WpPage ${props}>\n${inner}\n</WpPage>\n`;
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
