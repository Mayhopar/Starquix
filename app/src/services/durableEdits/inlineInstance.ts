/**
 * Detach: one instance's values filled into its component's markup.
 *
 * `<Button label="Buy" />` becomes `<button>Buy</button>`, and `<Card post={post} />`
 * becomes `<div>{post.title}</div>`. Every part of the component and of the tag has
 * to be understood: one that is not gives null, and there is no Detach.
 * A wrong guess would break or empty the page, so each doubt is a null too.
 *
 * Order: the component's frontmatter, what the tag passes, the variant it shows, its
 * slots, fill in, what the tag holds, last check.
 * Pure, on text with `\n` line ends.
 */
import { IDENTIFIER, astroPropsRead, identifiersRead, maskSourceText } from '@/core/manifest/sourceText';
import {
  applySplices, decodeEntities, endOf, isRawText, jsStringValue, removeAttr, scanFile, scanTemplate, skipJs, skipString, splitFrontmatter, splitTopLevel,
  type Attr, type Span, type Splice, type Tag,
} from '@/store/seo/astroScan';
import { rebaseRelativeImports } from '@/utils/blogBinding';
import { TextNode } from 'node-html-parser';
import { encodeInnerHtmlEntities, escapeAstroBraces, parseMarkupForm, parseValueForm } from '../../../../preview-template/src/plugins/sq-prop-fallback.js';
import { textLiteral } from './componentProperties';
import { branches, readSetProperties } from './componentSetProperties';
import { namesNeeded } from './namesNeeded';
import { boundNames, importedNames, importTarget, mentions, type ImportedName } from './templateScope';

export interface InlineInput {
  componentPath: string;
  componentSource: string;
  pageFile: string;
  pageSource: string;
  /** The instance's tag, from a scan of `pageSource`. */
  tag: Tag;
  /** The components it imports, by file: which of them hand on what they are given. One that is not here may. */
  inner?: ReadonlyMap<string, string>;
}

export interface Inlined {
  markup: string;
  /** What the page has to import for the markup. */
  imports: ImportedName[];
}

class NotUnderstood extends Error {}
const fail = (why: string): never => { throw new NotUnderstood(why); };

/** The instance as plain markup for the page, or null: something in it is not understood. Never throws. */
export function inlineInstance(input: InlineInput): Inlined | null {
  try { return inline(input); } catch { return null; }
}

// ── Values ──────────────────────────────────────────────────────────────────

type Literal = string | number | boolean | null | undefined;
type Value =
  | { literal: Literal }
  /** `code` stands anywhere in an expression, `whole` fills one alone. `made`: a text, list or object written here, never undefined. */
  | { code: string; whole: string; names: string[]; calls: boolean; twice: boolean; member: boolean; made: boolean };

const isLiteral = (value: Value): value is { literal: Literal } => 'literal' in value;
const inDoubt = /\\u|(?:^|[(,=:?!&|[{;>+*%~^<-]|\breturn)\s*\/(?![/*])|[^\x00-\x7f]/;

/** The value of a literal written in code, or null when it is something else. */
function literalOf(code: string): { literal: Literal } | null {
  const text = code.trim();
  if (text === 'true' || text === 'false') return { literal: text === 'true' };
  if (text === 'null') return { literal: null };
  if (text === 'undefined') return { literal: undefined };
  if (/^-?\d+(?:\.\d+)?$/.test(text) && String(Number(text)) === text) return { literal: Number(text) };
  const string = /\\(?:\r|\n|[0-7])/.test(text) ? null : jsStringValue(text);
  return string === null ? null : { literal: string };
}

/** A literal in code. Single quotes when that saves escapes: Tailwind reads class names from the file. */
function literalCode(value: Literal): string {
  if (typeof value !== 'string') return String(value);
  const json = JSON.stringify(value);
  return value.includes('"') && !value.includes("'") ? `'${json.slice(1, -1).replace(/\\"/g, '"')}'` : json;
}

/** Code from the tag, or a property's default. */
function valueOf(code: string): Value {
  const text = code.trim();
  const literal = literalOf(text);
  if (literal) return literal;
  const masked = maskSourceText(text, true);
  // A string without its end would swallow the code after it.
  if (!text || skipJs(`{${text}}`, 0) !== text.length + 2) fail('an expression without an end');
  if (maskSourceText(text) !== text) fail('a comment in an expression');
  if (/<[A-Za-z/>!]/.test(masked)) fail('markup in an expression');
  if (inDoubt.test(masked) || /\bimport\b|\bAstro\s*\.\s*self\b/.test(masked)) fail('an expression in doubt');
  const member = new RegExp(`^${IDENTIFIER}(?:\\s*\\.\\s*${IDENTIFIER}|\\[\\s*[\\w$]*\\s*\\])+$`).test(masked);
  // One call or a chain of them: `a.b(c).d`, with nothing after a closed bracket but the next link.
  const links = masked.replace(new RegExp(`^(?:${IDENTIFIER})`), '');
  const chain = links !== masked && !/^(?:async|await|new|typeof|void|delete|function|class|yield)\b/.test(masked) && isChain(links);
  const template = text[0] === '`' && skipString(text, 0) === text.length;
  const whole = chain || template ? text : `(${text})`;
  // `{ s: 'Small' }[size]` and `[a, b].find(c)` start like one, but may give undefined.
  const made = template || (/^[[{]/.test(masked) && openerOf(masked, masked.length - 1) === 0);
  return { code: whole, whole, names: identifiersRead(text), twice: false, member, made,
    calls: /[\w$)\]]\s*(?:\?\.\s*)?\(|\b(?:new|await|yield)\b|\+\+|--/.test(masked) || isTagged(text) };
}

/** `tag`text``: a call too. */
function isTagged(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (!/["'`]/.test(text[i])) continue;
    if (text[i] === '`' && /[\w$)\]]\s*$/.test(text.slice(0, i))) return true;
    i = skipString(text, i) - 1;
  }
  return false;
}

/** `.b(c)[d]`: links only. `?.` is none, it would change what `x.y` after it does. */
function isChain(links: string): boolean {
  for (let i = 0; i < links.length;) {
    const name = new RegExp(`^\\s*\\.\\s*${IDENTIFIER}`).exec(links.slice(i));
    if (name) { i += name[0].length; continue; }
    if (links[i] !== '(' && links[i] !== '[') return false;
    let depth = 0;
    do {
      if (/[([{]/.test(links[i])) depth++;
      else if (/[)\]}]/.test(links[i])) depth--;
      i++;
    } while (depth && i < links.length);
  }
  return true;
}

// ── The component's frontmatter ─────────────────────────────────────────────

interface Component {
  /** Local name → the property it reads, with its default. */
  locals: Map<string, { key: string; fallback?: string }>;
  /** Properties `Props` declares with a `?`. */
  optional: Set<string>;
  imported: Set<string>;
  body: string;
  /** Its `<style>` blocks, which `body` is without. */
  styles: string[];
}

/** Only imports, comments, one Props and lines that take properties apart. */
function readComponent(source: string): Component {
  const fm = splitFrontmatter(source);
  if (!fm && /^\s*---/m.test(source)) fail('a frontmatter that is not closed');
  const { body, styles } = withoutStyles(source.slice(fm?.templateStart ?? 0));
  if (/<(?:script|style)\b/i.test(body)) fail('a script, or a style in a layer');
  const locals: Component['locals'] = new Map();
  const optional = new Set<string>();
  const text = fm?.code ?? '';
  const code = maskSourceText(text, true); // no comments, no strings
  const strings = maskSourceText(text); // no comments
  if (/\\u/.test(code)) fail('an escaped name');
  let at = 0, props = 0;
  const take = (pattern: string, from = code) => {
    const match = new RegExp(pattern, 'y');
    match.lastIndex = at;
    const found = match.exec(from);
    if (found) at = match.lastIndex;
    return found;
  };
  for (;;) {
    take('[\\s;]*');
    if (at >= code.length) break;
    if (take('import\\b')) {
      const found = take('\\s+[^;\'"`()]+?\\s*\\bfrom\\s*([\'"])([^\'"\\n]+)\\1', strings);
      if (!found || /\.(?:css|scss|sass|less|styl|stylus|pcss|postcss)(?:\?.*)?$/i.test(found[2])) fail('an import for its effect');
    } else if (take(`(?:export\\s+)?(?:interface\\s+Props\\b[^{};=]*|type\\s+Props\\s*=\\s*)(?=\\{)`)) {
      if (props++) fail('two Props');
      const end = skipJs(code, at);
      let depth = 0;
      // Only the fields of Props itself, not those of an object in it.
      const fields = [...code.slice(at + 1, end - 1)].map(ch => {
        if (/[([{]/.test(ch)) depth++;
        if (/[)\]}]/.test(ch)) { depth--; return ' '; }
        return depth ? ' ' : ch;
      }).join('');
      for (const m of fields.matchAll(new RegExp(`(?:^|[;,\\n])\\s*(?:readonly\\s+)?(${IDENTIFIER})\\s*\\?\\s*(?:\\(|:)`, 'g'))) optional.add(m[1]);
      at = end;
      if (!take('[ \\t]*(?=[;\\n]|$)')) fail('a Props type in parts');
    } else if (take('const\\s*(?=\\{)')) {
      const open = at;
      at = skipJs(code, open);
      const end = at - 1;
      if (!take('\\s*(?::\\s*Props\\s*)?=\\s*Astro\\s*\\.\\s*props\\b(?:\\s+as\\s+Props\\b)?[ \\t]*(?=[;\\n]|$)')) fail('other code');
      for (const [piece] of splitTopLevel(strings.slice(open + 1, end))) {
        const entry = new RegExp(`^(?:(${IDENTIFIER})|(['"])([^'"\\\\]+)\\2(?=\\s*:))\\s*(?::\\s*(${IDENTIFIER})\\s*)?(?:=(?!=)([\\s\\S]+))?$`).exec(piece.trim());
        const local = entry?.[4] ?? entry?.[1];
        if (!entry || !local || locals.has(local)) return fail('a pattern');
        locals.set(local, { key: entry[1] ?? entry[3], fallback: entry[5]?.trim() });
      }
    } else fail('other code');
  }
  const imported = new Set(importedNames(source).map(i => i.name));
  return { locals, optional, imported, body: trimmed(body), styles };
}

function withoutStyles(template: string): { body: string; styles: string[] } {
  if (!/<style\b/i.test(template)) return { body: template, styles: [] };
  const text = named(template);
  const { tags, complete } = scanTemplate(text);
  if (!complete) fail('a style in doubt');
  const own = tags.filter(isOwnStyle);
  return { body: unnamed(applySplices(text, own.map(t => ({ start: t.start, end: endOf(t), text: '' })))), styles: own.map(t => text.slice(t.start, endOf(t))) };
}

/** Without the spaces, tabs and line breaks around it. Any other white space is text. */
const trimmed = (text: string) => text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');

// ── What the tag passes ─────────────────────────────────────────────────────

/** Is `text` written with `&amp;` and the like? Astro versions show it differently. */
const hasReference = (text: string) => /&#?\w+;/.test(text) || new TextNode(text).text !== text;

/** Quotes on a component: Astro reads escapes like `\n` there, and references in some versions. */
const readsOn = (text: string) => text.includes('\\') || hasReference(text);

function readTag({ pageSource, tag }: InlineInput) {
  const passed = new Map<string, Value>();
  let slot = '';
  if (!tag.selfClosing && !tag.close) fail('a tag without an end');
  const seen = new Set<string>();
  for (const attr of tag.attrs) {
    if (attr.kind === 'spread' || attr.name.includes(':') || seen.has(attr.name)) fail('a directive, a spread or a double');
    seen.add(attr.name);
    if (attr.kind === 'quoted' && (!/["']/.test(pageSource[attr.end - 1]) || readsOn(attr.value))) fail('a quoted value in doubt');
    if (attr.name === 'slot') {
      if (attr.kind !== 'quoted' || !attr.value) fail('a slot from code, or one without a name');
      slot = attr.value;
    }
    if (attr.kind === 'shorthand' && !new RegExp(`^${IDENTIFIER}$`).test(attr.name)) fail('a shorthand');
    passed.set(attr.name, attr.kind === 'quoted' ? { literal: attr.value } : attr.kind === 'empty' ? { literal: true }
      : valueOf(attr.kind === 'template' ? `\`${attr.value}\`` : attr.value));
  }
  return { passed, slot };
}

/** What the tag holds, per slot name ('' is the default slot), as Astro hands it out. A slot it does not fill is missing. */
function readContent({ pageSource, tag }: InlineInput): Map<string, string> {
  const filled = new Map<string, string>();
  const held = settled(named(tag.close ? pageSource.slice(tag.openEnd, tag.close.start) : ''), true);
  if (!trimmed(held)) return filled;
  const { tags } = scanned(held);
  const own: Splice[] = [], byName = new Map<string, Tag[]>();
  const isFragment = (t: Tag) => t.name === EMPTY || t.name === 'Fragment';
  for (const child of tags) {
    if (/^(?:script|style)$/i.test(child.name)) fail('a script or a style in the tag');
    const attr = child.attrs.find(a => a.name === 'slot');
    if (!attr) continue;
    let up = child.parent;
    while (up >= 0 && isFragment(tags[up]) && !tags[up].attrs.some(a => a.name === 'slot')) up = tags[up].parent;
    if (up >= 0) continue; // it chooses a slot of the layer around it
    if (child.parent >= 0 || child.expr || attr.kind !== 'quoted' || !/^[\w-]+$/.test(attr.value) || attr.value === 'default'
      || child.name.includes('-') || child.attrs.filter(a => a.name === 'slot').length > 1) fail('a slot in doubt');
    byName.set(attr.value, [...byName.get(attr.value) ?? [], child]);
    own.push({ start: child.start, end: endOf(child), text: '' });
  }
  for (const [name, children] of byName) {
    const [first] = children;
    const inner = first.close ? held.slice(first.openEnd, first.close.start) : '';
    // Astro drops the space between two of them.
    filled.set(name, children.length === 1 && first.name === 'Fragment' && first.attrs.length === 1
      ? (trimmed(inner) ? inner : `<${EMPTY}></${EMPTY}>`)
      : children.map(child => {
        const cut = removeAttr(held, child.attrs.find(a => a.name === 'slot')!);
        return held.slice(child.start, cut.start) + cut.text + held.slice(cut.end, endOf(child));
      }).join(''));
  }
  const rest = applySplices(held, own);
  const shown = trimmed(rest.replace(/<!--[\s\S]*?-->/g, ''));
  if (!shown) return filled;
  if (!shown.replace(/\{(?:\s|\/\*[\s\S]*?\*\/|\/\/.*)*\}/g, '').trim()) fail('only a comment or a wide space');
  return filled.set('', rest);
}

// ── Markup ──────────────────────────────────────────────────────────────────

const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
const isComponentTag = (name: string) => /^[A-Z]/.test(name) || name.includes('.');
/** Astro shows `{…}` as text in `<math>`, and in what stands beside it after it. */
const isMath = (tag: Tag) => /^math$/i.test(tag.name);

// The scan knows no `<>`: it would take the text in it for code, and an apostrophe there for a string.
const EMPTY = 'SqEmptyFragment';
/** The markup as the scan reads it right, only to ask about: it is longer. */
export const named = (markup: string) => markup.replace(/<(\/?)\s*>/g, `<$1${EMPTY}>`);
const unnamed = (markup: string) => markup.split(`${EMPTY}>`).join('>');

/** Where the outermost layers of plain markup start. */
export function rootStarts(markup: string): number[] {
  const text = named(markup);
  return scanTemplate(text).tags.filter(t => t.parent < 0 && !t.expr).map(t => unnamed(text.slice(0, t.start)).length);
}

/** Does it have a class or a style that shows line breaks and spaces as they are written? */
export const showsWhiteSpace = (text: string) => /white-?space(?!-(?:nowrap|normal)\b|\s*:\s*(?:nowrap|normal)\b)/i.test(text);

interface Scan {
  tags: Tag[];
  code: Span[];
  /** Tags that stand in code itself, not in markup within it. */
  inCode: Set<Tag>;
}

const standsInCode = (tag: Tag, tags: Tag[]) => !!tag.expr && (tag.parent < 0 || tags[tag.parent].start < tag.expr.start);

function scanOf(source: string, from?: number): Scan & { complete: boolean } {
  const { tags, code, complete } = scanTemplate(source, from);
  return { tags, code, complete, inCode: new Set(tags.filter(tag => standsInCode(tag, tags))) };
}

/** A scan of the markup that is certain, or a failure. */
function scanned(markup: string): Scan {
  const { tags, code, complete, inCode } = scanOf(markup);
  if (!complete) fail('markup without an end');
  const ends = new Set([...inCode].map(endOf));
  for (const tag of tags) {
    if (!tag.close && !tag.selfClosing && !VOID.test(tag.name)) fail('a layer without an end');
    // `i<rating && <img />`: less than, no tag. A tag in code stands where a value starts.
    if (!inCode.has(tag)) continue;
    // From the layer before it on: an apostrophe in that one's text is no string.
    const from = Math.max(tag.expr!.start, ...[...ends].filter(end => end <= tag.start));
    const before = maskSourceText(markup.slice(from, tag.start), true).trimEnd();
    if (before ? !/(?:[(,?:&|{=[;]|=>|\breturn)$/.test(before) : !ends.has(from)) fail('a sign that may be less than');
  }
  // What is left when tags, code and comments are gone is text. A `<` in it was not understood.
  const spans = [...code, ...tags.flatMap(t => isRawText(t) || /^(?:title|textarea)$/.test(t.name)
    ? [{ start: t.start, end: endOf(t) }] : [{ start: t.start, end: t.openEnd }, ...(t.close ? [t.close] : [])])];
  const text = markup.split('');
  for (const { start, end } of spans) for (let i = start; i < end; i++) text[i] = ' ';
  if (/<[A-Za-z/!]/.test(text.join('').replace(/<!--[\s\S]*?-->/g, ''))) fail('markup in doubt');
  return { tags, code, inCode };
}

/**
 * May text stand at `span` without `{…}` around it? Astro removes a line break
 * between text and an expression, but keeps a space for one between two texts,
 * and `&` or `<` before it would read on into the new text. `folds`: a line break
 * shows as a space here.
 */
function fits(markup: string, tags: Tag[], span: Span, text: string, folds: boolean): boolean {
  const parent = tags.filter(t => t.openEnd <= span.start && t.close && t.close.start >= span.end).pop();
  // In `<my-card>` Astro keeps the line break beside a text.
  if (parent && takesProps(parent)) folds = false;
  const before = markup.slice(0, span.start), after = markup.slice(span.end);
  const left = /[ \t\r\n\f]*$/.exec(before)![0], right = /^[ \t\r\n\f]*/.exec(after)![0];
  const from = span.start - left.length, to = span.end + right.length;
  const leftEdge = tags.some(t => t.openEnd === from || t.close?.end === from);
  const rightEdge = tags.some(t => t.start === to || t.close?.start === to);
  if (/(?:&[#\w]*|<[/!]?)$/.test(before)) return false;
  // Astro drops the space between a text and a comment, but not between a value and a comment.
  if ((!folds && text.includes('\n')) || text.includes('<!--') || markup.startsWith('<!--', to) || markup.slice(0, from).endsWith('-->')) return false;
  if ((left.includes('\n') && !(leftEdge && folds)) || (right.includes('\n') && !(rightEdge && folds))) return false;
  if (!text) return !left && !right;
  return (!/^\s/.test(text) || (!left && leftEdge)) && (!/\s$/.test(text) || (!right && rightEdge));
}

const WHITE = '[ \\t\\r\\n\\f]*';
/** A component or `<Fragment>`: what stands directly in it is a slot's content. */
const isFilled = (tag: Tag | undefined) => !!tag && isComponentTag(tag.name) && tag.name !== EMPTY;

/** Every `{…}` that stands in markup. */
const expressionsIn = (markup: string, { tags, code }: Scan): Span[] =>
  [...code.filter(c => markup[c.start] === '{' && markup[c.end - 1] === '}'), ...tags.flatMap(t => t.expr ? [t.expr] : [])];

/**
 * The markup without the white space Astro drops. Directly in a component or
 * `<Fragment>`, a white space alone is nothing after `{…}`, and at the start before
 * `{…}`. In a layer, `<slot>` or `<>` it shows, so what moves there must not have it.
 * `held`: the markup itself is what a component holds.
 */
function settled(markup: string, held = false): string {
  const scan = scanned(markup);
  const drops = new Map<number, Splice>();
  const drop = (start: number, end: number) => { if (end > start) drops.set(start, { start, end, text: '' }); };
  for (const { start, end } of expressionsIn(markup, scan)) {
    const parent = scan.tags.filter(t => t.openEnd <= start && t.close && t.close.start >= end).pop();
    if (parent ? !isFilled(parent) : !held) continue;
    const next = end + new RegExp(`^${WHITE}`).exec(markup.slice(end))![0].length;
    if (next === markup.length || /[<{]/.test(markup[next])) drop(end, next);
    const first = parent ? parent.openEnd : 0;
    if (!trimmed(markup.slice(first, start))) drop(first, start);
  }
  return applySplices(markup, [...drops.values()]);
}

/** One white space for two that meet. Astro drops one with a line break beside a layer, so the other one counts. */
const met = (a: string, b: string) => (!a || !b ? a + b : !b.includes('\n') ? b : !a.includes('\n') ? a : b);

/**
 * `content` in place of `span`, a slot or a branch, showing the same as there. In a
 * component and in `<Fragment>` Astro keeps a line break beside a text, in a layer,
 * in `<slot>` and in `<>` it drops it. Where the place would change that, the
 * content stands in the one of the two that reads it as before. `held`: it is what
 * the tag holds, not markup of the component.
 */
function put(markup: string, { tags }: Scan, span: Span, content: string, folds: boolean, inCode: boolean, held = false): string {
  // A component would drop a white space that shows in the content.
  const loses = settled(content, true) !== content;
  const wrap = held && content.includes('\n') ? 'Fragment' : EMPTY;
  const wrapped = () => wrap === 'Fragment' && loses ? fail('white space that would be dropped') : `${markup.slice(0, span.start)}<${wrap}>${content}</${wrap}>${markup.slice(span.end)}`;
  const parent = tags.filter(t => t.openEnd <= span.start && t.close && t.close.start >= span.end).pop();
  const left = new RegExp(`${WHITE}$`).exec(markup.slice(0, span.start))![0], right = new RegExp(`^${WHITE}`).exec(markup.slice(span.end))![0];
  const from = span.start - left.length, to = span.end + right.length;
  const before = markup.slice(0, from), after = markup.slice(to);
  const leftEdge = parent ? tags.some(t => t.openEnd === from || t.close?.end === from) : !before || tags.some(t => endOf(t) === from);
  const rightEdge = parent ? tags.some(t => t.start === to || t.close?.start === to) : !after || tags.some(t => t.start === to);
  if (before.endsWith('-->') || after.startsWith('<!--')) return wrapped();
  if (isFilled(parent)) {
    // White space beside the place shows now. After `{…}`, or first and before `{…}`, it would not.
    const own = trimmed(content), start = !before.slice(parent!.openEnd);
    if (loses || (own ? (right && own.endsWith('}')) || (left && start && own.startsWith('{'))
      : (right && before.endsWith('}')) || ((left || right) && start && after.startsWith('{')))) return wrapped();
  }
  const readsOnward = !left && /(?:&[#\w]*|<[/!]?)$/.test(before);
  if (!trimmed(content)) {
    if (inCode || readsOnward || (!leftEdge && !rightEdge && (left || right)) || (parent && !folds && (left || right))) return wrapped();
    return before + met(left, right) + after;
  }

  const inLayer = parent && !takesProps(parent);
  // Layers, `{…}` and the texts between them.
  const contentScan = scanned(content), inner = contentScan.tags;
  const ends = new Map<number, number>();
  const spans = [...expressionsIn(content, contentScan),
    ...inner.filter(t => t.parent < 0 && !t.expr).map(t => ({ start: t.start, end: endOf(t) }))];
  for (const s of spans) ends.set(s.start, Math.max(s.end, ends.get(s.start) ?? 0));
  const parts: Array<{ isText: boolean; text: string }> = [];
  for (let i = 0; i < content.length;) {
    const end = ends.get(i);
    if (!end && content[i] === '{') return wrapped();
    let next = end ?? i + 1;
    while (!end && next < content.length && !ends.has(next) && content[next] !== '{') next++;
    const text = content.slice(i, next);
    if (!end && text.includes('<!--')) return wrapped();
    const isText = !end && !!trimmed(text);
    if (isText && text.includes('\n') && (!folds || (!held && !inLayer))) return wrapped();
    parts.push({ isText, text: isText && held ? text.replace(/^[ \t\r\n\f]*\n[ \t\r\n\f]*|[ \t\r\n\f]*\n[ \t\r\n\f]*$/g, ' ') : text });
    i = next;
  }
  const all = parts.map(p => p.text).join(''), core = trimmed(all);
  const lead = new RegExp(`^${WHITE}`).exec(all)![0], trail = new RegExp(`${WHITE}$`).exec(all)![0];
  const solid = parts.filter(p => trimmed(p.text));
  if (inCode) {
    const one = solid.length === 1 && inner.some(t => t.parent < 0 && !t.expr);
    return one && ![lead, trail].some(w => w && !w.includes('\n')) ? markup.slice(0, span.start) + core + markup.slice(span.end) : wrapped();
  }
  if (readsOnward && solid[0].isText) return wrapped();
  if (parent && !folds && (left || right || lead || trail)) return wrapped();
  /** Would a line break around it now show, or show no longer? */
  const changes = (around: string, own: string, isText: boolean, isEdge: boolean) => isText
    ? (own ? own.includes('\n') && !isEdge && (!around || around.includes('\n')) : around.includes('\n') && !(isEdge && inLayer))
    : own.includes('\n') && !around && !isEdge;
  if (changes(left, lead, solid[0].isText, leftEdge) || changes(right, trail, solid[solid.length - 1].isText, rightEdge)) return wrapped();
  return before + met(left, lead) + core + met(right, trail) + after;
}

/** Text whose spaces Astro would fold stays a string in code: it shows them as they are. */
const isPlainText = (text: string) => !/^ | $| {2}|[^\S \u00a0]/.test(text);

/** Markup handed to the instance as text, as markup of the page. */
function passedMarkup(html: string): string {
  const { tags } = scanTemplate(html.replace(/[{}]/g, ' '));
  const spans: Span[] = [];
  for (const tag of tags) {
    if (tag.name !== tag.name.toLowerCase() || tag.name.includes('.') || isRawText(tag) || isMath(tag)
      || /^(?:slot|title|textarea|pre|html|head|body)$/.test(tag.name) || (tag.selfClosing && !VOID.test(tag.name))
      || (takesProps(tag) && tag.attrs.some(a => readsOn(a.value) || /[{}]/.test(html.slice(a.start, a.end))))
      || tag.attrs.some(a => a.kind === 'template' || /[:@"'`<]/.test(a.name))) fail('passed markup in doubt');
    spans.push({ start: tag.start, end: tag.openEnd }, ...(tag.close ? [tag.close] : []));
  }
  scanned(html.replace(/[{}]/g, ' '));
  if (/<!|<>|<\/>/.test(html)) fail('a comment in passed markup');
  // Spaces and line breaks between tags show here as in the text it was.
  const references = (text: string, from: number) => text.replace(/[^\S ]| +/g, (space, i: number) =>
    space === ' ' && from + i > 0 && from + i + 1 < html.length ? space : [...space].map(c => `&#${c.charCodeAt(0)};`).join(''));
  let out = '', at = 0;
  for (const { start, end } of spans.sort((a, b) => a.start - b.start)) {
    out += references(html.slice(at, start), at) + html.slice(start, end);
    at = end;
  }
  return escapeAstroBraces(out + references(html.slice(at), at));
}

// ── Styles ──────────────────────────────────────────────────────────────────

/** A block at the top of the file, as Create takes along. */
const isOwnStyle = (tag: Tag) => tag.name === 'style' && !!tag.close && tag.parent < 0 && !tag.expr;
const isGlobal = (tag: Tag) => tag.attrs.some(a => a.name === 'is:global');

/** One part of a selector, `h1.big:hover`. Without a name it may be any layer. `open`: it stands for `&`, `:root` or `:global()`, no layer to judge. */
interface Compound { tag: string; ids: string[]; classes: string[]; open: boolean }
/** The parts of one selector, those of the rules around it included. */
interface Rule { parts: Compound[]; besides: boolean }

/** Escaped signs move out of the way, so that a `:` or `[` in a class name is none. */
const escaped = (css: string) => css.replace(/\\(?:([0-9a-f]{1,6})\s?|([\s\S]))/gi, (_, hex: string | undefined, sign: string) => {
  const code = hex ? parseInt(hex, 16) : sign.codePointAt(0)!;
  return code < 128 ? String.fromCharCode(0xe000 + code) : String.fromCodePoint(code);
});
const unescaped = (name: string) => name.replace(/[\ue000-\ue07f]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xe000));

function rulesOfSelector(selector: string): Rule[] {
  const inner: string[] = [];
  let text = selector.replace(/\[[^\]]*\]/g, ':a').replace(/:root\b/g, '&');
  const besides = /[+~]|:has\(/.test(text.replace(/:nth[\w-]*\([^)]*\)/g, ''));
  // From the inside out. What `:global()` names is reached wherever it stands.
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(/(:[\w-]+)?\(([^()]*)\)/g, (_, pseudo: string | undefined, held: string) => {
      if (pseudo === ':global') return '&';
      if (!pseudo?.startsWith(':nth')) inner.push(held);
      return pseudo ?? '';
    });
  }
  const compounds = (part: string): Compound[] => (part.match(/[^\s>+~,]+/g) ?? []).map(piece => {
    if (/&[\w-]|[|%$@#]$|#\{/.test(piece)) fail('a selector in doubt');
    const names = piece.replace(/::?[\w-]+/g, '');
    const found = (sign: string) => [...names.matchAll(new RegExp(`${sign}([\\w\\-\\u0080-\\uffff]+)`, 'g'))].map(m => unescaped(m[1]));
    const tag = /^(?:[^|]*\|)?([a-z][\w-]*)/i.exec(names)?.[1].toLowerCase() ?? '';
    const ids = found('#'), classes = found('\\.');
    return { tag, ids, classes, open: names.includes('&') && !tag && !ids.length && !classes.length };
  });
  const extra = inner.flatMap(compounds);
  return text.split(',').map(part => ({ parts: [...compounds(part), ...extra], besides }));
}

/** Every rule of a `<style>`, or a failure: only CSS that is fully understood says what it does not reach. */
function rulesOf(source: string, style: Tag): Rule[] {
  if (!style.close || style.attrs.some(a => (a.kind !== 'quoted' && a.kind !== 'empty') || (a.name === 'lang' && a.value !== 'css'))) fail('a style in doubt');
  const css = escaped(source.slice(style.openEnd, style.close!.start)).replace(/\/\*[\s\S]*?\*\/|"[^"\n]*"|'[^'\n]*'|\burl\([^"')]*\)/g, found => found.startsWith('/*') ? ' ' : '""');
  const out: Rule[] = [];
  /** For each open `{`: the rules in force there, or null where no selector stands (`@keyframes`). */
  const open: Array<Rule[] | null> = [[]];
  for (const [, text, end] of css.matchAll(/([^{};]*)([{};]|$)/g)) {
    const prelude = text.trim(), around = open[open.length - 1];
    if (prelude.startsWith('@') && !(end === '{' ? /^@(?:media|supports|layer|container|starting-style|font-face|property|page|theme|counter-style|(?:-\w+-)?keyframes)\b/
      : /^@(?:apply|layer|reference|charset|namespace)\b/).test(prelude)) fail('a rule in doubt');
    if (end === '}') open.pop();
    if (end !== '{') continue;
    if (!around || /^@(?:font|property|page|theme|counter|[\w-]*keyframes)/.test(prelude)) open.push(null);
    else if (prelude.startsWith('@')) open.push(around);
    else {
      const own = rulesOfSelector(prelude);
      out.push(...own);
      const all = around.flatMap(r => r.parts), besides = around.some(r => r.besides);
      const nested = own.map(r => ({ parts: [...all, ...r.parts], besides: besides || r.besides }));
      if (all.length) out.push(...nested);
      open.push(nested);
    }
    if (!open.length) fail('a style that does not end');
  }
  if (open.length !== 1) fail('a style that does not end');
  return out;
}

/** What a selector can name in a layer. A class or an id from code may be any, and so may the tag when it is ''. */
interface Names { tag: string; ids: Set<string>; classes: Set<string>; anyId: boolean; anyClass: boolean }
/** Does it show layers of its own, that this file does not know? */
const showsOthers = (t: Tag) => isComponentTag(t.name) && t.name !== EMPTY && t.name !== 'Fragment' && !HELD.test(t.name);

/**
 * Astro hands a component the scope of the page as a property (as a class in some
 * projects). One that reads only other properties, each by its name, puts it on no layer.
 */
function keepsScope(source: string): boolean {
  try {
    const { locals, body } = readComponent(source);
    return scanTemplate(body).complete && ![...locals.values()].some(({ key }) => /^(?:class$|data-)/.test(key))
      && !/\\u|\bAstro\b(?!\s*\.\s*props\s*\??\.\s*(?!class\b)[A-Za-z_$])/.test(body);
  } catch { return false; }
}

/** The names of the components inside that no style of the page can reach. */
function unreachable({ componentPath, componentSource, inner }: InlineInput): Set<string> {
  return new Set(importedNames(componentSource).filter(own => {
    const source = importedAs(own) === 'default' ? inner?.get(importTarget(componentPath, own.spec)) : undefined;
    return source !== undefined && keepsScope(source);
  }).map(own => own.name));
}

function namesOf(tags: Tag[]): Names[] {
  return tags.filter(t => !isComponentTag(t.name) || showsOthers(t)).map(t => {
    // A component is given the scope of the file it stands in, and may put it on any layer of its own.
    if (isComponentTag(t.name)) return { tag: '', ids: new Set<string>(), classes: new Set<string>(), anyId: true, anyClass: true };
    const ids = new Set<string>(), classes = new Set<string>();
    let anyId = false, anyClass = false;
    for (const a of t.attrs) {
      if (a.kind === 'spread') { anyId = anyClass = true; continue; }
      const isClass = /^class/i.test(a.name);
      if (!isClass && !/^id$/i.test(a.name)) continue;
      const literal = a.kind === 'quoted' ? { literal: decodeEntities(a.value) } : a.kind === 'expression' ? literalOf(a.value) : a.kind === 'empty' ? { literal: '' } : null;
      if (!literal) { if (isClass) anyClass = true; else anyId = true; continue; }
      for (const name of isClass ? String(literal.literal).split(/\s+/) : [String(literal.literal)]) (isClass ? classes : ids).add(name);
    }
    return { tag: t.name.toLowerCase(), ids, classes, anyId, anyClass };
  });
}

const mayBe = (part: Compound, layers: Names[]) => !part.open && layers.some(t => (!part.tag || !t.tag || part.tag === t.tag)
  && part.ids.every(id => t.anyId || t.ids.has(id)) && part.classes.every(c => t.anyClass || t.classes.has(c)));

/**
 * Would the page's styles dress the markup as the component's own did? Astro keeps a
 * style to the layers of its file, and those of `markup` move to another. What the
 * tag holds stands in it as `SqHeld` layers: the page's styles reach that already.
 * `typed`: the markup changed on the instance, which no style of the component reached.
 */
function checkStyles(input: InlineInput, carried: string[], markup: string, typed: string[]): void {
  const { componentPath, pageFile, pageSource, tag } = input;
  const pageTags = scanFile(pageSource).tags;
  const styles = pageTags.filter(t => /^style$/i.test(t.name));
  const isCarried = (t: Tag) => isOwnStyle(t) && carried.includes(pageSource.slice(t.start, endOf(t)));
  const there = new Set(styles.filter(isCarried).map(t => pageSource.slice(t.start, endOf(t))));
  if (carried.some(style => !there.has(style))) fail('a style the page does not have');
  const folder = (file: string) => file.slice(0, file.lastIndexOf('/') + 1);
  // `url(./a.png)` is another file from another folder.
  if (folder(componentPath) !== folder(pageFile) && carried.some(style => /["'(]\s*\.\.?\/|\burl\(\s*["']?(?![\s"'/#]|[a-z]+:)/i.test(style))) fail('a file beside the component');

  const apart = unreachable(input);
  const ownTags = scanned(markup).tags.filter(t => !apart.has(t.name));
  const own = namesOf(ownTags);
  const unreached = typed.flatMap(html => namesOf(scanned(html).tags));
  const hasComponent = ownTags.some(showsOthers);
  const at = pageTags.findIndex(t => t.start === tag.start);
  const around = new Set<number>([-1]);
  for (let i = pageTags[at].parent; i >= 0; i = pageTags[i].parent) around.add(i);
  const held = pageTags.filter(t => t.start > tag.start && t.start < endOf(tag));
  const outside = namesOf([...pageTags.filter((_, i) => around.has(i)), ...held]);
  const beside = namesOf([...pageTags.filter((t, i) => i !== at && (around.has(i) || around.has(t.parent)) && !styles.includes(t)), ...held]);

  for (const style of styles) {
    if (isGlobal(style)) continue;
    if (!isCarried(style)) {
      if (hasComponent) fail('a style of the page beside a component inside');
      if (rulesOf(pageSource, style).some(rule => rule.parts.some(part => mayBe(part, own)))) fail('a style of the page that would reach the markup');
      continue;
    }
    const rules = rulesOf(pageSource, style);
    if (rules.some(rule => rule.parts.some(part => mayBe(part, unreached)))) fail('a rule that would count for markup changed on the instance');
    if (rules.some(({ parts, besides }) => parts.some((a, i) => mayBe(a, own)
      && parts.some((b, j) => i !== j && mayBe(b, besides ? beside : outside))))) fail('a rule that would count with a layer outside');
  }
}

// ── Imports ─────────────────────────────────────────────────────────────────

/** What an import takes from its file: `default`, `*` or a name. */
const importedAs = ({ clause }: ImportedName) => clause.startsWith('*') ? '*' : clause.startsWith('{') ? clause.slice(1, -1).trim().split(/\s+as\s+/)[0] : 'default';

/** The component's imports of these names, with their paths as the page writes them, when the page can have them. */
function importsFor(input: InlineInput, used: Set<string>, loops: Set<string>): ImportedName[] {
  const { componentSource, componentPath, pageFile, pageSource } = input;
  const imports = importedNames(rebaseRelativeImports(componentSource, componentPath, pageFile)).filter(i => used.has(i.name));
  if (new Set(imports.map(i => i.name)).size !== imports.length) fail('a name imported twice');
  const onPage = importedNames(pageSource);
  const fm = splitFrontmatter(pageSource);
  const pageCode = [maskSourceText(fm?.code ?? '', true), ...regionsOf(pageSource, scanOf(pageSource, fm?.templateStart)).map(r => maskSourceText(pageSource.slice(r.start, r.end), true))];
  for (const own of imports) {
    if (/^\.\.?$/.test(own.spec)) fail('a path in doubt');
    if (loops.has(own.name)) fail('a loop that takes the name of an import');
    const there = onPage.filter(i => i.name === own.name);
    // Any other mention may be a type, or a name of JavaScript that the import would hide.
    if (there.length ? there.some(i => importTarget(pageFile, i.spec) !== importTarget(pageFile, own.spec) || importedAs(i) !== importedAs(own))
      : pageCode.some(code => mentions(code, own.name))) fail('a name the page uses for something else');
  }
  return imports;
}

// ── Fill in ─────────────────────────────────────────────────────────────────

/** Astro hands the attributes of `<my-card>` on as they stand, as those of a component. */
const takesProps = (tag: Tag) => isComponentTag(tag.name) || tag.name.includes('-');
/** Attributes Astro reads itself. */
const DIRECTIVE = /^(?:set|class|define|is|client|server|transition):/;
/** Astro writes these differently from code than from quotes: `hidden={''}` is no attribute, `className` becomes `class`. */
const FROM_CODE = /^(?:className|allowfullscreen|async|autofocus|autoplay|checked|controls|default|defer|disabled|disablepictureinpicture|disableremoteplayback|formnovalidate|inert|loop|muted|nomodule|novalidate|open|playsinline|readonly|required|reversed|scoped|seamless|selected|itemscope|popover|download|hidden)$/i;

/** One attribute with a known value, or '' when it is not there. */
function attribute(tag: Tag, name: string, value: Literal): string {
  if (DIRECTIVE.test(name)) return `${name}={${literalCode(value)}}`;
  if (value === undefined || value === null) return '';
  if (takesProps(tag)) {
    return typeof value === 'string' && !/["{}&<>\\\r\n]/.test(value) ? `${name}="${value}"` : `${name}={${literalCode(value)}}`;
  }
  if (typeof value === 'boolean' || FROM_CODE.test(name)) return `${name}={${literalCode(value)}}`;
  const text = String(value);
  if (name !== 'class') return `${name}="${encodeInnerHtmlEntities(text).replace(/"/g, '&quot;')}"`;
  // Tailwind reads class names from the file: `[&>p]:mt-2` has to stay as it is.
  const quote = text.includes('"') ? "'" : '"';
  return text.includes(quote) || hasReference(text) ? `class={${literalCode(text)}}` : `class=${quote}${text}${quote}`;
}

/** What the tag holds stands for a layer of this name until the component's own code is filled in. */
const HELD = /^SqHeld(\d+)$/;

/** The markup with only the branches this instance shows, without their conditions. */
function shownVariants(markup: string, names: Set<string>, valueOfLocal: (name: string) => Literal, folds: boolean): string {
  // A test of anything else is code like any other.
  const found = branches(markup).filter(b => b.tests.some(([name]) => names.has(name)));
  const tests = found.flatMap(b => b.tests);
  const values = new Map<string, Literal>();
  for (const [name, value] of tests) {
    if (!names.has(name) || value.includes('\\')) fail('a test that is no variant');
    if (!values.has(name)) values.set(name, valueOfLocal(name));
  }
  for (const [name, value] of values) if (!tests.some(([n, v]) => n === name && v === value)) fail('a value no variant has');
  let shown = 0;
  for (const branch of [...found].reverse()) {
    const scan = scanned(markup);
    const root = scan.tags.find(t => t.start === branch.prefixEnd);
    if (!root?.expr || root.expr.start !== branch.start || !/^\s*\}$/.test(markup.slice(endOf(root), root.expr.end))) return fail('a variant in doubt');
    if (branch.tests.every(([name, value]) => values.get(name) === value)) {
      shown++;
      markup = applySplices(markup, [{ ...root.expr, text: markup.slice(root.start, endOf(root)) }]);
    } else markup = put(markup, scan, root.expr, '', folds, false);
  }
  if (found.length && !shown) fail('no variant that matches');
  return markup;
}

/**
 * The markup without `<slot>`: what the tag holds stands there as a layer of its own
 * name, or the slot's fallback. `held` is what those layers are, by number.
 */
function filledSlots(markup: string, content: Map<string, string>, folds: boolean): { markup: string; held: string[] } {
  const held: string[] = [];
  const used = new Set<string>();
  for (;;) {
    const scan = scanned(markup);
    const slot = scan.tags.find(t => t.name === 'slot');
    if (!slot) break;
    if (slot.attrs.some((a, i) => !/^(?:name|slot)$/.test(a.name) || a.kind !== 'quoted' || !/^[\w-]+$/.test(a.value) || a.value === 'default'
      || slot.attrs.findIndex(b => b.name === a.name) !== i)) fail('a slot in doubt');
    const attr = (key: string) => slot.attrs.find(a => a.name === key)?.value ?? '';
    const inCode = scan.inCode.has(slot), to = attr('slot');
    for (let t = scan.tags[slot.parent]; t; t = scan.tags[t.parent]) {
      if (/^(?:pre|listing|textarea|title)$/i.test(t.name) || isRawText(t)) fail('a slot where line breaks show');
    }
    let around = scan.tags[slot.parent];
    if (to && (inCode || !around || !isComponentTag(around.name) || around.name === EMPTY || around.name === 'Fragment')) fail('a slot for no component');
    while (around && (around.name === EMPTY || around.name === 'Fragment')) around = scan.tags[around.parent];

    const name = attr('name');
    const own = content.get(name);
    const span = { start: slot.start, end: endOf(slot) };
    if (own !== undefined) {
      if (used.has(name) || inCallback(markup, scan, slot.start)) fail('what the tag holds, more than once');
      used.add(name);
      markup = applySplices(markup, [{ ...span, text: `<SqHeld${held.length} />` }]);
      if (to && settled(own, true) !== own) fail('white space that would be dropped');
      held.push(to ? `<Fragment slot="${to}">${own}</Fragment>` : own);
      continue;
    }
    const inner = slot.close ? markup.slice(slot.openEnd, slot.close.start) : '';
    const fallback = trimmed(inner.replace(/<!--[\s\S]*?-->/g, '')) ? inner : '';
    // The component would show its own fallback now, and did not before.
    if (!fallback && around && isComponentTag(around.name)) fail('an empty slot handed on');
    markup = put(markup, scan, span, to ? `<Fragment slot="${to}">${fallback.includes('\n') || settled(fallback, true) !== fallback ? `<${EMPTY}>${fallback}</${EMPTY}>` : fallback}</Fragment>` : fallback, folds, inCode);
  }
  if (/<slot\b/i.test(markup)) fail('a slot in doubt');
  return { markup, held };
}

const STATEMENT = /(?<![\w$.])(?:const|let|var|for|while|do|switch|try|if|class|function)(?![\w$]|\s*:)/;

interface Region extends Span {
  attr?: { tag: Tag; attr: Attr };
  /** All of an `{…}` in markup. */
  expression: boolean;
}

function regionsOf(markup: string, { tags, code, inCode }: Scan): Region[] {
  const after = new Set([...inCode].map(endOf));
  return [
    ...code.map(span => ({ ...span, expression: markup[span.start] === '{' && !after.has(span.start) && markup[span.end - 1] === '}' })),
    ...tags.flatMap(tag => tag.attrs.filter(a => a.kind !== 'quoted' && a.kind !== 'empty').map(attr => {
      const start = attr.kind === 'expression' || attr.kind === 'template' ? attr.end - 1 - attr.value.length : attr.start + 1;
      return attr.kind === 'template' ? { start: start - 1, end: attr.end, attr: { tag, attr }, expression: false }
        : { start, end: attr.end - 1, attr: { tag, attr }, expression: false };
    })),
  ];
}

/** The bracket that holds `at`, or -1 when it stands before this piece of code. */
function openerOf(masked: string, at: number): number {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    if (/[)\]}]/.test(masked[i])) depth++;
    else if (/[([{]/.test(masked[i]) && depth-- === 0) return i;
  }
  return -1;
}

/** `(["a", b])` → `["a", b]`, or null when anything else stands there. */
function listInBrackets(code: string): string | null {
  const text = code.trim(), masked = maskSourceText(text, true);
  if (!/^\(\s*\[[\s\S]*\]\s*\)$/.test(masked) || openerOf(masked, masked.length - 1) !== 0) return null;
  const from = masked.indexOf('['), to = masked.lastIndexOf(']');
  return openerOf(masked, to) === from ? text.slice(from, to + 1) : null;
}

/**
 * Names that may be parameters: those in brackets before `=>`, `{` or a return type
 * (`(post): any =>`, `{ go(post) { … } }`), and a method's own name. Rather one too
 * many: `if (post) {` counts too. Only a reason to give up.
 */
function maybeParameters(code: string): string[] {
  const masked = maskSourceText(code, true);
  return [...masked.matchAll(/\)(?=\s*(?:=>|\{|:[\s\S]*?(?:=>|\{)))/g)].flatMap(({ index }) => {
    const open = openerOf(masked, index);
    const method = new RegExp(`${IDENTIFIER}\\s*$`).exec(masked.slice(0, Math.max(0, open)));
    return identifiersRead(masked.slice(method?.index ?? open + 1, index));
  });
}

function inline(input: InlineInput): Inlined {
  const { pageSource } = input;
  const component = readComponent(input.componentSource);
  const { passed, slot } = readTag(input);
  checkPage(input);
  if (/SqHeld|SqEmptyFragment/.test(component.body + pageSource)) fail('a name of our own');
  const content = readContent(input);

  /** A property's value: `key` as the tag passes it. */
  const rawValue = (key: string, hasFallback: boolean): Value => passed.get(key)
    ?? (hasFallback || key === 'class' || component.optional.has(key) ? { literal: undefined } : fail('a property that is not passed'));
  /** What a local name holds. */
  const localValue = (name: string): Value => {
    const { key, fallback } = component.locals.get(name)!;
    if (fallback === undefined) return rawValue(key, false);
    const own = valueOf(fallback);
    if (!isLiteral(own) && (/\bAstro\b/.test(maskSourceText(fallback, true)) || namesNeeded(`{${fallback}}`).length
      || own.names.some(n => component.locals.has(n)))) fail('a default that reads something');
    const value = passed.get(key);
    if (!value || (isLiteral(value) && value.literal === undefined)) return own;
    if (isLiteral(value) || value.made) return value;
    const whole = `${value.code} === undefined ? ${isLiteral(own) ? fallback : own.code} : ${value.code}`;
    return { code: `(${whole})`, whole, names: [...value.names, ...(isLiteral(own) ? [] : own.names)],
      calls: value.calls || (!isLiteral(own) && own.calls), twice: true, member: false, made: false };
  };
  /** `property` or `property ?? literal`, and nothing else. */
  const formOf = (code: string) => {
    const own = parseValueForm(`{${code}}`);
    const form = own ?? parseValueForm(`{Astro.props.${code.trim()}}`);
    if (!form || (!own && !component.locals.has(form.prop))) return null;
    const fallback = form.fallback === undefined ? undefined : literalOf(form.fallback);
    return fallback === null ? null : { prop: form.prop, own: !!own, fallback };
  };
  /** A piece of code whose value is known here: a literal, or a form with a known property. */
  const known = (code: string): { literal: Literal } | null => {
    const form = formOf(code);
    if (!form) return literalOf(code);
    const value = form.own ? rawValue(form.prop, !!form.fallback) : localValue(form.prop);
    if (!isLiteral(value)) return null;
    return form.fallback && (value.literal === undefined || value.literal === null) ? form.fallback : value;
  };

  const folds = !showsWhiteSpace(pageSource + component.body);
  const variants = new Set(readSetProperties(input.componentSource).map(p => p.name));
  let markup = shownVariants(settled(named(component.body)), variants, name => {
    const value = component.locals.has(name) ? localValue(name) : fail('a variant that is no property');
    return isLiteral(value) && typeof value.literal === 'string' ? value.literal : fail('a variant from code');
  }, folds);
  // Then the markup changed on the instance: it holds tags, so the rest is read after it.
  let scan = scanned(markup);
  const typed: string[] = [];
  for (let again = true; again;) {
    again = false;
    for (const { expr } of scan.tags) {
      const form = expr && parseMarkupForm(unnamed(markup.slice(expr.start, expr.end)));
      if (!expr || !form) continue;
      const value = rawValue(form.prop, true);
      if (!isLiteral(value)) continue;
      if (value.literal && typeof value.literal !== 'string') fail('markup that is no text');
      const inner = value.literal ? passedMarkup(value.literal as string) : named(form.markup);
      if (value.literal) typed.push(inner);
      const text = fits(markup, scan.tags, expr, inner, folds) ? inner : `<${EMPTY}>${inner}</${EMPTY}>`;
      markup = applySplices(markup, [{ ...expr, text }]);
      scan = scanned(markup);
      again = true;
      break;
    }
  }

  const slots = filledSlots(markup, content, folds);
  markup = trimmed(slots.markup);
  scan = scanned(markup);
  // Classes changed on an instance, as this editor writes them: `Astro.props.pClass ?? (["p-2", className])`.
  // The changed ones stand for the whole list, the list for every instance without them.
  const lists = scan.tags.flatMap(tag => isComponentTag(tag.name) ? [] : tag.attrs.flatMap(attr => {
    const form = attr.kind === 'expression' && attr.name === 'class:list' ? parseValueForm(`{${attr.value}}`) : null;
    const list = form?.fallback === undefined ? null : listInBrackets(form.fallback);
    const value = list ? rawValue(form!.prop, true) : null;
    if (!value || !isLiteral(value)) return [];
    if (value.literal !== undefined && typeof value.literal !== 'string') return fail('classes that are no text');
    return [{ start: attr.end - 1 - attr.value.length, end: attr.end - 1, text: value.literal === undefined ? list! : literalCode(value.literal) }];
  }));
  if (lists.length) {
    markup = applySplices(markup, lists);
    scan = scanned(markup);
  }

  const loops = loopNames(input);
  const pageNames = new Set([...boundNames(input.pageSource), ...loops]);
  for (const tag of scan.tags) {
    const { name, attrs, parent } = tag;
    const root = name.split('.')[0];
    if (isMath(tag)) fail('a formula');
    // Astro fills in what stands in an `<iframe>` and shows it in `is:raw`. The scan takes both for text.
    if (isRawText(tag) && markup.slice(tag.openEnd, endOf(tag)).includes('{')) fail('code in raw text');
    if (/^(?:script|style|html|head|body)$/i.test(name) || root === 'Astro') fail('a script or a style');
    if (isComponentTag(name) && component.locals.has(root)) fail('a component from a property');
    if (attrs.some(a => /^(?:transition|client|server|define):/.test(a.name))) fail('a directive in the component');
    if (attrs.some(a => a.name === 'class') && attrs.some(a => a.name === 'class:list')) fail('two classes, of which Astro shows one');
    // It would now choose a slot of the page's component.
    if (parent < 0 && attrs.some(a => a.name === 'slot')) fail('a slot on the outermost layer');
  }

  const regions = regionsOf(markup, scan);
  const codeOf = new Map(regions.map(r => [r, markup.slice(r.start, r.end)]));
  /** What the component's own code declares: loop variables and the like. */
  const declared = boundNames(`---\n${[...codeOf.values()].map(c => c.replace(/^\{|\}$/g, ' ')).join('\n""\n')}\n---\n`);
  const taken = new Set([...declared, ...[...codeOf.values()].flatMap(maybeParameters)]);
  for (const name of component.locals.keys()) if (taken.has(name)) fail('a name used twice');

  const used = new Set([...scan.tags.map(t => t.name.split('.')[0]), ...[...codeOf.values()].flatMap(identifiersRead)].filter(name => component.imported.has(name)));
  for (const name of used) if (taken.has(name) || component.locals.has(name)) fail('an import whose name is used twice');
  const imports = importsFor(input, used, loops);

  const edits: Splice[] = [], checks: Splice[] = [];
  /** Spans an edit has already dealt with. */
  const done: Span[] = [];
  const isDone = (at: number) => done.some(s => at >= s.start && at < s.end);

  // `{show && <p />}` with a known `show`.
  for (const layer of scan.inCode) {
    const expr = layer.expr!;
    const guard = /^\{([^&]*)&&\s*(\(?)\s*$/.exec(markup.slice(expr.start, layer.start));
    const rest = markup.slice(endOf(layer), expr.end);
    const value = guard && (guard[2] ? /^\s*\)\s*\}$/ : /^\s*\}$/).test(rest) ? known(guard[1]) : null;
    if (!value || literalOf(guard![1])) continue;
    if (value.literal) {
      const whole = { start: expr.start, end: expr.end };
      if (layer.name === EMPTY && layer.close) {
        const inner = markup.slice(layer.openEnd, layer.close.start);
        // Code at its edge may become a text, or nothing: with spaces around, those would stand beside something else.
        const spaced = /\s/.test(markup[expr.start - 1] + markup[expr.end]);
        const bare = !(spaced && /^\s*\{|\}\s*$/.test(inner)) && fits(markup, scan.tags, whole, inner, folds);
        edits.push({ start: expr.start, end: layer.openEnd, text: bare ? '' : `<${EMPTY}>` },
          { start: layer.close.start, end: expr.end, text: bare ? '' : `</${EMPTY}>` });
      } else edits.push({ start: expr.start, end: layer.start, text: '' }, { start: endOf(layer), end: expr.end, text: '' });
    } else edits.push({ start: expr.start, end: layer.start, text: `{${value.literal === 0 || value.literal === '' ? literalCode(value.literal) : 'false'} && ${guard![2]}` });
    done.push({ start: expr.start, end: layer.start });
  }

  const reads = new Map<string, number>();
  let mark = 0;
  for (const region of regions) {
    const code = codeOf.get(region)!;
    const masked = maskSourceText(code, true);
    if (inDoubt.test(masked) || code.includes('<!--') || /\b(?:import|this|arguments|catch)\b/.test(masked)) fail('code in doubt');
    // `for (const post of posts)` takes a name again, and so may any other statement.
    if (STATEMENT.test(masked)) fail('a statement in code');
    if (region.attr && /<[A-Za-z/>!]/.test(masked)) fail('markup in an attribute');
    const test = /^\{\s*([\w$]+)\s*===?\s*["'`]/.exec(code);
    if (test && variants.has(test[1]) && /&&/.test(masked)) fail('a variant in a variant');
    if (region.expression && /^\{\s*[\w$.]+\s*===?\s*["'`]/.test(code) && /&&/.test(masked)) fail('variants');
    for (const name of identifiersRead(code)) {
      // `Math` of the component is not the `Math` of this page.
      if (pageNames.has(name) && !used.has(name) && !declared.has(name) && !component.locals.has(name)) fail('a name the page uses for something else');
    }
    const props = astroPropsRead(code);
    if (props.all || (masked.match(/(?<![\w$])Astro(?![\w$])/g)?.length ?? 0) !== props.names.length) fail('another use of Astro');

    // An attribute or a text that is known as a whole.
    const inner = region.expression ? { start: region.start + 1, end: region.end - 1 } : region;
    const text = markup.slice(inner.start, inner.end);
    const list = region.attr?.attr.name === 'class:list' ? /^\[([\s\S]*)\]$/.exec(trimmed(text)) : null;
    const parts = list ? splitTopLevel(list[1]).map(([part]) => part) : [text];
    /** Reads in front of a `??` that has only a literal behind it. */
    let fallbacks = parts.filter(part => formOf(part)?.fallback).length;
    if (region.attr && region.attr.attr.kind !== 'spread') {
      const { tag: owner, attr } = region.attr;
      let value = known(text);
      let name = attr.name;
      if (name === 'class:list' && !isComponentTag(owner.name)) {
        const values = parts.map(known);
        value = null;
        if (values.every(p => p && (!p.literal || typeof p.literal === 'string'))) {
          name = 'class';
          value = { literal: values.map(p => p!.literal).filter(Boolean).join(' ') || undefined };
        }
      }
      if (value && !(literalOf(text) && name === attr.name)) {
        const next = attribute(owner, name, value.literal);
        edits.push(next ? { start: attr.start, end: attr.end, text: next } : removeAttr(markup, attr));
        done.push(region);
      }
    } else if (region.expression && !isDone(region.start)) {
      const value = known(text);
      if (value && !literalOf(text)) {
        const shown = typeof value.literal === 'string' || typeof value.literal === 'number' ? String(value.literal)
          : value.literal ? null : '';
        const isText = shown !== null && isPlainText(shown) && fits(markup, scan.tags, region, shown, folds);
        edits.push({ start: region.start, end: region.end, text: isText ? textLiteral(shown) : `{${literalCode(shown ?? value.literal)}}` });
        done.push(region);
      }
    }

    // Every place that reads a property, also those already filled in: the last check wants them all.
    const found = [...masked.matchAll(new RegExp(`(?<![\\w$])(?:Astro\\s*\\.\\s*props\\s*\\??\\.\\s*(${IDENTIFIER})|(?<!(?<!\\.\\.)\\.\\s*)(${IDENTIFIER}))`, 'g'))];
    for (const m of found) {
      const [read, prop, local] = m;
      if (!prop && !component.locals.has(local)) continue;
      const before = masked.slice(0, m.index).trimEnd(), after = masked.slice(m.index + read.length).trimStart();
      if (!prop && /[{,]$/.test(before) && after.startsWith(':')) continue; // a key
      const start = region.start + m.index, end = start + read.length;
      const fallback = /^[)!\s]*\?\?/.test(after);
      if (fallback && --fallbacks < 0) fail('more than a literal behind ??');
      const value = prop ? rawValue(prop, fallback) : localValue(local);
      const key = prop ?? component.locals.get(local)!.key;
      // `{ post }` is short for `{ post: post }`.
      let short = '';
      if (/[{,]$/.test(before) && /^[,}]/.test(after)) {
        const open = openerOf(masked, m.index);
        if (open < 0 && region.start !== start && !region.attr) fail('a bracket in doubt');
        const isObject = open >= 0 && masked[open] === '{' && !(region.expression && open === 0) && masked[open - 1] !== '$';
        if (isObject) {
          if (prop || !/(?:[([,:=?&|]|\.\.\.|\breturn)$/.test(masked.slice(0, open).trimEnd()) && masked.slice(0, open).trim()) fail('a block or an object');
          short = `${local}: `;
        }
      }
      if (/^(?:=(?![=>])|\+\+|--|(?:[-+*/%&|^]|\*\*|&&|\|\||\?\?|<<|>>>?)=(?!=))/.test(after) || /(?:\+\+|--)$/.test(before)) fail('a property that is written');
      if (/(?:[:<|]\s*typeof|\b(?:as|satisfies)(?:\s+typeof)?)$/.test(before)) fail('a type');
      const name = `sqValue${mark++}$`;
      checks.push({ start, end, text: short + name });

      if (isLiteral(value)) {
        if ((value.literal === undefined || value.literal === null) && /^[.[(]/.test(after)) fail('a value that is not there');
      } else {
        reads.set(key, (reads.get(key) ?? 0) + (value.twice ? 2 : 1));
        if (value.calls && (reads.get(key)! > 1 || inCallback(markup, scan, start))) fail('a call read more than once');
        if (value.names.some(n => taken.has(n))) fail('a name the component uses for something else');
        if (/^(?:\(|\?\.\s*\()/.test(after) && value.member) fail('a method that would lose its object');
        if (/^`/.test(code.slice(m.index + read.length).trimStart()) || /\bnew$/.test(before)) fail('a property that is called');
      }
      if (isDone(start)) continue;
      const alone = trimmed(markup.slice(region.start, region.end)).replace(/^\{\s*|\s*\}$/g, '') === read;
      const filled = isLiteral(value) ? literalCode(value.literal) : alone ? value.whole : value.code;
      const bracket = isLiteral(value) && typeof value.literal === 'number' && !alone && (value.literal < 0 || /^[.[]/.test(after));
      const attr = region.attr?.attr;
      const shorthand = attr?.kind === 'shorthand';
      edits.push(shorthand ? { start: attr!.start, end: attr!.end, text: `${attr!.name}={${filled}}` }
        : { start, end, text: short + (bracket ? `(${filled})` : filled) });
    }
  }

  // Asked over marks no one else uses, so that a property the scan did not see stands out.
  const marked = unnamed(applySplices(markup, checks.filter(c => !regions.some(r => r.attr?.attr.kind === 'shorthand' && r.start <= c.start && r.end >= c.end))));
  const shorthands = new Set(scan.tags.flatMap(t => t.attrs.filter(a => a.kind === 'shorthand' && component.locals.has(a.name)).map(a => a.name)));
  for (const name of namesNeeded(marked)) {
    if (/^sqValue\d+\$$/.test(name) || HELD.test(name) || shorthands.has(name) || used.has(name)) continue;
    if (!isComponentTag(name) || !pageNames.has(name) || !scan.tags.some(t => t.name.split('.')[0] === name)) fail('a name left over');
  }

  let filled = applySplices(markup, edits);
  checkStyles(input, component.styles, filled, typed);
  for (;;) {
    const now = scanned(filled);
    const layer = now.tags.find(t => HELD.test(t.name));
    if (!layer) break;
    filled = put(filled, now, { start: layer.start, end: endOf(layer) }, slots.held[Number(HELD.exec(layer.name)![1])], folds, now.inCode.has(layer), true);
  }
  const result = placed(input, trimmed(filled), slot);
  for (const name of namesNeeded(unnamed(result))) if (!pageNames.has(name) && !used.has(name)) fail('a name the page does not have');
  return { markup: unnamed(result), imports };
}

/** Does the place stand in a function of the component? It may run many times, or never. */
function inCallback(markup: string, { tags, code }: Scan, at: number): boolean {
  const around = [...code, ...tags.flatMap(t => t.expr ? [t.expr] : []), ...tags.flatMap(t => t.attrs)];
  return around.some(s => s.start <= at && at < s.end && /=>/.test(markup.slice(s.start, at)));
}

/** Would the page show the same markup differently from the component? */
function checkPage({ pageSource, tag }: InlineInput): void {
  const { tags, complete } = scanFile(pageSource);
  if (!complete) fail('a page without an end');
  if (tags.some(isMath)) fail('a formula on the page');
  // Astro keeps the line breaks and indentation of what is written in these.
  for (let t = tags.find(other => other.start === tag.start) ?? fail('a tag that is not on the page'); t; t = tags[t.parent]) {
    if (/^(?:pre|listing|textarea)$/i.test(t.name) || isRawText(t)) fail('a place that shows line breaks');
  }
}

/** The names of the loops around the tag. */
function loopNames({ pageSource, tag }: InlineInput): Set<string> {
  const tags = scanFile(pageSource).tags;
  const names = new Set<string>();
  for (let t = tags.find(other => other.start === tag.start); t; t = tags[t.parent]) {
    if (t.expr) for (const name of boundNames(`---\n${pageSource.slice(t.expr.start + 1, t.start)}\n---\n`)) names.add(name);
  }
  return names;
}

/** The markup as it can stand where the tag stood, in the slot the tag had. */
function placed({ pageSource, tag }: InlineInput, markup: string, slot: string): string {
  const roots = scanned(markup).tags.filter(t => t.parent < 0 && !t.expr);
  // How Astro spaces a text or an expression depends on what stands around it, so only layers may stand here.
  let rest = markup;
  for (const t of [...roots].reverse()) rest = rest.slice(0, t.start) + rest.slice(endOf(t));
  if (!roots.length || trimmed(rest) || roots.some(t => t.name === EMPTY || t.name === 'Fragment')) fail('more than layers on the outermost level');
  if (/["{}]/.test(slot)) fail('a slot name in doubt');
  const pageTags = scanFile(pageSource).tags;
  // In code only one layer is a value, and a fragment around several shows some values differently.
  if (roots.length > 1 && standsInCode(pageTags.find(t => t.start === tag.start)!, pageTags)) fail('several layers in code');
  if (!slot) return markup;
  // Astro drops the space between two layers that go to a slot by name.
  if (roots.some((t, i) => i && endOf(roots[i - 1]) !== t.start)) fail('a space between layers for a slot');
  // `<my-card>` would show the name as an attribute.
  if (roots.some(t => t.name.includes('-'))) fail('a slot on a tag with a dash');
  return applySplices(markup, roots.map(t => ({ start: t.start + 1 + t.name.length, end: t.start + 1 + t.name.length, text: ` slot="${slot}"` })));
}
