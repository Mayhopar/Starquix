/**
 * task-207 D2 — see types.ts for the tier model and the ledger
 * (docs/plans/2026-08-11-task-207-variant-system-design.md) for every case.
 *
 * Deliberately line-oriented over the FIRST frontmatter fence only: a
 * multiline brace-matching regex over a whole .astro file is the classic
 * catastrophic-backtracking footgun (A16), and nothing we need lives outside
 * the fence.
 *
 * This is NOT the same parser as SqComponentView's buildStubProps, on purpose
 * (D7): that one answers "what value makes this render?", this one answers
 * "what may a user edit?". Unifying them would need a generated artifact with
 * a byte-parity test for ~80 lines of regex.
 */
import { literalValue, parseValueForm } from '../../../../preview-template/src/plugins/sq-prop-fallback.js';
import { readPropsDecl, scanTemplate, skipJs, splitFrontmatter } from '@/store/seo/astroScan';
import { camel, cap } from '@/utils/propOverrides';
import { propsTypes, typesItsProps, withoutSpans } from './instanceProps';
import { astroPropsRead, identifiersRead, maskSourceText } from './sourceText';
import { EMPTY_MANIFEST, type Control, type Manifest, type PropSpec } from './types';

/** Props that land in a class attribute or are ours, never user knobs (A13). */
const HIDDEN = /^(class|className|customClass|style|id|key|slot)$/i;
/** Props generated for hand edits on a placed copy. */
const OVERRIDE_PROP = /[a-z0-9](Class|Html)\d*$/;
export const isHidden = (name: string) => HIDDEN.test(name) || OVERRIDE_PROP.test(name);

/** A prop whose NAME reads as an asset path. Anchored so `srcset` misses. */
const MEDIA_NAME = /^(src|image|img|poster|thumb|thumbnail|avatar|logo|cover|photo|picture|video)\d*$/i;

const humanize = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());

interface Tags {
  media?: boolean;
  hidden?: boolean;
  label?: string;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
}

/** Tags ride a `/** … *​/` comment on the line(s) directly above the prop. */
function parseTags(comment: string): Tags {
  const t: Tags = {};
  if (/@media\b/.test(comment)) t.media = true;
  if (/@hidden\b/.test(comment)) t.hidden = true;
  const label = comment.match(/@label\s+([^@*]+)/);
  if (label) t.label = label[1].trim();
  const unit = comment.match(/@unit\s+(\S+)/);
  if (unit) t.unit = unit[1];
  for (const k of ['min', 'max', 'step'] as const) {
    const m = comment.match(new RegExp(`@${k}\\s+(-?\\d+(?:\\.\\d+)?)`));
    if (m) t[k] = Number(m[1]);
  }
  return t;
}

/** Union of string and/or number literals → enum values; else null. */
function literalUnion(type: string): (string | number)[] | null {
  const parts = type.split('|').map(p => p.trim());
  if (parts.length < 2) return null;
  const out: (string | number)[] = [];
  for (const p of parts) {
    const str = p.match(/^(['"])(.*)\1$/);
    if (str) { out.push(str[2]); continue; }
    if (/^-?\d+(\.\d+)?$/.test(p)) { out.push(Number(p)); continue; }
    return null; // `string | null` and friends are not an enum (A7)
  }
  return out;
}

function controlForType(type: string, tags: Tags, name: string): Control | null {
  const t = type.replace(/;$/, '').trim();
  const isMedia = tags.media || MEDIA_NAME.test(name);
  if (/\[\]$/.test(t) || /^(readonly )?Array</.test(t)) {
    return isMedia ? { kind: 'slots' } : null; // string[] alt arrays: no control (A6)
  }
  if (/^number$/.test(t)) {
    const c: Control = { kind: 'number', unit: tags.unit ?? 'px' };
    if (tags.min !== undefined) c.min = tags.min;
    if (tags.max !== undefined) c.max = tags.max;
    if (tags.step !== undefined) c.step = tags.step;
    return c;
  }
  if (/^boolean$/.test(t)) return { kind: 'boolean' };
  const values = literalUnion(t);
  if (values) return { kind: 'enum', values };
  // `string`, `string | null`, `string | undefined`
  if (/^string(\s*\|\s*(null|undefined))*$/.test(t)) {
    return isMedia ? { kind: 'slot' } : { kind: 'text' };
  }
  return null; // objects, generics, unknown (A6)
}

interface TypedProps {
  props: PropSpec[];
  /** The properties without a control of their own, with their type. Hidden: null. */
  others: Map<string, string | null>;
  /** Added to another type (`extends X {…}`, `X & {…}`), whose properties are not named here. */
  added: boolean;
}

/** A line that is, or goes on with, a remark. */
const REMARK = /^\s*(\/\*|\*|\/\/)/;

/** Tier 2: `interface Props {…}` / `type Props = {…}`, also added to another type. */
function parseTyped(fm: string): TypedProps {
  const out: TypedProps = { props: [], others: new Map(), added: false };
  const head = /(?:interface\s+Props(\s+extends\s[^{;=]*)?|type\s+Props\s*=(\s*[^{};=]*[&|])?)\s*\{/.exec(fm);
  if (!head) return out;
  out.added = !!(head[1] || head[2]);
  const open = head.index + head[0].length - 1;
  let body = fm.slice(open + 1, skipJs(fm, open) - 1);
  // A remark on a line of its own may hold tags; one beside a property is no part of its type.
  if (body.includes('\n')) body = body.replace(/^([ \t]*\/\*.*?\*\/)[ \t]*(?=\S)/gm, '$1\n');
  body = body.split('\n').map(line => REMARK.test(line) ? line : maskSourceText(line)).join('\n');
  // What stands inside an object is no property.
  for (let before = ''; before !== body;) { before = body; body = body.replace(/\{[^{}]*\}/g, '()'); }
  body = body.replace(/:\s*\n\s*\|\s*/g, ': ').replace(/\s*\n\s*\|\s*/g, ' | '); // a long list, a choice per line
  // On one line, as the WordPress import writes it, a function type may hold a comma.
  const lines = body.includes('\n') ? body.split('\n').flatMap(line => REMARK.test(line) ? line : line.split(/;(?=\s*\w+\??\s*:)/)) : body.replace(/\([^()]*\)/g, '()').split(/[;,]/);
  let pending = '';
  for (const line of lines) {
    if (REMARK.test(line)) { pending += ` ${line}`; continue; }
    const m = line.match(/^\s*(\w+)\??\s*:\s*(.+?)\s*[;,]?\s*$/);
    if (!m) { pending = ''; continue; }  // index signatures, blanks, `}`
    const [, name, type] = m;
    const tags = parseTags(pending);
    pending = '';
    const hidden = tags.hidden || isHidden(name);
    const control = hidden ? null : controlForType(type, tags, name);
    if (control) out.props.push({ name, label: tags.label ?? humanize(name), control });
    else out.others.set(name, hidden ? null : type);
  }
  return out;
}

/** A type that is no choice list, whatever stands elsewhere. */
const PLAIN = /^(?:(?:string|number|boolean|null|undefined)(?:\s*\|\s*|$))+$/;

/** Tier 1: `const { a, b = 'x' } = Astro.props` — names + literal defaults. */
function parseDestructured(fm: string): PropSpec[] {
  const m = fm.match(/(?:const|let)\s*\{([\s\S]*?)\}\s*=\s*Astro\.props/);
  if (!m) return [];
  const out: PropSpec[] = [];
  for (const raw of m[1].split(',')) {
    const part = raw.trim();
    if (!part || part.startsWith('...')) continue;
    // `class: cls = '…'` — the SOURCE name is what the invocation writes.
    const named = part.match(/^(\w+)\s*(?::\s*\w+)?\s*(?:=\s*([\s\S]+))?$/);
    if (!named) continue;
    const [, name, rawDefault] = named;
    if (isHidden(name)) continue;
    const spec: PropSpec = {
      name,
      label: humanize(name),
      control: MEDIA_NAME.test(name) ? { kind: 'slot' } : { kind: 'text' },
    };
    const lit = rawDefault?.trim().match(/^(['"])([\s\S]*)\1$/);
    if (lit) spec.default = lit[2];
    out.push(spec);
  }
  return out;
}

/**
 * The frontmatter BODY (no `---` fences) → manifest. This is the shape the
 * component scan already returns (`ScannedComponent.frontmatter`, produced by
 * component-discovery's extractFrontmatter), so consumers holding scan data
 * call this rather than re-wrapping fences around it.
 */
export function manifestFromFrontmatter(frontmatter: string): Manifest {
  const typed = parseTyped(frontmatter);
  if (typed.props.length > 0 && !typed.added) return { props: typed.props };  // A3: types win
  const own = new Set(typed.props.map(p => p.name));
  const taken = parseDestructured(frontmatter).filter(p => !own.has(p.name) && typed.others.get(p.name) !== null)
    .map(p => !typesItsProps(frontmatter) || PLAIN.test(typed.others.get(p.name) ?? '') ? p : { ...p, unsure: true as const });
  const props = [...typed.props, ...taken];
  return props.length > 0 ? { props } : EMPTY_MANIFEST;
}

export function parseComponentManifest(source: string): Manifest {
  const fence = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fence) return EMPTY_MANIFEST;
  const manifest = manifestFromFrontmatter(fence[1]);
  const made = layerProps(source);
  return made.size ? { props: manifest.props.filter(p => !made.has(p.name)) } : manifest;
}

/**
 * The properties a change of a layer's text or image made (utils/propOverrides.ts):
 * read only as `Astro.props.h2Text ?? …`, on the element they are named after
 * (`h2Text`, `imgSrc`, `imgAlt`, with a number when the name was taken), or
 * handed on to a component inside (`<Card h2Text={Astro.props.cardH2Text} />`).
 * They are reset per layer, so they are no options.
 */
function layerProps(source: string): Set<string> {
  const made = new Set<string>(), read = new Set<string>();
  const fm = splitFrontmatter(source);
  if (!fm) return made;
  const note = (code: string) => { for (const name of [...astroPropsRead(code).names, ...identifiersRead(code)]) read.add(name); };
  /** `code` (with its braces) as one read of a property that `named` accepts; anything else is an ordinary read. */
  const take = (code: string, named: (prop: string, fallback?: string) => boolean) => {
    const form = parseValueForm(code);
    if (!form || !named(form.prop, form.fallback)) return note(code);
    made.add(form.prop);
    note(form.fallback ?? '');
  };
  const { tags, code } = scanTemplate(source, fm.templateStart);
  const elementProp = (tag: string, part: string) => (prop: string, fallback?: string) =>
    fallback !== undefined && prop.replace(/\d+$/, '') === `${camel(tag)}${part}`;
  for (const tag of tags) for (const a of tag.attrs) {
    if (a.kind === 'quoted' || a.kind === 'empty') continue;
    if (a.kind !== 'expression') { note(a.kind === 'template' ? `\`${a.value}\`` : a.value); continue; }
    take(`{${a.value}}`, tag.name === 'img' && (a.name === 'src' || a.name === 'alt') ? elementProp('img', cap(a.name))
      : /^[A-Z]/.test(tag.name) && /(?:Text|Src|Alt)\d*$/.test(a.name) ? prop => new RegExp(`\\w${cap(a.name)}\\d*$`).test(prop) : () => false);
  }
  for (const span of code) {
    const holder = tags.find(t => t.close && t.openEnd <= span.start && t.close.start >= span.end
      && !source.slice(t.openEnd, span.start).trim() && !source.slice(span.end, t.close.start).trim());
    take(source.slice(span.start, span.end), holder && /^[a-z]/.test(holder.name) ? elementProp(holder.name, 'Text') : () => false);
  }
  // The frontmatter without the declaration of the properties and their destructuring.
  const cuts = propsTypes(fm.code);
  const taken = readPropsDecl(source, fm);
  if (taken) cuts.push({ start: taken.inner.start - fm.codeStart, end: taken.inner.end - fm.codeStart });
  note(withoutSpans(fm.code, cuts));
  // Taken out of a spread (`{ h2Text, ...rest }`) is no use of it; a default or a use of the variable is.
  for (const e of taken?.entries ?? []) if (e.defaultText !== undefined || read.has(e.alias)) read.add(e.key);
  return new Set([...made].filter(name => !read.has(name)));
}

/**
 * task-207 D11 + Task 7: the manifest for a component the scan already read.
 *
 * `fallback` is load-bearing, not defensive: only LOCAL mode scans the user's
 * folder, so in WC there is no scan entry for `sq/Media.astro` at all and the
 * inlined MEDIA_MANIFEST is the only source. Same code path in both runtimes,
 * which is D9's whole point — WC just resolves to the fallback.
 */
export function manifestForComponent(
  components: Array<{ path: string; frontmatter?: string }>,
  path: string,
  fallback: Manifest = EMPTY_MANIFEST,
): Manifest {
  const frontmatter = components.find(c => c.path === path)?.frontmatter;
  if (!frontmatter) return fallback;
  const parsed = manifestFromFrontmatter(frontmatter);
  return parsed.props.length > 0 ? parsed : fallback;
}

/**
 * The value each prop has when the tag does not pass it: a literal default in
 * the `Astro.props` destructuring, or the fallback of `Astro.props.x ?? "…"`.
 */
export function propDefaults(source: string): Record<string, string | number | boolean> {
  source = maskSourceText(source);
  const out: Record<string, string | number | boolean> = {};
  const literal = `("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|true|false|-?\\d+(?:\\.\\d+)?)`;
  const note = (name: string, raw: string) => {
    out[name] ??= raw === 'true' || raw === 'false' ? raw === 'true' : /^["']/.test(raw) ? literalValue(raw) ?? '' : Number(raw);
  };
  const destructured = /(?:const|let)\s*\{([\s\S]*?)\}\s*=\s*Astro\.props/.exec(source)?.[1] ?? '';
  for (const m of destructured.matchAll(new RegExp(`(\\w+)\\s*(?::\\s*\\w+\\s*)?=\\s*${literal}\\s*(?=,|$)`, 'g'))) note(m[1], m[2]);
  for (const m of source.matchAll(new RegExp(`Astro\\.props\\.(\\w+)\\s*\\?\\?\\s*${literal}\\s*(?=[};)]|$)`, 'g'))) note(m[1], m[2]);
  return out;
}
