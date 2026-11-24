/**
 * WordPress import: post types → content collections, in the editor's own shapes (core/collections, utils/blogBinding):
 * `src/content.config.ts` (glob loader, flat zod schema), `src/content/<c>/<id>.mdx` entries, one
 * `src/pages/<c>/[slug].astro` route (getStaticPaths + render + <Content />, `post.data.*` bindings), one component per
 * list item (`src/components/<C>/…Item.astro`), and the bodies' prose CSS.
 */
import type { OutNode } from './decode';
import { renderNode } from './emit';
import { proseCss, proseRules, toMdx } from './mdx';
import { OWN_PARTS, fits, inferTemplate, type FieldDef, type Kind, type TChild, type Template } from './template';
import type { WpIr } from './types';

type Node = OutNode | string;
export interface SitePage { route: string; head: WpIr['head']; bodyClasses: string[]; active: string; content: Node[] }

const MIN_ENTRIES = 3;
const pascal = (s: string) => s.replace(/(^|[^a-zA-Z0-9])([a-zA-Z0-9])/g, (_m, _s, c: string) => c.toUpperCase());
const camelId = (s: string) => pascal(s).replace(/^./, (c) => c.toLowerCase()).replace(/^[^a-z]+/, '') || 'items';
const ZOD: Record<Kind, string> = { text: 'z.string()', url: 'z.string()', image: 'z.string()', html: 'z.string()', date: 'z.coerce.date()',
  boolean: 'z.boolean()', list: 'z.array(z.string())' };
const zod = (f: FieldDef) => `${f.kind === 'list' ? `z.array(${ZOD[f.of ?? 'text']})` : ZOD[f.kind]}${f.optional ? '.optional()' : ''}`;
// Dates (also inside lists) are written as ISO dates for z.coerce.date().
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Plain HTML for set:html values (no Astro syntax). */
const html = (nodes: Node[]): string => nodes.map((n) => {
  if (typeof n === 'string') return esc(n);
  if (n.raw) return n.raw;
  const attrs = (n.classes.length ? ` class="${esc(n.classes.join(' '))}"` : '') + Object.entries(n.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  return /^(img|br|hr|input)$/.test(n.tag) ? `<${n.tag}${attrs}>` : `<${n.tag}${attrs}>${html(n.children)}</${n.tag}>`;
}).join('');
const value = (v: unknown, f: FieldDef): unknown => (f.kind === 'html' ? html(v as Node[])
  : f.kind === 'list' && f.of === 'html' ? (v as Node[][]).map((x) => (Array.isArray(x) ? html(x) : '')) : v);
const yaml = (v: unknown, f: FieldDef) => (f.kind === 'date' ? String(v) : f.of === 'date' ? `[${(v as string[]).join(', ')}]` : JSON.stringify(value(v, f)));
const el = (tag: string, expr?: Record<string, string>, children: Node[] = []): OutNode => ({ tag, attrs: {}, classes: [], children, ...(expr ? { expr } : {}) });

/** The template as an element tree with Astro bindings (`#expr` / `#if` are rendered by emit.ts renderNode). */
function toOut(t: TChild, bind: (field: string) => string, items: (t: Extract<TChild, { k: 'items' }>) => string, scope?: string): Node {
  switch (t.k) {
    case 'lit': return t.s;
    case 'text': {
      const v = t.date ? `${bind(t.field)}.toLocaleDateString(${JSON.stringify(t.date.locale)}, ${JSON.stringify(t.date.options)})` : bind(t.field);
      return el('#expr', { value: [t.pre && JSON.stringify(t.pre), v, t.post && JSON.stringify(t.post)].filter(Boolean).join(' + ') });
    }
    case 'el': {
      const hasBody = t.children.some((c) => c.k === 'body');
      const expr: Record<string, string> = Object.fromEntries(Object.entries(t.attrFields).map(([a, f]) => [a, bind(f)]));
      if (t.active) {
        const href = t.attrFields.href ? bind(t.attrFields.href) : JSON.stringify(t.node.attrs.href ?? '');
        expr.class = `${href} === Astro.url.pathname ? ${JSON.stringify(t.active.on)} : ${JSON.stringify(t.active.normal)}`;
      }
      if (t.edge) expr.class = `${t.edge.at} ? ${JSON.stringify(t.edge.on)} : ${JSON.stringify(t.edge.normal)}`;
      const classes = hasBody && scope ? [...t.node.classes, scope] : t.node.classes;
      return { ...t.node, classes, ...(Object.keys(expr).length ? { expr } : {}), children: t.children.map((c) => toOut(c, bind, items, scope)) };
    }
    case 'opt': return el('#if', { cond: bind(t.field) }, [toOut(t.child, bind, items, scope)]);
    case 'items': return el('#expr', { value: items(t) });
    case 'body': return el('Content');
    case 'html': return el('Fragment', { 'set:html': bind(t.field) });
  }
}

const usesEdge = (t: TChild): boolean => (t.k === 'el' && (!!t.edge || t.children.some(usesEdge))) || (t.k === 'opt' && usesEdge(t.child));

/** Fields an items node's template uses (its list fields). */
function itemFields(t: TChild): string[] {
  if (t.k === 'text' || t.k === 'opt' || t.k === 'html') return [t.field, ...(t.k === 'opt' ? itemFields(t.child) : [])];
  if (t.k === 'el') return [...Object.values(t.attrFields), ...t.children.flatMap(itemFields)];
  return [];
}

/** Same prefix and suffix around the title on every entry → a template string instead of a field. */
function titleTemplate(t: Template, heads: string[]): string | null {
  const titles = t.entries.map((e) => e.values.title);
  if (!titles.every((v): v is string => typeof v === 'string' && v !== '')) return null;
  const at = heads.map((h, i) => h.indexOf(titles[i]));
  if (at.some((a) => a < 0)) return null;
  const pre = heads[0].slice(0, at[0]);
  const post = heads[0].slice(at[0] + titles[0].length);
  if (!heads.every((h, i) => h.slice(0, at[i]) === pre && h.slice(at[i] + titles[i].length) === post)) return null;
  const lit = (s: string) => s.replace(/[`\\$]/g, '\\$&');
  return `\`${lit(pre)}\${post.data.title}${lit(post)}\``;
}

export function buildCollections(pages: SitePage[]): { files: Record<string, string>; entries: Set<number> } {
  const files: Record<string, string> = {};
  const entries = new Set<number>();
  const groups = new Map<string, number[]>();
  pages.forEach((p, i) => {
    const segs = p.route.split('/').filter(Boolean);
    if (segs.length >= 2) groups.set(segs[0], [...(groups.get(segs[0]) ?? []), i]);
  });
  const config: string[] = [];
  for (const [segment, all] of groups) {
    // A page belongs only if it rebuilds exactly from the template and its entry; the rest stay pages, and the template
    // is inferred again from the pages that fit.
    let idx = all;
    let t: Template | null = null;
    for (let round = 0; round < 3 && idx.length >= MIN_ENTRIES; round++) {
      t = inferTemplate(idx.map((i) => ({ route: pages[i].route, content: pages[i].content })));
      if (!t) break;
      // An entry with more than OWN_PARTS parts of its own (HTML only it has) is a page designed differently.
      const own = (k: number) => t!.fields.filter((f) => f.kind === 'html' && t!.entries.every((e, j) => (j === k) === (e.values[f.name] !== undefined))).length;
      const keep = idx.filter((i, k) => !t!.outliers.includes(k) && own(k) <= OWN_PARTS && fits(t!, k, pages[i].route, pages[i].content));
      if (keep.length === idx.length) break;
      [idx, t] = [keep, null];
    }
    if (!t || idx.length < MIN_ENTRIES) continue;
    const name = camelId(segment);
    const Name = pascal(name);
    const group = idx.map((i) => pages[i]);
    const ids = group.map((p) => p.route.split('/').filter(Boolean).slice(1).join('/'));
    idx.forEach((i) => entries.add(i));

    // Head: the title as a template string when the pages wrap it alike; else seoTitle. Description per entry.
    const fields = [...t.fields];
    const values = t.entries.map((e) => ({ ...e.values }));
    const names = new Set(fields.map((f) => f.name));
    const addField = (wanted: string, kind: Kind, vals: unknown[]) => {
      let n = wanted;
      for (let k = 2; names.has(n); k++) n = `${wanted}${k}`;
      names.add(n);
      fields.push({ name: n, kind, optional: vals.some((v) => v === undefined || v === '') });
      vals.forEach((v, i) => { if (v !== undefined && v !== '') values[i][n] = v; });
      return n;
    };
    const titleExpr = titleTemplate(t, group.map((p) => p.head.title)) ?? `post.data.${addField('seoTitle', 'text', group.map((p) => p.head.title))}`;
    const description = `post.data.${addField('description', 'text', group.map((p) => p.head.description))}`;
    const [first] = group;
    // shortcut: lang, og meta, body classes and the active link come from the first entry; per-entry values if they differ.
    const layoutProps = `title={${titleExpr}} description={${description}} lang={${JSON.stringify(first.head.lang)}} `
      + `meta={${JSON.stringify(first.head.meta)}} bodyClass={${JSON.stringify(first.bodyClasses.join(' '))}}`
      + (first.active ? ` active={${JSON.stringify(first.active)}}` : '');

    // Entries.
    const rules = proseRules(t.entries.map((e) => e.body));
    const scope = `wp-prose-${name}`;
    group.forEach((_, k) => {
      const front = fields.filter((f) => values[k][f.name] !== undefined).map((f) => `${f.name}: ${yaml(values[k][f.name], f)}`);
      files[`src/content/${name}/${ids[k]}.mdx`] = `---\n${front.join('\n')}\n---\n\n${toMdx(t.entries[k].body, rules)}`;
    });
    if (rules.size) files[`src/styles/${scope}.css`] = proseCss(scope, rules);

    // One component per list item; the route maps the entry's list fields onto it.
    const components: string[] = [];
    const items = (node: Extract<TChild, { k: 'items' }>) => {
      const Comp = `${Name}${pascal(node.field)}Item`;
      const own = itemFields(node.item);
      const prop = (f: string) => camelId(f.slice(node.field.length)) || 'value';
      const kinds = new Map(fields.map((f) => [f.name, f.of ?? 'text']));
      const TYPE: Partial<Record<Kind, string>> = { boolean: 'boolean', date: 'Date' };
      const edge = usesEdge(node.item);
      const names = [...own.map(prop), ...(edge ? ['first', 'last'] : [])];
      const props = [...own.map((f) => `${prop(f)}?: ${TYPE[kinds.get(f)!] ?? 'string'}`), ...(edge ? ['first?: boolean', 'last?: boolean'] : [])].join('; ');
      const markup = renderNode(toOut(node.item, prop, items) as OutNode, 0);
      files[`src/components/${Name}/${Comp}.astro`] = names.length
        ? `---\ninterface Props { ${props} }\nconst { ${names.join(', ')} } = Astro.props;\n---\n${markup}\n`
        : `${markup}\n`;
      components.push(Comp);
      const at = edge ? ' first={i === 0} last={i === all.length - 1}' : '';
      return own.length
        ? `post.data.${own[0]}.map((_, i${edge ? ', all' : ''}) => <${Comp} ${own.map((f) => `${prop(f)}={post.data.${f}[i]}`).join(' ')}${at} />)`
        : `<${Comp} />`;
    };
    const body = t.root.map((c) => toOut(c, (f) => `post.data.${f}`, items, scope));
    const up = '../../';
    const route = `src/pages/${segment}/${ids.some((id) => id.includes('/')) ? '[...slug]' : '[slug]'}.astro`;
    files[route] = `---
import { getCollection, render } from 'astro:content';
import SiteLayout from '${up}layouts/SiteLayout.astro';
${components.map((c) => `import ${c} from '${up}components/${Name}/${c}.astro';\n`).join('')}${rules.size ? `import '${up}styles/${scope}.css';\n` : ''}export async function getStaticPaths() {
  const ${name} = await getCollection('${name}');
  return ${name}.map((post) => ({ params: { slug: post.id }, props: { post } }));
}
const { post } = Astro.props;
const { Content } = await render(post);
---
<SiteLayout ${layoutProps}>
${body.map((c) => (typeof c === 'string' ? `  ${c}` : renderNode(c, 1))).join('\n')}
</SiteLayout>
`;
    config.push(`const ${name} = defineCollection({
  loader: glob({ pattern: '**/[^_]*.{md,mdx}', base: './src/content/${name}' }),
  schema: z.object({
${fields.map((f) => `    ${f.name}: ${zod(f)},`).join('\n')}
  }),
});`);
  }
  if (config.length) {
    files['src/content.config.ts'] = `import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

${config.join('\n\n')}

export const collections = { ${config.map((c) => c.match(/^const (\w+)/)![1]).join(', ')} };
`;
  }
  return { files, entries };
}
