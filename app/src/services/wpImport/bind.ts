/**
 * WordPress import: a template (template.ts) as an element tree with Astro bindings — what a collection's route, a
 * list item's component and the comments' component (comments.ts) are rendered from (emit.ts renderNode).
 */
import type { OutNode } from './decode';
import { edgeClasses } from './classes';
import type { TChild } from './template';

type Node = OutNode | string;
const el = (tag: string, expr?: Record<string, string>, children: Node[] = []): OutNode => ({ tag, attrs: {}, classes: [], children, ...(expr ? { expr } : {}) });

/** The template as an element tree with Astro bindings (`#expr` / `#if` are rendered by emit.ts renderNode). */
export function toOut(t: TChild, bind: (field: string) => string, items: (t: Extract<TChild, { k: 'items' }>) => string, scope?: string,
  wrapped = false): Node {
  switch (t.k) {
    case 'lit': return t.s;
    case 'text': {
      // A date in the editor's field shape (utils/cardFields): `{f && new Date(f).toLocaleDateString(…)}`.
      const f = bind(t.field);
      const shown = t.date ? `new Date(${f}).toLocaleDateString(${JSON.stringify(t.date.locale)}, ${JSON.stringify(t.date.options)})` : f;
      if (!t.pre && !t.post) return el('#expr', { value: t.date ? `${f} && ${shown}` : f });
      return el('#expr', { value: `${f} ? ${[t.pre && JSON.stringify(t.pre), shown, t.post && JSON.stringify(t.post)].filter(Boolean).join(' + ')} : ""` });
    }
    case 'el': {
      const hasBody = t.children.some((c) => c.k === 'body');
      const expr: Record<string, string> = Object.fromEntries(Object.entries(t.attrFields).map(([a, f]) => [a, bind(f)]));
      if (t.active) {
        const href = t.attrFields.href ? bind(t.attrFields.href) : JSON.stringify(t.node.attrs.href ?? '');
        expr.class = `${href} === Astro.url.pathname ? ${JSON.stringify(t.active.on)} : ${JSON.stringify(t.active.normal)}`;
      }
      const own = t.edge ? edgeClasses(t.edge, wrapped) : t.node.classes;
      const classes = hasBody && scope ? [...own, scope] : own;
      if (hasBody && scope && expr.class) expr.class = `(${expr.class}) + ${JSON.stringify(` ${scope}`)}`; // an expression is the whole class: the scope goes into it
      return { ...t.node, classes, ...(Object.keys(expr).length ? { expr } : {}), children: t.children.map((c) => toOut(c, bind, items, scope, wrapped)) };
    }
    case 'opt': return el('#if', { cond: bind(t.field) }, [toOut(t.child, bind, items, scope, wrapped)]);
    case 'items': return el('#expr', { value: items(t) });
    case 'body': return el('Content');
    case 'html': return el('Fragment', { 'set:html': bind(t.field) });
  }
}

/** Fields an items node's template uses (its list fields). */
export function itemFields(t: TChild): string[] {
  if (t.k === 'text' || t.k === 'opt' || t.k === 'html') return [t.field, ...(t.k === 'opt' ? itemFields(t.child) : [])];
  if (t.k === 'el') return [...Object.values(t.attrFields), ...t.children.flatMap(itemFields)];
  return [];
}
