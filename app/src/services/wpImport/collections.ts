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

/** Every items node of a template (lists inside optional parts and elements too). */
const itemsOf = (ts: TChild[]): Array<Extract<TChild, { k: 'items' }>> => ts.flatMap((t) =>
  t.k === 'items' ? [t] : t.k === 'el' ? itemsOf(t.children) : t.k === 'opt' ? itemsOf([t.child]) : []);
/** The field of an item's first link (its identity). */
const firstHref = (t: TChild): string | undefined => (t.k === 'el' ? t.attrFields.href ?? t.children.map(firstHref).find(Boolean)
  : t.k === 'opt' ? firstHref(t.child) : undefined);
/** An item holds '' / false where it shows nothing: the same as no value. */
const norm = (v: unknown) => (v === '' || v === false ? undefined : v);
/** A collection's card (utils/cardFields shape); `first`/`last` when an item's look depends on its place in the list. */
const cardSource = (collection: string, markup: string, edge: boolean) => `---
import type { CollectionEntry } from 'astro:content';
type Props = { post: CollectionEntry<'${collection}'>${edge ? '; first?: boolean; last?: boolean' : ''} };
const { post${edge ? ', first, last' : ''} } = Astro.props;
---
${markup}
`;

interface Built {
  segment: string; name: string; Name: string; t: Template; fields: FieldDef[]; values: Array<Record<string, unknown>>;
  ids: string[]; group: SitePage[]; layoutProps: string;
  /** Lists (by name) that show other entries: whose, and the card that renders one. */
  links: Map<string, { target: Built; card: string; edge: boolean }>;
}

export function buildCollections(pages: SitePage[]): { files: Record<string, string>; entries: Set<number> } {
  const files: Record<string, string> = {};
  const entries = new Set<number>();
  const groups = new Map<string, number[]>();
  pages.forEach((p, i) => {
    const segs = p.route.split('/').filter(Boolean);
    if (segs.length >= 2) groups.set(segs[0], [...(groups.get(segs[0]) ?? []), i]);
  });

  // 1. Each URL group's template and entries.
  const built: Built[] = [];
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
    const group = idx.map((i) => pages[i]);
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
    built.push({ segment, name, Name: pascal(name), t, fields, values, layoutProps, group, links: new Map(),
      ids: group.map((p) => p.route.split('/').filter(Boolean).slice(1).join('/')) });
  }

  // 2. A list whose items link to another collection's entries holds their slugs: what it shows of an entry (the same in
  //    every list) is that entry's own field, and one card renders it. Kept only when every link is an entry and every
  //    entry shows alike everywhere — so each list renders exactly what was captured.
  const cardMarkup = new Map<string, string>(); // card name → markup
  for (const a of built) for (const node of itemsOf(a.t.root)) {
    const link = firstHref(node.item);
    if (!link) continue;
    const own = itemFields(node.item);
    const hrefs = a.values.flatMap((v) => (v[link] as string[] | undefined) ?? []);
    const idOf = (b: Built, href: string) => href.startsWith(`/${b.segment}/`) && href.endsWith('/') ? href.slice(b.segment.length + 2, -1) : '';
    const target = built.find((b) => hrefs.length > 0 && hrefs.every((h) => b.ids.includes(idOf(b, h))));
    if (!target) continue;
    const shown = new Map<string, Record<string, unknown>>();
    let alike = true;
    for (const v of a.values) ((v[link] as string[] | undefined) ?? []).forEach((h, i) => {
      const rec = shown.get(idOf(target, h)) ?? {};
      shown.set(idOf(target, h), rec);
      for (const f of own) {
        const x = norm((v[f] as unknown[] | undefined)?.[i]);
        if (f in rec && JSON.stringify(rec[f]) !== JSON.stringify(x)) alike = false;
        rec[f] = x;
      }
    });
    if (!alike) continue;
    const bind = new Map<string, string>([[link, `\`/${target.segment}/\${post.id}/\``]]);
    for (const f of own) {
      if (f === link) continue;
      // An entry's field fits when it agrees wherever both have a value (another list may have filled only some entries).
      const at = (id: string, g: string) => norm(target.values[target.ids.indexOf(id)][g]);
      const fitsField = (g: string) => [...shown].every(([id, rec]) => at(id, g) === undefined || JSON.stringify(at(id, g)) === JSON.stringify(rec[f]))
        && [...shown].some(([id, rec]) => rec[f] !== undefined && JSON.stringify(at(id, g)) === JSON.stringify(rec[f]));
      const prop = camelId(f.slice(node.field.length)) || 'value';
      let g = [prop, ...target.fields.map((x) => x.name)].find((n) => target.fields.some((x) => x.name === n) && fitsField(n));
      if (g) {
        for (const [id, rec] of shown) if (rec[f] !== undefined) target.values[target.ids.indexOf(id)][g] = rec[f];
        const def = target.fields.find((x) => x.name === g)!;
        def.optional = target.values.some((v) => v[g!] === undefined);
      } else {
        g = target.fields.some((x) => x.name === prop) ? `card${pascal(prop)}` : prop;
        for (let k = 2; target.fields.some((x) => x.name === g); k++) g = `card${pascal(prop)}${k}`;
        target.fields.push({ name: g, kind: a.fields.find((x) => x.name === f)?.of ?? 'text',
          optional: target.ids.some((id) => shown.get(id)?.[f] === undefined) });
        for (const [id, rec] of shown) if (rec[f] !== undefined) target.values[target.ids.indexOf(id)][g] = rec[f];
      }
      bind.set(f, `post.data.${g}`);
    }
    const markup = renderNode(toOut(node.item, (f) => bind.get(f)!, () => '') as OutNode, 0);
    let card = [...cardMarkup].find(([c, m]) => m === markup && c.startsWith(target.Name))?.[0];
    if (!card) {
      card = cardMarkup.has(`${target.Name}Card`) ? `${target.Name}${pascal(node.field)}Card` : `${target.Name}Card`;
      cardMarkup.set(card, markup);
      files[`src/components/${card}.astro`] = cardSource(target.name, markup, usesEdge(node.item));
    }
    // The list's own fields become one slug list where the first of them was.
    const at = a.fields.findIndex((x) => own.includes(x.name));
    a.fields = a.fields.filter((x) => !own.includes(x.name));
    a.fields.splice(at, 0, { name: node.field, kind: 'list', optional: false });
    for (const v of a.values) {
      v[node.field] = ((v[link] as string[] | undefined) ?? []).map((h) => idOf(target, h));
      own.forEach((f) => delete v[f]);
    }
    a.links.set(node.field, { target, card, edge: usesEdge(node.item) });
  }

  // 3. Files: entries, prose CSS, item components, the route, content.config.ts.
  const config: string[] = [];
  for (const { segment, name, Name, t, fields, values, ids, layoutProps, links } of built) {
    const rules = proseRules(t.entries.map((e) => e.body));
    const scope = `wp-prose-${name}`;
    ids.forEach((id, k) => {
      const front = fields.filter((f) => values[k][f.name] !== undefined).map((f) => `${f.name}: ${yaml(values[k][f.name], f)}`);
      files[`src/content/${name}/${id}.mdx`] = `---\n${front.join('\n')}\n---\n\n${toMdx(t.entries[k].body, rules)}`;
    });
    if (rules.size) files[`src/styles/${scope}.css`] = proseCss(scope, rules);

    // One component per list item; the route maps the entry's list fields onto it. A list of other entries: their cards.
    const components: string[] = [];
    const items = (node: Extract<TChild, { k: 'items' }>) => {
      const linked = links.get(node.field);
      if (linked) {
        const at = linked.edge ? ' first={i === 0} last={i === all.length - 1}' : '';
        return `post.data.${node.field}.map((id${linked.edge ? ', i, all' : ''}) => <${linked.card} post={${linked.target.name}ById.get(id)}${at} />)`;
      }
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
    const cards = [...new Set([...links.values()].map((l) => l.card))];
    const lookups = [...new Set([...links.values()].map((l) => l.target.name))];
    const route = `src/pages/${segment}/${ids.some((id) => id.includes('/')) ? '[...slug]' : '[slug]'}.astro`;
    files[route] = `---
import { getCollection, render } from 'astro:content';
import SiteLayout from '${up}layouts/SiteLayout.astro';
${components.map((c) => `import ${c} from '${up}components/${Name}/${c}.astro';\n`).join('')}${cards.map((c) => `import ${c} from '${up}components/${c}.astro';\n`).join('')}${rules.size ? `import '${up}styles/${scope}.css';\n` : ''}export async function getStaticPaths() {
  const ${name} = await getCollection('${name}');
  return ${name}.map((post) => ({ params: { slug: post.id }, props: { post } }));
}
const { post } = Astro.props;
const { Content } = await render(post);
${lookups.map((c) => `const ${c}ById = new Map((await getCollection('${c}')).map((entry) => [entry.id, entry]));\n`).join('')}---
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
