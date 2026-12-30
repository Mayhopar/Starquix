import type * as Y from 'yjs';
import { parseKey, type SourceLocation } from '@/store/types';
import {
  forEachEditedSourceClassEntry, forEachSourceImageAttrsEntry,
  forEachSourceLinkAttrsEntry, isFromFiles, sourceBaseValue, IMAGE_BASE_FIELD,
} from '@/store/sourceOverrideEntries';
import { forEachSourceTextEntry } from '@/store/sourceTextEntries';
import { sameTokenSet } from '@/core/classes';
import { readTagProps } from '@/core/manifest/instanceProps';
import { placementsIn, readsOverrideProp, type OverrideKind } from '@/utils/propOverrides';
import { extractOpeningTag, readElementContent } from '@/vite-plugin/ast-updater';
import { basenameFromAstroSource, isLayoutFile } from '@/utils/astroAssetPaths';
import { decodeInnerHtmlEntities } from '../../../preview-template/src/plugins/sq-prop-fallback.js';

export type OverlayChange = 'text' | 'style' | 'image' | 'link';
/** One edit the files can't carry: its canvas key (to select it), the component file, and what kind of change it is.
 *  `value`: what was edited (one edit can sit in several copies). `mixed`: the files carry another edit of the same copy. */
export interface BlockedEdit { key: string; file: string; change: OverlayChange; value?: string; mixed?: boolean }

const EXCERPT = 40;
/** At most EXCERPT code points, cut between whole characters (an emoji can be several code points). */
function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if ([...flat].length <= EXCERPT) return flat;
  let out = '', size = 0;
  // Not in the ES2020 lib types.
  const { Segmenter } = Intl as unknown as { Segmenter: new () => { segment(s: string): Iterable<{ segment: string }> } };
  for (const { segment } of new Segmenter().segment(flat)) {
    size += [...segment].length;
    if (size >= EXCERPT) break; // room for the …
    out += segment;
  }
  return `${out}…`;
}

/** The refusal in plain words: which component, what changed, what to do (owner 2026-12-12: the old copy was cryptic). */
export type BlockedEdits = readonly [BlockedEdit, ...BlockedEdit[]];
export function instanceOverlayCopy(edits: BlockedEdits, verb: 'publish' | 'export'): { title: string; detail: string } {
  const [first] = edits;
  const name = basenameFromAstroSource(first.file) ?? first.file; // the Component options heading's name
  const [push, reset] = isLayoutFile(first.file) // the words of its own menu (DesignBar/InstanceMenu.tsx)
    ? ['Push changes to source', 'Reset to master'] : ['Push changes to main component', 'Reset all changes'];
  const others = new Set(edits.map(e => JSON.stringify([e.change, e.file, ...(e.value === undefined ? ['key', e.key] : [e.value])]))).size - 1;
  const more = others ? ` (and ${others} more)` : '';
  const text = first.change === 'text' && first.value ? excerpt(first.value) : '';
  return {
    title: `Your ${first.change} change ${text && `“${text}” `}to ${name}${more} can't be ${verb}ed yet.`,
    // Push and Reset act on the whole copy: they would also take the edits its page already carries.
    detail: `It exists only in the editor, so the site would lose it. ${first.mixed
      ? `Make the same change in ${name} itself (updates every page), or undo it.`
      : `Select it, then in Component options pick ${push} (updates ${name} on every page) or ${reset}.`}`,
  };
}

export class InstanceOverlayExportError extends Error {
  constructor(readonly edits: BlockedEdits) {
    const copy = instanceOverlayCopy(edits, 'publish');
    super(`${copy.title} ${copy.detail}`); this.name = 'InstanceOverlayExportError';
  }
}

const utf8 = new TextEncoder();
/** For link edits, whose rules are the ones they always had. Is `line:column` (1-based; the canvas keys elements by it)
 *  on an element? One starts there (the column as characters OR UTF-8 bytes: non-ASCII text earlier on the line), or a
 *  multi-line opening tag spans it — a key can point at the line such a tag ENDS on (ast-updater findOpeningBracket,
 *  minus its fuzzy same-line scan). */
function onElement(source: string, line: number, column: number): boolean {
  const content = source.replace(/\r\n/g, '\n'); const lines = content.split('\n');
  const text = lines[line - 1];
  if (text === undefined) return false;
  if (text[column - 1] === '<' || utf8.encode(text)[column - 1] === 0x3c) return true;
  const at = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, column - 1);
  const lt = content.lastIndexOf('<', at);
  const tag = lt < 0 ? null : extractOpeningTag(content, lt);
  return !!tag && lt + tag.tagContent.length >= at;
}

/** `unread`: the tag's end cannot be trusted (an apostrophe in a comment misleads the reader), so nothing in it is evidence. */
interface Tag { text: string; name: string; loc: SourceLocation; unread: boolean }

/** The elements `line:column` (1-based; the canvas keys elements by it) names, the column as characters OR UTF-8 bytes
 *  (non-ASCII text earlier on the line): one whose tag starts there (at its `<`, or one later: the tagger keys an
 *  element with an omitted end tag at its tag name), whose content starts there, or whose multi-line opening tag ends on
 *  that line. Further inside a one-line tag there is none: the element that was there moved. What looks like a tag in the
 *  frontmatter counts too: where that ends is not certain. */
function elementsAt(source: string, file: string, line: number, column: number): Tag[] {
  const lines = source.split('\n');
  const text = lines[line - 1];
  if (text === undefined) return [];
  const lineStart = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  const byteColumn = [...text].reduce((c, ch) => (c.bytes < column - 1 ? { bytes: c.bytes + utf8.encode(ch).length, at: c.at + ch.length } : c), { bytes: 0, at: 0 }).at;
  const found = new Map<number, Tag>();
  for (const col of new Set([column - 1, byteColumn])) {
    const at = lineStart + col;
    if (col > text.length) continue;
    const afterTag = /(?<!=)>$/.test(source.slice(0, at)), tagEndsLater = /(?<!=)>/.test(text.slice(col));
    for (const { 1: name, index: start } of source.matchAll(/<([a-z][\w.:-]*)/gi)) {
      if (start > at) break;
      const tag = extractOpeningTag(source, start), end = tag?.endOffset ?? Infinity, above = start < lineStart;
      const named = start === at || start + 1 === at || end === at || (above && at < end && !source.slice(at, end).includes('\n'));
      // Read as going on past a place where a tag may well have ended.
      if (!named && !(at < end && (afterTag || (above && tagEndsLater)))) continue;
      const before = source.slice(0, start).split('\n');
      found.set(start, { text: tag?.tagContent ?? '', name, unread: !named || !tag || tag.tagContent.includes('</'),
        loc: { file, line: before.length, column: before[before.length - 1].length + 1 } });
    }
  }
  return [...found.values()];
}

const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
const NATIVE = /^(?!slot$)[a-z][a-z\d]*$/;
const MEDIA = /^(img|video|audio|source|track|iframe|embed|input|picture|object)$/;
/** Hides comments and raw text, and all of a file with raw content. Used only on what could prove an edit safe: hiding too much makes it block. */
const live = (source: string) => /\bis:raw\b/.test(source) ? '' : source.replace(/<!--[\s\S]*?(?:-->|$)|\/\*[\s\S]*?(?:\*\/|$)|(?<!:)\/\/[^\n]*|<(script|style|textarea|title)\b[\s\S]*?(?:<\/\1>|$)/gi, m => m.replace(/[^\n]/g, ' '));
/** Could the code after `before` be inside a string, an attribute value, a comment or raw text? Any backtick or backslash
 *  above it, or any quote on its line that is not a plain `name="value"`, is reason enough. */
const maybeQuoted = (before: string) =>
  /[`\\]|=\s*"[^"]*$|=\s*'[^']*$|<!--(?:(?!-->)[\s\S])*$|\/\*(?:(?!\*\/)[\s\S])*$|<(script|style|textarea|title)\b(?:(?!<\/\1)[\s\S])*$/i.test(before)
  || /["']/.test(before.slice(before.lastIndexOf('\n') + 1).replace(/=("[^"'{}<>]*"|'[^"'{}<>]*')/g, ''));
const bare = (html: string) => decodeInnerHtmlEntities(html).replace(/\s+/g, '');
const ENTITY = /&(?!(?:nbsp|lt|gt|quot|amp|#39);)[#a-z]/i;
/** The same inside an attribute, where `&name=` is no entity. */
const ATTR_ENTITY = /&(?!(?:lt|gt|quot|amp|#39);|[a-z\d]+=)(?:#|[a-z\d]{2})/i;
/** Without the spaces and line breaks around it. A non-breaking space is text. */
const edge = (text: string) => text.replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, '');
/** Does a literal in the files say exactly `value`? Only the layout around a text may differ. */
const says = (kind: OverrideKind, literal: string, value: string) => kind === 'class' ? sameTokenSet(literal.split(/\s+/).filter(Boolean), value)
  : literal === value || (kind === 'text' && edge(literal) === value);
/** One edited value of an entry. `kind: null` = nothing a page prop can carry. */
interface EditedValue { kind: OverrideKind | null; value: string; attribute?: string; base?: string }

/**
 * Files-truth artifacts carry only what is in the files. Refuse the placement
 * edits the site would lose. A value the files are known to carry has a mark
 * (isFromFiles). Entries stored before the mark existed are judged by a few
 * plain facts, and refused whenever those do not settle it (every case:
 * __tests__/publishOriginMatrix.test.ts). Same edited-entry iterators as
 * persistence and preview; it only reads.
 */
export function assertNoUnpushedInstanceOverlays(doc: Y.Doc, files: ReadonlyMap<string, string>): void {
  const sources = new Map([...files].map(([file, source]) => [file, source.replace(/\r\n/g, '\n')]));
  let pages: [string, string][] | undefined;
  /** The source above `index` is markup a tag at `index` really belongs to. */
  const real = (file: string, index: number) => !maybeQuoted(sources.get(file)!.slice(0, index));
  /** The props through which some tag placing `component` passes exactly `value`, as a literal. */
  const passing = (component: string, kind: OverrideKind, value: string) => {
    pages ??= [...sources].map(([file, source]) => [file, live(source)]);
    return pages.flatMap(([file, masked]) => placementsIn(masked, file, component).flatMap(usage => {
      try {
        const source = sources.get(file)!;
        if (!real(file, source.split('\n').slice(0, usage.line - 1).reduce((n, l) => n + l.length + 1, usage.column - 1))) return [];
        const { values, code, spread } = readTagProps(source, usage);
        return spread ? [] : Object.keys(values).filter(p => !code.has(p) && typeof values[p] === 'string' && says(kind, values[p] as string, value));
      } catch { return []; }
    }));
  };
  /** Does a picture in `file` show `prop`? */
  const pictureShows = (file: string, prop: string) => /^[\w$]+$/.test(prop) && [...live(sources.get(file)!).matchAll(
    new RegExp(`<img\\s+(?:[\\w:-]+(?:="[^"]*")?\\s+)*src=\\{\\s*Astro\\.props\\.${prop.replace(/\$/g, '\\$')}(?![\\w$])`, 'g'))].some(({ index }) => real(file, index));

  /** Is the edit surely not one the site would lose from this element? Throws when the source cannot be read. */
  const safe = (tag: Tag, { kind, value, base }: EditedValue): boolean => {
    if (!kind || tag.unread) return false;
    if (tag.name === 'slot' && !tag.text.includes('is:inline')) return true; // renders no element, so none was edited here
    const known = !!base?.trim();
    let own: string; // what the element says itself, as a plain literal. Set by code, or by both: not comparable
    if (kind === 'text') {
      if (VOID.test(tag.name)) return true; // holds no text
      if (/\bset:(html|text)\b/.test(tag.text) || !NATIVE.test(tag.name)) return false;
      const content = readElementContent(sources.get(tag.loc.file)!, tag.loc);
      if (known && /^\s*(?:<img(?=[\s/>])[^>]*>\s*)+$/.test(content)) return true; // only pictures left
      // The canvas spaces text around inline markup its own way.
      if (/[{}<]/.test(content) || ENTITY.test(content)) return false;
      own = decodeInnerHtmlEntities(content);
      if (own === value) return true;
      // An edit of the spacing alone (a line break, a non-breaking space) cannot be compared.
      if (says(kind, own, value) || (known && edge(own).replace(/[ \t\n\f\r]+/g, ' ') === edge(value)))
        return !known || base === value || base!.replace(/\s+/g, ' ').trim() !== value.replace(/\s+/g, ' ').trim();
      if (known && bare(own).includes(bare(base!))) return false; // still as it was when edited (the scan cuts long values)
    } else {
      const { values, code, spread } = readTagProps(sources.get(tag.loc.file)!, tag.loc);
      const names = [...Object.keys(values), ...code];
      // `className` and `class:list` set the classes too.
      if (spread || code.has(kind) || (kind === 'class' && names.some(name => /^class./i.test(name)))) return false;
      if (typeof values[kind] !== 'string' && (kind !== 'class' || kind in values)) return false;
      own = (values[kind] as string | undefined) ?? '';
      // An entity it cannot decode; the attribute twice, or in capitals.
      const spelled = tag.text.match(new RegExp(`(?<![\\w:?&-])${kind}\\s*=`, 'gi'))?.length ?? 0;
      if (ATTR_ENTITY.test(tag.text) || spelled > Number(kind in values)) return false;
      if (says(kind, own, value)) return true;
      // Its base is still on the tag, however that is spelled.
      const texts = [tag.text, decodeInnerHtmlEntities(tag.text), own];
      if (known && (kind === 'class' ? base!.trim().split(/\s+/) : [base!]).every(part => texts.some(text => text.includes(part)))) return false;
    }
    // A value passed to this component can be another element's: it settles nothing unless this one visibly changed.
    // Only a `src` is often stored without its base: then another picture here must show the passed prop.
    if (!own.trim() || (!known && kind !== 'src')) return false;
    return passing(tag.loc.file, kind, value).some(prop => known || pictureShows(tag.loc.file, prop));
  };

  const blocked: (BlockedEdit & { copy: string })[] = [];
  const carriedCopies = new Set<string>();
  const check = (key: string, file: string, change: OverlayChange, mapName: string, values: EditedValue[]) => {
    const at = parseKey(key);
    if (at?.type !== 'source' || !at.placement) return;
    const copy = `${at.file}~${at.placement}`;
    const open = values.filter(v => {
      const marked = change !== 'link' && isFromFiles(doc, mapName, key, v.attribute);
      if (marked) carriedCopies.add(copy);
      return !marked;
    });
    // An edit on a deleted component renders nowhere and cannot be selected to Push/Reset: `files` holds every .astro
    // file, so a missing one is gone (owner run 2026-12-12). A missing file of another type is unknown: it still blocks.
    const known = files.has(at.file);
    if (!known && at.file.endsWith('.astro')) return;
    // The canvas counts more line breaks than `\n`: with one of those, no position here can be trusted.
    const elements = known && !/[\r\u2028\u2029]/.test(sources.get(at.file)!) ? elementsAt(sources.get(at.file)!, at.file, at.line, at.col) : null;
    // An edit keyed to where no element is any more (the file moved on: lines removed above it) applies to nothing
    // on the canvas and cannot be selected to Push/Reset — shipping without it is what the user sees (owner run 2026-10-16).
    if (change === 'link' ? known && !onElement(files.get(at.file)!, at.line, at.col) : elements && !elements.length) return;
    // A `src` proves the edit was made on a media element: plain text elements are others.
    const src = values.some(v => v.kind === 'src');
    const reads = (loc: SourceLocation, kind: OverrideKind) => { try { return readsOverrideProp(sources.get(at.file)!, loc, kind); } catch { return false; } };
    const left = open.filter(v => {
      if (change === 'link') {
        const passes = known && !!v.kind && reads({ file: at.file, line: at.line, column: at.col }, v.kind);
        if (passes) carriedCopies.add(copy);
        return !passes;
      }
      if (!elements) return true;
      const read = elements.filter(tag => v.kind && !tag.unread && reads(tag.loc, v.kind));
      const passes = elements.every(tag => {
        if (read.includes(tag)) return true;
        if (src && !tag.unread && NATIVE.test(tag.name) && !MEDIA.test(tag.name) && !/data-sq-media|\.\.\./.test(tag.text)) return true;
        try { return safe(tag, v); } catch { return false; }
      });
      if (passes && read.length) carriedCopies.add(copy);
      return !passes;
    });
    if (!left.length) return;
    const value = change === 'link' ? undefined : change === 'image'
      ? JSON.stringify(left.map(v => [v.attribute, v.value]).sort()) : values[0].value;
    blocked.push({ key, file, change, copy, ...(value === undefined ? {} : { value }) });
  };
  forEachEditedSourceClassEntry(doc, ({ key, file, classes }) =>
    check(key, file, 'style', 'sourceClasses', [{ kind: 'class', value: classes, base: sourceBaseValue(doc, 'sourceClasses', 'baseClasses', key) }]));
  forEachSourceTextEntry(doc, ({ key, file, textContent }) =>
    check(key, file, 'text', 'sourceText', [{ kind: 'text', value: textContent, base: sourceBaseValue(doc, 'sourceText', 'baseText', key) }]));
  forEachSourceImageAttrsEntry(doc, ({ key, file, attributes }) =>
    check(key, file, 'image', 'sourceImageAttributes', Object.entries(attributes).map(([attribute, value]) => ({ attribute, value,
      kind: attribute === 'src' || attribute === 'alt' ? attribute : null,
      // The stored base is the picture's `src`.
      base: attribute === 'src' ? sourceBaseValue(doc, 'sourceImageAttributes', IMAGE_BASE_FIELD, key) : undefined }))));
  forEachSourceLinkAttrsEntry(doc, ({ key, file, attributes, markup: html }) =>
    check(key, file, 'link', 'sourceLinkAttributes', [...(Object.keys(attributes).length ? [{ kind: null, value: '' }] : []),
      ...(html !== undefined ? [{ kind: 'text' as const, value: html }] : [])]));
  const [first, ...rest] = blocked.map(({ copy, ...edit }): BlockedEdit => (carriedCopies.has(copy) ? { ...edit, mixed: true } : edit));
  if (first) throw new InstanceOverlayExportError([first, ...rest]);
}
