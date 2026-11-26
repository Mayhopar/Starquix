/**
 * WordPress import: the copy's <head>, in the shape the editor's SEO panel reads and edits (store/seo/headSeo.ts) — the
 * layout's guarded tags fed by props, each page's values as attributes on its layout tag, site-wide tags as literals in
 * the layout. The tags and prop names are the engine's own (imported, not retyped). Decisions:
 * docs/plans/2026-11-26-wordpress-import-growth-ledger.md, D.
 */
import { htmlAttr, PAGE_SEO_FIELDS, seoFieldTag, siteHeadTag } from '@/store/seo/headSeo';
import type { WpIr } from './types';

type Head = WpIr['head'];
type Meta = Head['meta'][number];

/** What a page says of itself beyond title and description, as the editor models it. */
export interface PageSeo {
  image?: string; imageAlt?: string; noindex?: boolean; canonical?: string; shareTitle?: string; shareDescription?: string;
  /** Its other metas, as written (`og:type`, `twitter:card`…). */
  rest: Meta[];
  /** Its JSON-LD scripts as one JSON text (several: an array). */
  jsonLd?: string;
}
/** What every page's head shares: literals in the layout. `lang` only when the whole site has one language. */
export interface SiteHead { lang?: string; icons: NonNullable<Head['icons']>; siteName?: string; xHandle?: string; ogUrl: boolean }

/** A meta's content by its `property` or `name` (sites write `twitter:*` either way); an empty one says nothing. */
const tag = (head: Head, key: string) => head.meta.find((m) => (m.property ?? m.name) === key)?.content || undefined;
/** Do two URLs name one page (host and path, whatever the scheme, a trailing slash or the hash)? */
function sameAddress(a: string, b: string): boolean {
  try {
    const [x, y] = [new URL(a), new URL(b)];
    return x.host === y.host && x.pathname.replace(/\/+$/, '') === y.pathname.replace(/\/+$/, '') && x.search === y.search;
  } catch { return false; }
}
// A field of its own, a site-wide tag, or written by the layout from the page's address: not one of "the other metas".
const OWN = new Set(['og:title', 'og:description', 'og:image', 'og:image:alt', 'og:image:secure_url', 'og:url', 'og:site_name', 'twitter:site']);
// X falls back to Open Graph: a twitter tag that only repeats it would go stale when the share text is edited.
const REPEATS: Record<string, string> = { 'twitter:title': 'og:title', 'twitter:description': 'og:description', 'twitter:image': 'og:image' };

function jsonLdOf(scripts: string[]): string | undefined {
  const parsed = scripts.flatMap((text) => { try { const v: unknown = JSON.parse(text); return v && typeof v === 'object' ? [v] : []; } catch { return []; } });
  return parsed.length ? JSON.stringify(parsed.length === 1 ? parsed[0] : parsed) : undefined;
}

/** `urls`: the page's own addresses (as listed, and where it ended up) — a canonical to one of them says nothing. */
export function pageSeo(head: Head, urls: string[], assetMap: Map<string, string>): PageSeo {
  const image = tag(head, 'og:image');
  return {
    image: image && (assetMap.get(image) ?? image), imageAlt: tag(head, 'og:image:alt'), noindex: /noindex/i.test(head.robots ?? '') || undefined,
    canonical: head.canonical && !urls.some((u) => sameAddress(head.canonical!, u)) ? head.canonical : undefined,
    shareTitle: tag(head, 'og:title'), shareDescription: tag(head, 'og:description'), jsonLd: jsonLdOf(head.jsonLd ?? []),
    rest: head.meta.filter((m) => { const key = m.property ?? m.name ?? ''; return !OWN.has(key) && !(REPEATS[key] && m.content === tag(head, REPEATS[key])); }),
  };
}

/** `fallback`: the site's /favicon.ico in the project, when no page has an icon tag (the browser asks for it by itself). */
export function siteHead(heads: Head[], assetMap: Map<string, string>, fallback?: string): SiteHead {
  const first = (key: string) => heads.map((h) => tag(h, key)).find(Boolean);
  const icons = (heads.find((h) => h.icons?.length)?.icons ?? []).map((i) => ({ ...i, href: assetMap.get(i.href) ?? i.href }));
  return {
    ...(new Set(heads.map((h) => h.lang)).size === 1 ? { lang: heads[0].lang } : {}),
    icons: icons.length || !fallback ? icons : [{ rel: 'icon', href: fallback }],
    siteName: first('og:site_name'), xHandle: first('twitter:site'), ogUrl: heads.some((h) => tag(h, 'og:url') !== undefined),
  };
}

// The editor's own fields: each one's prop, type and guarded tag (headSeo.ts SPECS). Title and description were props already.
const FIELDS = PAGE_SEO_FIELDS.map(seoFieldTag);
const EXTRA = FIELDS.filter((f) => f.prop !== 'title' && f.prop !== 'description');
export const SEO_PROPS = [...EXTRA.map((f) => `${f.prop}?: ${f.bool ? 'boolean' : 'string'}`), 'meta?: Meta[]'].join('; ');
export const SEO_NAMES = [...EXTRA.map((f) => f.prop), 'meta = []'].join(', ');

/** The lines of the layout's <head> after charset and viewport. */
export function headTags(site: SiteHead): string[] {
  return [
    ...FIELDS.map((f) => f.tag),
    // Never a frozen copy of the old address: it follows the page (needs the site address, astro.config `site`).
    ...(site.ogUrl ? ['{Astro.site && <meta property="og:url" content={new URL(Astro.url.pathname, Astro.site).href} />}'] : []),
    '{meta.map((m) => <meta {...m} />)}',
    ...(site.siteName ? [siteHeadTag('siteName', site.siteName)] : []),
    ...(site.xHandle ? [siteHeadTag('xHandle', site.xHandle)] : []),
    ...site.icons.map((i) => `<link rel=${htmlAttr(i.rel)} href=${htmlAttr(i.href)}${i.type ? ` type=${htmlAttr(i.type)}` : ''}${i.sizes ? ` sizes=${htmlAttr(i.sizes)}` : ''} />`),
  ];
}

/** A page's SEO as attributes on its layout tag (string expressions: any text is safe). */
export function seoAttrs(seo: PageSeo): string {
  return EXTRA.map(({ prop }) => { const v = seo[prop as keyof PageSeo]; return typeof v === 'string' ? ` ${prop}={${JSON.stringify(v)}}` : v ? ` ${prop}` : ''; }).join('')
    + (seo.rest.length ? ` meta={${JSON.stringify(seo.rest)}}` : '');
}
