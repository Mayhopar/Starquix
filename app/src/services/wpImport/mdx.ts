/**
 * WordPress import: an entry body → MDX, written and read by the editor's own MDX stack (postmodel/postModel.ts).
 * Each element's most common class list across the collection is its prose rule (one CSS block, `@apply`, for elements
 * Markdown makes — they carry no class). Every block is checked by parsing it back: if the Markdown form reads as the
 * captured element (tag, look, attributes, text), it stays Markdown; else one-line JSX with its classes, checked the
 * same way; else the exact HTML. No content-specific rules: the parser decides.
 */
import type { PhrasingContent, Root, RootContent } from 'mdast';
import type { MdxJsxAttribute } from 'mdast-util-mdx-jsx';
import { mdxParser, stringifyBlockMdast } from '@/postmodel/postModel';
import type { OutNode } from './decode';
import { rawDecl, rawRule } from './classes';

type Node = OutNode | string;
const INLINE = new Set(['a', 'strong', 'em', 'code', 'img', 'br']);
const VOID = new Set(['img', 'br', 'hr', 'input']);
const key = (tag: string, parent?: string) =>
  (tag === 'code' && parent === 'pre') || (tag === 'p' && (parent === 'blockquote' || parent === 'li')) ? `${parent} > ${tag}` : tag;
const ruleOf = (rules: Map<string, string[]>, tag: string, parent?: string) => rules.get(key(tag, parent)) ?? [];

export function proseRules(bodies: Node[][]): Map<string, string[]> {
  const counts = new Map<string, Map<string, number>>();
  const walk = (n: Node, parent?: string) => {
    if (typeof n === 'string') return;
    const k = key(n.tag, parent);
    const c = counts.get(k) ?? new Map<string, number>();
    c.set(n.classes.join(' '), (c.get(n.classes.join(' ')) ?? 0) + 1);
    counts.set(k, c);
    n.children.forEach((ch) => walk(ch, n.tag));
  };
  bodies.flat().forEach((n) => walk(n));
  return new Map([...counts].map(([k, c]) => [k, [...c].sort((a, b) => b[1] - a[1])[0][0].split(' ').filter(Boolean)]));
}

export function proseCss(scope: string, rules: Map<string, string[]>): string {
  // Tailwind classes by @apply; a value only a raw class carries (classes.ts) is its own declaration (@apply can't).
  const lines = [...rules].filter(([, c]) => c.length).flatMap(([k, c]) => {
    const selector = `:where(.${scope}) :where(${k}):not([class])`;
    const tailwind = c.filter((x) => !rawDecl(x));
    return [...(tailwind.length ? [`${selector} { @apply ${tailwind.join(' ')}; }`] : []), ...c.flatMap((x) => rawRule(x, selector) ?? [])];
  });
  return `/* WordPress import: the look of Markdown elements in this collection's bodies (their most common classes). */\n${lines.join('\n')}\n`;
}

/** Adjacent alike inline elements (<strong>a </strong><strong>b</strong>) are one, adjacent texts too: same look. */
function merged(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (typeof n === 'string' && typeof prev === 'string') { out[out.length - 1] = prev + n; continue; }
    if (typeof n !== 'string' && prev && typeof prev !== 'string' && INLINE.has(n.tag) && !VOID.has(n.tag) && !n.expr && !n.raw && !prev.expr
      && prev.tag === n.tag && prev.classes.join(' ') === n.classes.join(' ') && JSON.stringify(prev.attrs) === JSON.stringify(n.attrs)) {
      out[out.length - 1] = { ...prev, children: merged([...prev.children, ...n.children]) };
      continue;
    }
    out.push(typeof n === 'string' ? n : { ...n, children: merged(n.children) });
  }
  return out;
}

// ── The intended Markdown form ───────────────────────────────────────────────────────────────────────────────────
/** A text the parser reads back as itself stays text; else (GFM autolinks a bare www.…, whatever escaping) it is a
 *  string expression, which no parser reads into. Decided by parsing, not by patterns. */
const textSafe = new Map<string, boolean>();
/** Does `value` read back as itself? `sep` is what surrounds it in place (a word: spaces), so context-bound syntax counts. */
const safe = (value: string, sep = ''): boolean => {
  const probe = `x${sep}${value}${sep}x`; // x…x: a paragraph trims its edges
  let ok = textSafe.get(probe);
  if (ok === undefined) {
    try {
      const back = (mdxParser.parse(stringifyBlockMdast({ type: 'paragraph', children: [{ type: 'text', value: probe }] })) as Root).children;
      ok = back.length === 1 && back[0].type === 'paragraph' && back[0].children.length === 1
        && back[0].children[0].type === 'text' && back[0].children[0].value === probe;
    } catch { ok = false; }
    textSafe.set(probe, ok);
  }
  return ok;
};
const expression = (value: string): PhrasingContent => ({ type: 'mdxTextExpression', value: JSON.stringify(value) });
/** Text as text where it reads back as itself, word by word; only the words that don't become expressions. */
function text(value: string): PhrasingContent[] {
  if (value.includes('\n')) return [expression(value)];
  if (safe(value)) return [{ type: 'text', value }];
  const out: PhrasingContent[] = [];
  let plain = '';
  for (const part of value.split(/(\s+)/)) {
    if (part === '' || /^\s+$/.test(part) || safe(part, ' ')) { plain += part; continue; }
    if (plain) out.push({ type: 'text', value: plain });
    plain = '';
    out.push(expression(part));
  }
  if (plain) out.push({ type: 'text', value: plain });
  return out;
}
const attributes = (n: OutNode): MdxJsxAttribute[] => [{ type: 'mdxJsxAttribute', name: 'class', value: n.classes.join(' ') },
  ...Object.entries(n.attrs).map(([name, value]): MdxJsxAttribute => ({ type: 'mdxJsxAttribute', name, value }))];
function jsxPhrasing(n: Node): PhrasingContent[] {
  if (typeof n === 'string') return text(n);
  return [{ type: 'mdxJsxTextElement', name: n.tag, attributes: attributes(n), children: n.children.flatMap(jsxPhrasing) }];
}
function phrasing(nodes: Node[], rules: Map<string, string[]>, parent: string): PhrasingContent[] {
  return nodes.flatMap((n): PhrasingContent[] => {
    if (typeof n === 'string') return text(n);
    const plain = INLINE.has(n.tag) && !n.raw && n.classes.join(' ') === ruleOf(rules, n.tag, parent).join(' ');
    const only = (...ok: string[]) => Object.keys(n.attrs).every((a) => ok.includes(a));
    const sole = n.children.length === 1 && typeof n.children[0] === 'string' ? n.children[0] : null;
    if (plain && n.tag === 'a' && only('href')) return [{ type: 'link', url: n.attrs.href ?? '', children: phrasing(n.children, rules, 'a') }];
    if (plain && n.tag === 'strong' && only()) return [{ type: 'strong', children: phrasing(n.children, rules, 'strong') }];
    if (plain && n.tag === 'em' && only()) return [{ type: 'emphasis', children: phrasing(n.children, rules, 'em') }];
    if (plain && n.tag === 'code' && only() && sole !== null) return [{ type: 'inlineCode', value: sole }];
    if (plain && n.tag === 'img' && only('src', 'alt')) return [{ type: 'image', url: n.attrs.src ?? '', alt: n.attrs.alt ?? '' }];
    if (plain && n.tag === 'br' && only()) return [{ type: 'break' }];
    return jsxPhrasing(n);
  });
}
function markdown(n: OutNode, rules: Map<string, string[]>): RootContent | null {
  if (n.raw || Object.keys(n.attrs).length || n.classes.join(' ') !== ruleOf(rules, n.tag).join(' ')) return null;
  const kids = n.children.filter((c) => typeof c !== 'string' || c.trim());
  const h = n.tag.match(/^h([1-6])$/);
  if (n.tag === 'p') return { type: 'paragraph', children: phrasing(n.children, rules, 'p') };
  if (h) return { type: 'heading', depth: +h[1] as 1, children: phrasing(n.children, rules, n.tag) };
  if (n.tag === 'hr') return { type: 'thematicBreak' };
  if ((n.tag === 'ul' || n.tag === 'ol') && kids.every((li) => typeof li !== 'string' && li.tag === 'li')) {
    return { type: 'list', ordered: n.tag === 'ol', spread: false, children: (kids as OutNode[]).map((li) =>
      ({ type: 'listItem', spread: false, children: [{ type: 'paragraph', children: phrasing(li.children, rules, 'li') }] })) };
  }
  if (n.tag === 'blockquote' && kids.every((p) => typeof p !== 'string' && p.tag === 'p')) {
    return { type: 'blockquote', children: (kids as OutNode[]).map((p) => ({ type: 'paragraph', children: phrasing(p.children, rules, 'p') })) };
  }
  const code = kids[0];
  if (n.tag === 'pre' && kids.length === 1 && typeof code !== 'string' && code.tag === 'code' && code.children.every((c) => typeof c === 'string')) {
    return { type: 'code', value: (code.children as string[]).join('').replace(/\n$/, '') };
  }
  return null;
}

// ── Reading a block back as the elements it renders ─────────────────────────────────────────────────────────────
const el = (tag: string, classes: string[], children: Node[], attrs: Record<string, string> = {}): OutNode => ({ tag, attrs, classes, children });
function rendered(m: RootContent | PhrasingContent, rules: Map<string, string[]>, parent: string): Node[] | null {
  const kids = (c: Array<RootContent | PhrasingContent>, p: string): Node[] | null => {
    const out: Node[] = [];
    for (const x of c) { const r = rendered(x, rules, p); if (!r) return null; out.push(...r); }
    return out;
  };
  const md = (tag: string, children: Array<RootContent | PhrasingContent>, attrs: Record<string, string> = {}) => {
    const c = kids(children, tag);
    return c && [el(tag, ruleOf(rules, tag, parent), c, attrs)];
  };
  switch (m.type) {
    case 'text': return [m.value];
    case 'paragraph': {
      // MDX unwraps a paragraph that holds only JSX and expressions (remark-mdx's unravel): it renders no <p>.
      const only = m.children.every((c) => c.type === 'mdxJsxTextElement' || c.type === 'mdxTextExpression' || (c.type === 'text' && !c.value.trim()));
      return only ? kids(m.children.filter((c) => c.type !== 'text'), parent) : md('p', m.children);
    }
    case 'heading': return md(`h${m.depth}`, m.children);
    case 'strong': return md('strong', m.children);
    case 'emphasis': return md('em', m.children);
    case 'link': return md('a', m.children, { href: m.url });
    case 'inlineCode': return [el('code', ruleOf(rules, 'code', parent), [m.value])];
    case 'image': return [el('img', ruleOf(rules, 'img', parent), [], { src: m.url, alt: m.alt ?? '' })];
    case 'break': return [el('br', ruleOf(rules, 'br', parent), [])];
    case 'thematicBreak': return [el('hr', ruleOf(rules, 'hr', parent), [])];
    case 'code': return [el('pre', ruleOf(rules, 'pre'), [el('code', ruleOf(rules, 'code', 'pre'), [m.value])])];
    case 'blockquote': return md('blockquote', m.children);
    case 'list': {
      if (m.spread || m.children.some((li) => li.spread)) return null;
      const items = m.children.map((li) => {
        const inner = li.children.length === 1 && li.children[0].type === 'paragraph' ? kids(li.children[0].children, 'li') : null; // tight: no <p>
        return inner && el('li', ruleOf(rules, 'li', m.ordered ? 'ol' : 'ul'), inner);
      });
      return items.every(Boolean) ? [el(m.ordered ? 'ol' : 'ul', ruleOf(rules, m.ordered ? 'ol' : 'ul'), items as OutNode[])] : null;
    }
    case 'mdxJsxFlowElement': case 'mdxJsxTextElement': {
      const attrs: Record<string, string> = {};
      let classes: string[] = [];
      for (const a of m.attributes) {
        if (a.type !== 'mdxJsxAttribute' || (a.value !== null && a.value !== undefined && typeof a.value !== 'string')) return null;
        if (a.name === 'class') classes = (a.value ?? '').split(' ').filter(Boolean); else attrs[a.name] = a.value ?? '';
      }
      const c = kids(m.children as Array<RootContent | PhrasingContent>, m.name ?? '');
      return c && m.name ? [el(m.name, classes, c, attrs)] : null;
    }
    case 'mdxTextExpression': case 'mdxFlowExpression':
      try { const v = JSON.parse(m.value); return typeof v === 'string' ? [v] : null; } catch { return null; }
    default: return null;
  }
}
/** Same element as far as the page shows: tag, classes, attributes, text (a block's edge whitespace and a code block's
 *  final newline don't render). */
const canon = (nodes: Node[], edge = true): string => {
  const ms = merged(nodes);
  return JSON.stringify(ms.map((n, i) => {
    if (typeof n !== 'string') return [n.tag, n.classes.join(' '), n.attrs, canon(n.children, !INLINE.has(n.tag))];
    let s = n.replace(/\n$/, '');
    if (edge && i === 0) s = s.trimStart();
    if (edge && i === ms.length - 1) s = s.trimEnd();
    return s;
  }));
};
function readsAs(text: string, original: OutNode, rules: Map<string, string[]>): boolean {
  let root: Root;
  try { root = mdxParser.parse(text) as Root; } catch { return false; }
  if (root.children.length !== 1) return false;
  const back = rendered(root.children[0], rules, '');
  return !!back && canon(back) === canon([original]);
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// A one-element paragraph serializes on one line; it reads back as that element with inline content.
const jsxBlock = (n: OutNode) => stringifyBlockMdast({ type: 'paragraph', children: jsxPhrasing(n) });
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const html = (n: Node): string => {
  if (typeof n === 'string') return esc(n);
  if (n.raw) return n.raw;
  const attrs = ` class="${esc(n.classes.join(' '))}"` + Object.entries(n.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  return VOID.has(n.tag) ? `<${n.tag}${attrs}>` : `<${n.tag}${attrs}>${n.children.map(html).join('')}</${n.tag}>`;
};

function block(n: Node, rules: Map<string, string[]>): string {
  if (typeof n === 'string') return n.trim() ? stringifyBlockMdast({ type: 'paragraph', children: text(n.trim()) }) : '';
  const node = merged([n])[0] as OutNode;
  const md = markdown(node, rules);
  if (md) { const out = stringifyBlockMdast(md); if (readsAs(out, node, rules)) return out; }
  if (!node.raw) { const out = jsxBlock(node); if (readsAs(out, node, rules)) return out; }
  return `<Fragment set:html={${JSON.stringify(html(node))}} />`; // exact, whatever the content
}

export function toMdx(body: Node[], rules: Map<string, string[]>): string {
  return `${body.map((n) => block(n, rules)).filter(Boolean).join('\n\n')}\n`;
}
