/**
 * Free placement on a component page (owner, 2026-12-19: one artboard, every
 * layer draggable, as in Figma).
 *
 * A layer's place is three ordinary classes on its own tag in the page file:
 * `absolute left-[Xpx] top-[Ypx]`. A component held by the page carries them on
 * its usage tag (`<Button class="absolute …" />`) and its root forwards the
 * `class` prop, so the place never enters the component's own markup.
 */
import type { SourceLocation } from '@/bridge/types';
import type { DurableFileChange } from './types';
import { readOpeningTag } from '@/vite-plugin/ast-updater';
import { replaceOrAddClassAttribute } from '../../../../preview-template/src/plugins/sq-class-ownership.js';
import { acceptFileChanges, finishAcceptedFiles } from './fileAcceptance';
import { readProjectedSourceState } from './projectedSource';
import { prepareSourceGesture } from './sourceGesture';
import type { MutationSnapshot } from '@/store/documentMutation';

/** A component made here takes its place on the page from the usage tag's `class`. */
export const CLASS_PROP = 'const { class: className } = Astro.props;';

/** Room between a section and its variants, and between two variants. */
export const SET_GAP = 16;

/** The line and column of an offset in a source. */
export function locationAt(source: string, offset: number): SourceLocation {
  const before = source.slice(0, offset);
  return { file: '', line: before.split('\n').length, column: offset - (before.lastIndexOf('\n') + 1) + 1 };
}

const POSITION = /^(?:static|relative|absolute|fixed|sticky)$/;
const OFFSET = /^(left|top)-\[(-?\d+)px\]$/;
/** Any side a layer is pinned to (`right-4`, `-top-2`, `inset-x-0`), not Tailwind's `inset-shadow-…` / `inset-ring-…`. */
const INSET = /^-?(?:inset(?:-[xy])?|left|right|top|bottom)-(?!shadow|ring)/;
const isPlace = (token: string) => POSITION.test(token) || INSET.test(token);
const tokens = (classes: string) => classes.split(/\s+/).filter(Boolean);

/** The place classes of a class list, and the rest of it. */
export function splitPlace(classes: string): { place: string; rest: string } {
  const all = tokens(classes);
  return { place: all.filter(isPlace).join(' '), rest: all.filter(t => !isPlace(t)).join(' ') };
}

/** The class list standing at `place` (its place classes) instead of its own. */
export const atPlace = (classes: string, place: string) => [splitPlace(classes).rest, place].filter(Boolean).join(' ');

/** The offset a class list holds, null per axis when it holds none. */
export function readOffset(classes: string): { x: number | null; y: number | null } {
  const out: { x: number | null; y: number | null } = { x: null, y: null };
  for (const token of tokens(classes)) {
    const m = token.match(OFFSET);
    if (m) out[m[1] === 'left' ? 'x' : 'y'] = Number(m[2]);
  }
  return out;
}

/** The class list placed at x, y: its own classes first, the place last. */
export function withOffset(classes: string, x: number, y: number): string {
  return [...tokens(classes).filter(t => !isPlace(t)), 'absolute', `left-[${Math.round(x)}px]`, `top-[${Math.round(y)}px]`].join(' ');
}

/** Move offsets, never the natural flow position of a relative element.
 * effectiveClasses supplies component-root defaults when a usage has no own offsets.
 * Keep non-pixel authored lengths as CSS calc expressions instead of treating them as absent.
 */
export function moveOffsetClasses(classes: string, dx: number, dy: number, rendered: { x: number; y: number }, effectiveClasses = classes): string {
  const own = tokens(classes);
  const effective = tokens(effectiveClasses);
  const position = own.find(t => POSITION.test(t)) ?? effective.find(t => POSITION.test(t)) ?? 'absolute';
  const relative = position === 'relative';
  const inset = (side: string) => {
    const pattern = new RegExp(`^-?${side}-(.+)$`);
    const token = [...own].reverse().find(t => pattern.test(t)) ?? [...effective].reverse().find(t => pattern.test(t));
    if (!token) return null;
    const value = token.match(pattern)![1];
    const sign = token.startsWith('-') ? -1 : 1;
    if (value === 'auto') return null;
    if (/^\[.*\]$/.test(value)) {
      const raw = value.slice(1, -1);
      if (/^-?[\d.]+px$/.test(raw)) return Number.parseFloat(raw) * sign;
      return sign < 0 ? `(${raw})_*_-1` : raw;
    }
    if (/^[\d.]+$/.test(value)) return Number(value) * 4 * sign;
    if (value === 'px') return sign;
    if (value === 'full') return `${sign * 100}%`;
    const fraction = value.match(/^(\d+)\/(\d+)$/);
    if (fraction) return `${sign * Number(fraction[1]) / Number(fraction[2]) * 100}%`;
    throw new Error(`Cannot resolve authored inset ${token}`);
  };
  const axis = (side: string, opposite: string, delta: number, fallback: number) => {
    let base = inset(side);
    if (base === null && relative) {
      const other = inset(opposite);
      base = typeof other === 'number' ? -other : other === null ? 0 : `(${other})_*_-1`;
    }
    base ??= fallback;
    return typeof base === 'number' ? `${side}-[${Math.round(base + delta)}px]` : `${side}-[calc(${base}_+_${Math.round(delta)}px)]`;
  };
  // An absolute layer anchored by right/bottom alone is re-anchored to left/top: with both sides set it would stretch.
  const reanchored = (t: string) => !relative
    && ((inset('left') === null && /^-?right-/.test(t)) || (inset('top') === null && /^-?bottom-/.test(t)));
  return [...own.filter(t => !POSITION.test(t) && !/^-?(?:left|top)-/.test(t) && !reanchored(t)), position,
    axis('left', 'right', dx, rendered.x), axis('top', 'bottom', dy, rendered.y)].join(' ');
}

/** A tag's literal class attribute, the space before it included. */
export const LITERAL_CLASS = /\sclass(?:Name)?\s*=\s*(["'])([\s\S]*?)\1/;

/** The literal class value of an opening tag: '' when it has none, null when code builds it. */
export function literalClass(tag: string): string | null {
  if (/\sclass:list\s*=|\sclass(?:Name)?\s*=\s*\{/.test(tag)) return null;
  return tag.match(LITERAL_CLASS)?.[2] ?? '';
}

export const offsetOf = (source: string, loc: Pick<SourceLocation, 'line' | 'column'>) =>
  source.split('\n').slice(0, loc.line - 1).reduce((n, line) => n + line.length + 1, 0) + loc.column - 1;

/** Replace the opening tag at `location` with `next(tag)`. Pure. */
export function rewriteOpeningTag(source: string, location: SourceLocation, next: (tag: string) => string): string {
  const tag = readOpeningTag(source, location);
  const near = offsetOf(source, location);
  let at = source.lastIndexOf(tag, near);
  if (at === -1 || near - at > tag.length) at = source.indexOf(tag, Math.max(0, near - 1));
  if (at === -1) throw new Error('Could not find that layer in the page file');
  return `${source.slice(0, at)}${next(tag)}${source.slice(at + tag.length)}`;
}

/** Replace the literal classes of the tag at `location`; without any left the attribute goes. Null when code builds them. Pure. */
export function rewriteClasses(source: string, location: SourceLocation, next: (classes: string) => string): string | null {
  const classes = literalClass(readOpeningTag(source, location));
  if (classes === null) return null;
  const value = next(classes);
  return rewriteOpeningTag(source, location, tag => value ? replaceOrAddClassAttribute(tag, location.file, value, classes) : tag.replace(LITERAL_CLASS, ''));
}

export interface MoveLayerPlanInput {
  pageFile: string;
  pageSource: string;
  /** The layer's own tag in the page file (a component's usage tag). */
  location: SourceLocation;
  effectiveClasses?: string;
  dx: number;
  dy: number;
  /** Where the layer renders now, used when its tag holds no offset yet. */
  rendered: { x: number; y: number };
}

/** Plan one drag of a layer on a component page. Pure. */
export function planMoveLayer(input: MoveLayerPlanInput): DurableFileChange[] {
  const { pageFile, pageSource, location, dx, dy, rendered } = input;
  if (location.file !== pageFile) throw new Error('That layer belongs to another file');
  const afterSource = rewriteClasses(pageSource, location, classes => moveOffsetClasses(classes, dx, dy, rendered, input.effectiveClasses));
  if (afterSource === null) throw new Error("This layer's classes are built in code, so it cannot be dragged");
  return afterSource === pageSource ? [] : [{ file: pageFile, beforeSource: pageSource, afterSource }];
}

export interface MoveLayerGesture extends Omit<MoveLayerPlanInput, 'pageSource'> {
  projectId: string;
  snapshot?: MutationSnapshot;
}

/** The gesture: one drag is one accepted file change, so one undo step. */
export async function moveLayerOnComponentPage(args: MoveLayerGesture): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    // Planned inside the acceptance slot, as make component does: an earlier drag
    // not on disk yet is included, and the scanned place is mapped through it.
    const gesture = prepareSourceGesture(args.projectId);
    const accepted = await acceptFileChanges(`wc://${args.projectId}`, async () => {
      const pageSource = await readProjectedSourceState(args.projectId, args.pageFile);
      if (pageSource === null) throw new Error('This component page has no file yet');
      return planMoveLayer({ ...args, location: await gesture.resolve(args.location), pageSource });
    }, undefined, () => {}, args.snapshot);
    void finishAcceptedFiles(accepted);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
