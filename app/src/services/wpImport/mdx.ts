/**
 * WordPress import: an entry body → MDX. Each element's most common class list across the collection is its prose rule
 * (one CSS block, `@apply`, for elements Markdown makes — they carry no class). An element that looks like its rule is
 * written as Markdown; one that doesn't stays JSX with its own classes (always a class attribute, so the rule skips it).
 */
import type { OutNode } from './decode';

type Node = OutNode | string;
const INLINE = new Set(['a', 'strong', 'b', 'em', 'i', 'code', 'img', 'br']);
const VOID = new Set(['img', 'br', 'hr', 'input']);
const key = (n: OutNode, parent?: string) =>
  (n.tag === 'code' && parent === 'pre') || (n.tag === 'p' && (parent === 'blockquote' || parent === 'li')) ? `${parent} > ${n.tag}` : n.tag;
const same = (n: OutNode, rules: Map<string, string[]>, parent?: string) =>
  !n.expr && !n.raw && n.classes.join(' ') === (rules.get(key(n, parent)) ?? []).join(' ');

export function proseRules(bodies: Node[][]): Map<string, string[]> {
  const counts = new Map<string, Map<string, number>>();
  const walk = (n: Node, parent?: string) => {
    if (typeof n === 'string') return;
    const k = key(n, parent);
    const c = counts.get(k) ?? new Map<string, number>();
    c.set(n.classes.join(' '), (c.get(n.classes.join(' ')) ?? 0) + 1);
    counts.set(k, c);
    n.children.forEach((ch) => walk(ch, n.tag));
  };
  bodies.flat().forEach((n) => walk(n));
  return new Map([...counts].map(([k, c]) => [k, [...c].sort((a, b) => b[1] - a[1])[0][0].split(' ').filter(Boolean)]));
}

export function proseCss(scope: string, rules: Map<string, string[]>): string {
  const lines = [...rules].filter(([, c]) => c.length)
    .map(([k, c]) => `:where(.${scope}) :where(${k}):not([class]) { @apply ${c.join(' ')}; }`);
  return `/* WordPress import: the look of Markdown elements in this collection's bodies (their most common classes). */\n${lines.join('\n')}\n`;
}

// JSX text: characters Markdown or MDX would read as syntax become character references.
const jsxText = (s: string) => s.replace(/[&<>{}*_`[\]#|~\\]/g, (c) => `&#${c.charCodeAt(0)};`);
const jsxAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
function jsx(n: Node): string {
  if (typeof n === 'string') return n.includes('\n') ? `{${JSON.stringify(n)}}` : jsxText(n); // one line: Markdown never reads it
  if (n.raw) return `<Fragment set:html={${JSON.stringify(n.raw)}} />`;
  const attrs = ` class="${jsxAttr(n.classes.join(' '))}"` + Object.entries(n.attrs).map(([k, v]) => ` ${k}="${jsxAttr(v)}"`).join('');
  if (VOID.has(n.tag)) return `<${n.tag}${attrs} />`;
  return `<${n.tag}${attrs}>${n.children.map(jsx).join('')}</${n.tag}>`;
}

const mdText = (s: string) => s.replace(/[\\`*_{}[\]<>#|~&!]/g, '\\$&');
/** Markdown emphasis needs its marks next to text: spaces move outside. */
const wrap = (mark: string, inner: string) => {
  const [, lead, core, trail] = inner.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
  return core ? `${lead}${mark}${core}${mark}${trail}` : inner;
};
/** Adjacent alike inline elements (<strong>a </strong><strong>b</strong>) are one: same look, cleaner Markdown. */
function merged(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (typeof n !== 'string' && typeof prev !== 'string' && prev && INLINE.has(n.tag) && !VOID.has(n.tag) && !n.expr && !n.raw && !prev.expr
      && prev.tag === n.tag && prev.classes.join(' ') === n.classes.join(' ') && JSON.stringify(prev.attrs) === JSON.stringify(n.attrs)) {
      out[out.length - 1] = { ...prev, children: [...prev.children, ...n.children] };
    } else out.push(n);
  }
  return out;
}

function inline(nodes: Node[], rules: Map<string, string[]>, parent: string): string | null {
  let out = '';
  const touches = (s: string) => out.endsWith('*') && s.startsWith('*'); // `**a***b*` is ambiguous Markdown
  for (const n of merged(nodes)) {
    if (typeof n === 'string') { if (n.includes('\n')) return null; out += mdText(n); continue; }
    const text = n.children.length === 1 && typeof n.children[0] === 'string' ? n.children[0] : null;
    const attrsOnly = (...ok: string[]) => Object.keys(n.attrs).every((a) => ok.includes(a));
    if (INLINE.has(n.tag) && same(n, rules, parent)) {
      if (n.tag === 'br') { out += '<br />'; continue; }
      if (n.tag === 'code' && text !== null && !/`|^\s|\s$|\n/.test(text) && attrsOnly()) { out += `\`${text}\``; continue; }
      if (n.tag === 'img' && attrsOnly('src', 'alt') && n.attrs.src) { out += `![${mdText(n.attrs.alt ?? '')}](${n.attrs.src.replace(/[()\s]/g, encodeURIComponent)})`; continue; }
      const inner = n.tag === 'code' || n.tag === 'img' ? null : inline(n.children, rules, n.tag);
      if (inner !== null && n.tag === 'a' && attrsOnly('href') && n.attrs.href) { out += `[${inner}](${n.attrs.href.replace(/[()\s]/g, encodeURIComponent)})`; continue; }
      const mark = n.tag === 'strong' || n.tag === 'b' ? '**' : n.tag === 'em' || n.tag === 'i' ? '*' : '';
      if (inner !== null && mark && attrsOnly() && !touches(wrap(mark, inner))) { out += wrap(mark, inner); continue; }
    }
    out += jsx(n);
  }
  return out;
}
/** A paragraph is one line: a leading list, heading or quote mark is escaped. */
const para = (s: string) => s.trim().replace(/^([-+=>]|\d+[.)])/, '\\$1');

function block(n: Node, rules: Map<string, string[]>): string {
  if (typeof n === 'string') return n.trim() ? (inline([n], rules, 'div') ?? jsx(n)) : '';
  if (same(n, rules)) {
    if (n.tag === 'p' && !Object.keys(n.attrs).length) { const s = inline(n.children, rules, 'p'); if (s !== null) return para(s); }
    const h = n.tag.match(/^h([1-6])$/);
    if (h && !Object.keys(n.attrs).length) { const s = inline(n.children, rules, n.tag); if (s !== null && !s.includes('<br')) return `${'#'.repeat(+h[1])} ${s.trim()}`; }
    if ((n.tag === 'ul' || n.tag === 'ol') && !Object.keys(n.attrs).length) {
      const items = n.children.filter((c) => typeof c !== 'string' || c.trim());
      const lines = items.map((li, i) => (typeof li !== 'string' && li.tag === 'li' && same(li, rules, n.tag) && !Object.keys(li.attrs).length
        && li.children.every((c) => typeof c === 'string' || INLINE.has(c.tag)) ? inline(li.children, rules, 'li') : null)
        ?.trim().replace(/^/, n.tag === 'ul' ? '- ' : `${i + 1}. `));
      if (lines.length && lines.every((l) => l !== undefined)) return lines.join('\n');
    }
    if (n.tag === 'pre' && n.children.length === 1 && typeof n.children[0] !== 'string') {
      const code = n.children[0];
      if (code.tag === 'code' && same(code, rules, 'pre') && code.children.every((c) => typeof c === 'string') && !Object.keys(code.attrs).length) {
        const text = (code.children as string[]).join('');
        const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
        return `${fence}\n${text.replace(/\n$/, '')}\n${fence}`;
      }
    }
    if (n.tag === 'hr') return '---';
  }
  return jsx(n);
}

export function toMdx(body: Node[], rules: Map<string, string[]>): string {
  return `${body.map((n) => block(n, rules)).filter(Boolean).join('\n\n')}\n`;
}
