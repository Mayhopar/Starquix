/**
 * What a piece of an Astro template borrows from the file around it.
 *
 * Moving a layer into its own component file moves only its markup. The names
 * that markup reads stay behind: an `<Icon />` needs the page's import, an
 * `{item.title}` needs the loop's variable. Without them the new component
 * throws ("Icon is not defined") and the whole page goes blank. The imports go
 * along with the markup; the variables are passed to it as props.
 */
import { astroPropsRead, IDENTIFIER, identifiersRead, maskSourceText } from '@/core/manifest/sourceText';
import { scanTemplate, splitFrontmatter, type Span, type Tag } from '@/store/seo/astroScan';
import { resolveImportPath } from '@/utils/blogBinding';
import { escapeRegex } from '@/utils/regex';

export interface ImportedName {
  /** The local name the file uses. */
  name: string;
  spec: string;
  /** `import <clause> from 'spec'` for this one name. */
  clause: string;
  /** The whole statement in the file. `only`: it imports nothing but this name. */
  statement: Span;
  only: boolean;
}

export interface Borrowed {
  imports: ImportedName[];
  /** Frontmatter and loop variables, in the order the markup reads them. */
  names: string[];
  /** `Astro.props.title` → title. */
  astroProps: string[];
  /** `Astro.props` read as a whole (`{...Astro.props}`). */
  allProps: boolean;
  /** The element stands in an expression: one of `names` may be a loop's. */
  looped: boolean;
}

/** The names a code fragment declares: variables (every declarator), functions, classes, arrow parameters. */
function declaredIn(code: string): Set<string> {
  const masked = maskSourceText(code, true);
  const out = new Set<string>();
  const add = (pattern: string) => { for (const name of identifiersRead(pattern)) out.add(name); };
  for (const m of masked.matchAll(new RegExp(`\\b(?:function\\s*\\*?|class)\\s+(${IDENTIFIER})`, 'g'))) out.add(m[1]);
  for (const m of masked.matchAll(new RegExp(`(?:\\(((?:[^()]|\\([^()]*\\))*)\\)|(?<![\\w$.])(${IDENTIFIER}))\\s*=>`, 'g'))) add(m[1] ?? m[2]);
  for (const m of masked.matchAll(/\bfunction\b[^(]*\(((?:[^()]|\([^()]*\))*)\)/g)) add(m[1]);
  for (const m of masked.matchAll(/\b(?:const|let|var)\s+/g)) {
    // Declarator by declarator: `a = 1, { b, c: d } = e, f`.
    let start = m.index + m[0].length, depth = 0, target = true;
    for (let i = start; i <= masked.length; i++) {
      const ch = masked[i];
      const end = i === masked.length || (depth === 0 && (ch === ';' || (ch === '\n' && !/[,=]\s*$/.test(masked.slice(start, i)) && !/^\s*[,=.?:&|+*/-]/.test(masked.slice(i)))));
      if (depth === 0 && target && (end || ch === ',' || (ch === '=' && masked[i + 1] !== '='))) {
        // A type annotation is no binding: `items: Item[] = …`.
        add(masked.slice(start, i).replace(/^(\s*(?:[\w$]+|[{[][\s\S]*[}\]]))\s*:[\s\S]*$/, '$1'));
        target = false;
      }
      if (end || depth < 0) break;
      if (ch === ',' && depth === 0) { start = i + 1; target = true; }
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth--;
    }
  }
  return out;
}

/** Every name a file's frontmatter imports. */
export function importedNames(source: string): ImportedName[] {
  const fm = splitFrontmatter(source);
  if (!fm) return [];
  const code = maskSourceText(fm.code, true);
  const out: ImportedName[] = [];
  for (const m of maskSourceText(fm.code).matchAll(/\bimport\s+(?!type\b)([^'"`;]+?)\s*\bfrom\s*(['"])([^'"\r\n]+)\2[ \t]*;?/g)) {
    if (!code.startsWith('import', m.index)) continue; // inside a string
    const start = fm.codeStart + m.index;
    const statement = { start, end: start + m[0].length };
    const found: Array<{ name: string; clause: string }> = [];
    const [, first, rest = ''] = new RegExp(`^(${IDENTIFIER})?\\s*,?\\s*([\\s\\S]*)$`).exec(m[1].trim()) ?? [];
    if (first) found.push({ name: first, clause: first });
    const namespace = new RegExp(`^\\*\\s*as\\s+(${IDENTIFIER})$`).exec(rest.trim());
    if (namespace) found.push({ name: namespace[1], clause: `* as ${namespace[1]}` });
    for (const part of /^\{([\s\S]*)\}$/.exec(rest.trim())?.[1].split(',') ?? []) {
      const [imported, alias] = part.trim().split(/\s+as\s+/);
      if (new RegExp(`^${IDENTIFIER}$`).test(imported)) found.push({ name: alias ?? imported, clause: `{ ${part.trim()} }` });
    }
    for (const f of found) out.push({ ...f, spec: m[3], statement, only: found.length === 1 });
  }
  return out;
}

/** Is `name` written in `text` as a whole identifier? */
export const mentions = (text: string, name: string) => new RegExp(`(^|[^\\w$])${escapeRegex(name)}(?![\\w$])`).test(text);

/** What an import names: a project file, or a package as written.
 *  ponytail: relative paths and the `@/`, `~/` → src/ convention; other aliases stay as written. */
export const importTarget = (file: string, spec: string) =>
  /^\.\.?\//.test(spec) ? resolveImportPath(file, spec) : spec.replace(/^[@~]\//, 'src/').replace(/^\//, '');

/** Every name `file` imports, with what it names. */
export const importTargets = (source: string, file: string) =>
  new Map(importedNames(source).map(i => [i.name, importTarget(file, i.spec)]));

/** The code of a template fragment: expressions in text and in attributes. */
function codeOf(markup: string): { code: string[]; tags: Tag[] } {
  const { tags, code } = scanTemplate(markup);
  return { tags, code: [
    ...tags.flatMap(tag => tag.attrs.flatMap(a =>
      a.kind === 'template' ? [`\`${a.value}\``] : a.kind === 'quoted' || a.kind === 'empty' ? [] : [a.value])),
    ...code.map(span => markup.slice(span.start, span.end)),
  ] };
}

/** The names a file's frontmatter binds: a new import must not reuse one. */
export function boundNames(source: string): Set<string> {
  return new Set([...importedNames(source).map(i => i.name), ...declaredIn(splitFrontmatter(source)?.code ?? '')]);
}

/**
 * The identifier to import `importPath` under in a page whose source is `source`: the name an existing default import
 * of that same file already uses, else `name` when nothing in the frontmatter binds it, else `name2`, `name3`, …
 * A user's page may already import its own `Hero` from another folder (`../sections/Hero.astro`): the import writer
 * refuses a second binding of the same name, so the insert picks a free one instead.
 */
export function freeImportName(source: string, name: string, importPath: string): string {
  const own = importedNames(source).find(i => i.only && i.clause === i.name && i.spec === importPath);
  if (own) return own.name;
  const bound = boundNames(source);
  if (!bound.has(name)) return name;
  for (let i = 2; ; i++) if (!bound.has(`${name}${i}`)) return `${name}${i}`;
}

/** What the template element at `span` reads from the rest of `source`. */
export function borrowedBy(source: string, span: Span): Borrowed {
  const { code, tags } = codeOf(source.slice(span.start, span.end));
  const used = [...new Set([
    ...tags.map(t => t.name.split('.')[0]).filter((name, i) => /^[A-Z]/.test(name) || tags[i].name.includes('.')),
    ...code.flatMap(identifiersRead),
  ])];
  const imports = importedNames(source).filter(i => used.includes(i.name));

  // Declared around the element: in the frontmatter, or by a loop it stands in.
  const fm = splitFrontmatter(source);
  const around = declaredIn(fm?.code ?? '');
  const all = scanTemplate(source, fm?.templateStart ?? 0).tags;
  const own = all.find(t => t.start === span.start);
  for (let tag: Tag | undefined = own; tag; tag = all[tag.parent]) {
    if (tag.expr) for (const name of declaredIn(source.slice(tag.expr.start, tag.start))) around.add(name);
  }
  const names = used.filter(name => around.has(name) && !imports.some(i => i.name === name));

  const props = code.map(astroPropsRead);
  return { imports, names, astroProps: [...new Set(props.flatMap(p => p.names))].filter(name => !names.includes(name)),
    allProps: props.some(p => p.all), looped: !!own?.expr };
}
