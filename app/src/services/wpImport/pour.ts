/**
 * WordPress import: a record of the site's data as the copy holds it (growth ledger, S). The captured samples say how a
 * post looks; here is what turns any other record into the same: where a sample's body is (found by the record's own
 * words), a record's HTML as elements with the look its kind has in the samples, and the facts a field's recipe is
 * written from (learn.ts).
 */
import { ATTRS, DROP, KEEP, localHref, scrubSvg, type OutNode } from './decode';
import { kindOf, textOf, type Term, type WpRecord } from './siteContent';
import { BODY } from './template';
import { key as ruleKey } from './mdx';
import type { Facts } from './learn';
import { escapeHtml } from '@/utils/escapeHtml';
import { sanitizeUrl } from '@/utils/sanitizeUrl';

type Node = OutNode | string;

/** What a text says, whatever its spaces, quotes and entities: its letters and digits. */
export const lettersOf = (s: string) => s.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
const said = (nodes: Node[]): string => nodes.map((n) => (typeof n === 'string' ? n : n.raw !== undefined ? '' : said(n.children))).join(' ');
const key = (nodes: Node[]) => lettersOf(said(nodes));
/** A record's HTML as a document's body, without what never shows. */
function parse(html: string): HTMLElement {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  body.querySelectorAll('script, style, noscript, template').forEach((e) => e.remove());
  return body;
}
const tagOf = (e: Element) => { const tag = e.tagName.toLowerCase(); return KEEP.has(tag) ? tag : 'div'; };
/** The kind of an element of the data: its tag — under its parent where the prose rules tell them apart (a paragraph in
 *  a quote, in a list item) — its classes, its own style. */
const kind = (e: Element, parent?: string) => kindOf(ruleKey(tagOf(e), parent), e.getAttribute('class') ?? '') + (e.getAttribute('style') ? `|${e.getAttribute('style')!.replace(/\s+/g, '')}` : '');

// ── Where the body is in a captured page (S13) ─────────────────────────────────────────────────────────────────────
// Fewer letters than this could be anywhere in a page (a title, a caption).
const LEAST = 40;

/** The page with its body set aside: `content` has the marker (template.ts BODY) where the run was. null: not found. */
export function findBody(content: Node[], html: string): { content: Node[]; body: Node[] } | null {
  const api = parse(html);
  const K = lettersOf(api.textContent ?? '');
  if (K.length < LEAST || !key(content).includes(K)) return null;
  // The chain of elements that each hold all of it, outermost first; `home`: the children it is among at the end.
  const chain: OutNode[] = [];
  let home = content;
  for (;;) {
    const inner = home.find((c): c is OutNode => typeof c !== 'string' && c.raw === undefined && key(c.children).includes(K));
    if (!inner) break;
    chain.push(inner);
    home = inner.children;
  }
  const top = [...api.childNodes].filter((n) => n.nodeType === 1 || (n.nodeType === 3 && n.textContent!.trim()));
  const worded = top.filter((n) => lettersOf(n.textContent ?? ''));
  let from: number;
  let to: number;
  if (worded.length === 1 && worded[0].nodeType === 1) {
    // Content of one element: that element — the captured chain ends as the element's own chain does.
    let own = 1;
    for (let e = worded[0] as Element; ; own++) {
      const next = [...e.children].find((c) => lettersOf(c.textContent ?? '') === K);
      if (!next) break;
      e = next;
    }
    const x = chain[chain.length - own];
    if (!x || x.tag !== tagOf(worded[0] as Element) || key(x.children) !== K) return null;
    home = chain.length > own ? chain[chain.length - own - 1].children : content;
    from = home.indexOf(x);
    to = from + 1;
  } else {
    from = 0;
    to = home.length;
    while (to - from > 1 && key(home.slice(from + 1, to)).includes(K)) from++;
    while (to - from > 1 && key(home.slice(from, to - 1)).includes(K)) to--;
  }
  // Text-less blocks at the content's edges (a leading picture) go with it, as many as the content has.
  const silent = (n: Node | undefined) => n !== undefined && typeof n !== 'string' && !key([n]);
  for (let k = top.indexOf(worded[0]); k > 0 && silent(home[from - 1]); k--) from--;
  for (let k = top.length - 1 - top.indexOf(worded[worded.length - 1]); k > 0 && silent(home[to]); k--) to++;
  const body = home.slice(from, to);
  const swap = (nodes: Node[]): Node[] => (nodes === home ? [...home.slice(0, from), { tag: BODY, attrs: {}, classes: [], children: [] }, ...home.slice(to)]
    : nodes.map((n) => (typeof n !== 'string' && (chain.includes(n)) ? { ...n, children: swap(n.children) } : n)));
  return { content: swap(content), body };
}

// ── A record's HTML as elements (S16–S18) ───────────────────────────────────────────────────────────────────────────
const BLOCK = new Set(('address article aside blockquote details dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre '
  + 'section table tbody thead tfoot tr td th ul iframe video audio').split(' '));
const SIZED = new Set(['img', 'iframe', 'video']);
export interface Pouring { /** The record's address: what its relative links are told from. */ page: string; /** Absolute address → the copy's route. */ links: Map<string, string>;
  /** The classes of an element of this kind (learnLooks), else of its tag under that parent. */ look: (kind: string, tag: string, parent?: string) => string[] }

export function fromHtml(html: string, at: Pouring): Node[] {
  const absolute = (v: string) => { try { return new URL(v, at.page).href; } catch { return v; } };
  const walk = (parent: Element, pre: boolean): Node[] => {
    const kids = [...parent.childNodes];
    // Whitespace between blocks isn't content; inside a line it is one space.
    const blocks = kids.every((n) => (n.nodeType === 3 ? !n.textContent!.trim() : n.nodeType !== 1 || BLOCK.has((n as Element).tagName.toLowerCase())));
    return kids.flatMap((n): Node[] => {
      if (n.nodeType === 3) {
        const text = n.textContent ?? '';
        if (pre) return [text];
        return text.trim() ? [text.replace(/\s+/g, ' ')] : blocks || !text ? [] : [' '];
      }
      if (n.nodeType !== 1) return [];
      const e = n as Element;
      const name = e.tagName.toLowerCase();
      if (DROP.has(name)) return [];
      const tag = tagOf(e);
      const attrs: Record<string, string> = {};
      for (const { name: a, value } of [...e.attributes]) if (ATTRS.has(a) || (SIZED.has(tag) && (a === 'width' || a === 'height'))) attrs[a] = value;
      // A picture a lazy-loader holds back: its real address is beside the placeholder.
      const held = e.getAttribute('data-src') ?? e.getAttribute('data-lazy-src');
      if (tag === 'img' && held && (!attrs.src || attrs.src.startsWith('data:'))) attrs.src = held;
      if (attrs.href !== undefined) {
        const href = sanitizeUrl(attrs.href) === null ? null : attrs.href.startsWith('#') ? attrs.href : localHref(absolute(attrs.href), { linkMap: at.links }, at.page);
        if (href === null) delete attrs.href; else attrs.href = href;
      }
      for (const a of ['src', 'poster']) if (attrs[a] !== undefined) {
        attrs[a] = absolute(attrs[a]);
        if (!/^(https?:|data:image\/)/.test(attrs[a])) delete attrs[a];
      }
      if (attrs.srcset === undefined) delete attrs.sizes;
      const above = parent === root ? undefined : tagOf(parent);
      const classes = at.look(kind(e, above), tag, above);
      if (tag === 'svg') return [{ tag, attrs, classes, children: e.innerHTML ? [{ tag: '#raw', attrs: {}, classes: [], children: [], raw: scrubSvg(e.innerHTML) }] : [] }];
      return [{ tag, attrs, classes, children: walk(e, pre || tag === 'pre' || tag === 'textarea') }];
    });
  };
  const root = parse(html);
  return walk(root, false);
}

/** The look of each kind of element (S16): a sample's HTML and its captured body walked side by side — where both have
 *  the same elements in the same order, the captured one's classes are that kind's look; the most common wins. */
export function learnLooks(samples: Array<{ html: string; body: Node[] }>): Map<string, string[]> {
  const counts = new Map<string, Map<string, number>>();
  const walk = (data: Element[], shown: OutNode[], parent?: string) => {
    if (data.length !== shown.length) return; // a script added or wrapped something: nothing is told below here
    data.forEach((e, i) => {
      if (tagOf(e) !== shown[i].tag) return;
      const of = kind(e, parent);
      const looks = counts.get(of) ?? counts.set(of, new Map()).get(of)!;
      looks.set(shown[i].classes.join(' '), (looks.get(shown[i].classes.join(' ')) ?? 0) + 1);
      walk([...e.children].filter((c) => !DROP.has(c.tagName.toLowerCase())), shown[i].children.filter((c): c is OutNode => typeof c !== 'string' && c.raw === undefined), tagOf(e));
    });
  };
  for (const s of samples) walk([...parse(s.html).children], s.body.filter((c): c is OutNode => typeof c !== 'string'));
  return new Map([...counts].map(([k, looks]) => [k, [...looks].sort((a, b) => b[1] - a[1])[0][0].split(' ').filter(Boolean)]));
}

// ── Facts (S20) ────────────────────────────────────────────────────────────────────────────────────────────────────
const pad = (n: number) => String(n).padStart(2, '0');
/** The parts of a date on the site's clock (`2026-11-26T05:10:24`), named as WordPress's date formats name them — the
 *  ones it uses most first (a recipe takes the first that fits). */
export function dateFacts(iso: string, lang: string): Facts {
  const m = iso.match(/^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?)?/);
  if (!m) return {};
  const [Y, mo, d, H, i, s] = [m[1], +m[2], +m[3], +(m[4] ?? 0), m[5] ?? '00', m[6] ?? '00'];
  const day = new Date(Date.UTC(+Y, mo - 1, d));
  // A month's and a weekday's name are asked of Intl once a language (a formatter each time is slow at 46,000 comments).
  const name = (options: Intl.DateTimeFormatOptions) => {
    const key = `${lang} ${options.month ? `month ${options.month} ${mo}` : `weekday ${options.weekday} ${day.getUTCDay()}`}`;
    if (!named.has(key)) named.set(key, (() => { try { return day.toLocaleDateString(lang, { timeZone: 'UTC', ...options }); } catch { return day.toLocaleDateString('en-US', { timeZone: 'UTC', ...options }); } })());
    return named.get(key)!;
  };
  const g = H % 12 || 12;
  return { 'on.j': String(d), 'on.n': String(mo), 'on.Y': Y, 'on.g': String(g), 'on.G': String(H), 'on.i': i, 'on.a': H < 12 ? 'am' : 'pm', 'on.A': H < 12 ? 'AM' : 'PM',
    'on.F': name({ month: 'long' }), 'on.M': name({ month: 'short' }), 'on.l': name({ weekday: 'long' }), 'on.D': name({ weekday: 'short' }),
    'on.S': d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th',
    'on.d': pad(d), 'on.m': pad(mo), 'on.y': Y.slice(2), 'on.h': pad(g), 'on.H': pad(H), 'on.s': s };
}
const named = new Map<string, string>();
/** The families of facts a recipe may take whole (learn.ts): a date's parts. */
export const FAMILIES = ['on.'];

/** As PHP's rawurlencode writes it (WordPress's share links): encodeURIComponent leaves `!'()*`. */
const uri = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const hrefOf = (value: string) => { try { return new URL(value).href; } catch { return value; } };
/** Each fact also as an address holds it, as HTML writes it, and (an address) without its scheme or as a browser resolves it. */
export function withForms(facts: Facts): Facts {
  const out: Facts = { ...facts };
  for (const [name, value] of Object.entries(facts)) {
    if (!value || name.includes(':') || name.startsWith('on.')) continue;
    out[`${name}|uri`] = uri(value);
    out[`${name}|form`] = uri(value).replace(/%20/g, '+');
    out[`${name}|html`] = escapeHtml(value);
    if (/^https?:\/\//.test(value)) {
      out[`${name}|bare`] = value.replace(/^https?:\/\//, '');
      out[`${name}|href`] = hrefOf(value); // as a browser writes it back: a page's links are read resolved (`http://ex.com` → `http://ex.com/`)
    }
  }
  return out;
}
/** A yes/no as a fact: '1' or nothing. */
export const flag = (yes: unknown) => (yes ? '1' : '');
/** A term's facts — and where it stands in its list: a theme may write the first or the last differently (an icon, no comma). */
export const termFacts = (t: Term, k = 0, all: Term[] = [t]): Facts => ({ ...withForms({ name: t.name, link: t.link, slug: t.slug, id: String(t.id) }),
  'is:first': flag(k === 0), 'is:last': flag(k === all.length - 1) });

/** How many, as the language tells counts apart ("1 comment", "2 comments"; other languages have more classes). */
const plural = (n: number, lang: string) => { try { return n ? new Intl.PluralRules(lang).select(n) : 'zero'; } catch { return n === 1 ? 'one' : n ? 'other' : 'zero'; } };
export interface Neighbour { title: string; link: string; path: string }

/** `path`: the record's route in the copy; `comments`: how many it has; `prev`, `next`: the records before and after it by date. */
export function recordFacts(r: WpRecord, { path, lang, comments, prev, next }: { path: string; lang: string; comments: number; prev?: Neighbour; next?: Neighbour }): Facts {
  const first = Object.entries(r.terms).flatMap(([taxonomy, terms]): Array<[string, string]> => (terms[0]
    ? [[`${taxonomy}.name`, terms[0].name], [`${taxonomy}.link`, terms[0].link], [`${taxonomy}.slug`, terms[0].slug]] : []));
  const beside = (name: string, n?: Neighbour) => (n ? { [`${name}.title`]: n.title, [`${name}.link`]: n.link, [`${name}.path`]: n.path } : {});
  return { ...withForms({ title: r.title, link: r.link, path, slug: r.slug, id: String(r.id), date: r.date, day: r.date.slice(0, 10), modified: r.modified.slice(0, 10),
    excerpt: textOf(r.excerpt).trim(), author: r.author?.name ?? '', authorLink: r.author?.link ?? '', featured: r.featured?.url ?? '', featuredAlt: r.featured?.alt ?? '',
    comments: String(comments), ...Object.fromEntries(first), ...beside('prev', prev), ...beside('next', next) }), ...dateFacts(r.date, lang), format: r.format,
  ...Object.fromEntries(Object.entries(r.terms).map(([taxonomy, terms]) => [`has:${taxonomy}`, flag(terms.length)])),
  'has:comments': flag(comments), 'count:comments': plural(comments, lang), 'has:featured': flag(r.featured), 'has:title': flag(r.title), 'has:author': flag(r.author),
  'has:prev': flag(prev), 'has:next': flag(next) };
}
/** The facts a recipe may differ by (learn.ts `split`): the yes/no ones, then the format. */
export const splitsOf = (facts: Facts) => [...Object.keys(facts).filter((f) => f.includes(':')), 'format'];
/** Inside HTML only what is written as HTML may stand: a fact as HTML writes it, a number, a date's parts. */
export const forHtml = (facts: Facts): Facts => Object.fromEntries(Object.entries(facts)
  .filter(([name]) => name.endsWith('|html') || name.includes(':') || name.startsWith('on.') || ['id', 'depth', 'comments', 'day', 'format'].includes(name)));
/** A captured part as HTML, its files back at the addresses the site had them (`remote`): what a recipe is learned on. */
export const remoteHtml = (html: string, remote: (value: string) => string): string =>
  html.replace(/ (src|poster)="([^"]*)"/g, (_m, attr: string, value: string) => ` ${attr}="${escapeHtml(remote(value.replace(/&amp;/g, '&')))}"`);
