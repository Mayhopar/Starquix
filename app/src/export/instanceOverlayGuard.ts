import type * as Y from 'yjs';
import { parseKey } from '@/store/types';
import {
  forEachEditedSourceClassEntry, forEachSourceImageAttrsEntry,
  forEachSourceLinkAttrsEntry,
} from '@/store/sourceOverrideEntries';
import { forEachSourceTextEntry } from '@/store/sourceTextEntries';
import { readsOverrideProp, type OverrideKind } from '@/utils/propOverrides';
import { extractOpeningTag } from '@/vite-plugin/ast-updater';
import { basenameFromAstroSource, isLayoutFile } from '@/utils/astroAssetPaths';

export type OverlayChange = 'text' | 'style' | 'image' | 'link';
/** One edit the files can't carry: its canvas key (to select it), the component file, and what kind of change it is. */
export interface BlockedEdit { key: string; file: string; change: OverlayChange }

/** The refusal in plain words: which component, what changed, what to do (owner 2026-12-12: the old copy was cryptic). */
export type BlockedEdits = readonly [BlockedEdit, ...BlockedEdit[]];
export function instanceOverlayCopy([first, ...rest]: BlockedEdits, verb: 'publish' | 'export'): { title: string; detail: string } {
  const name = basenameFromAstroSource(first.file) ?? first.file; // the Component options heading's name
  const [push, reset] = isLayoutFile(first.file) // the words of its own menu (DesignBar/InstanceMenu.tsx)
    ? ['Push changes to source', 'Reset to master'] : ['Push changes to main component', 'Reset all changes'];
  const more = rest.length ? ` (and ${rest.length} more)` : '';
  return {
    title: `Your ${first.change} change to ${name}${more} can't be ${verb}ed yet.`,
    detail: `It exists only in the editor, so the site would lose it. Select it, then in Component options pick ${push} (updates ${name} on every page) or ${reset}.`,
  };
}

export class InstanceOverlayExportError extends Error {
  constructor(readonly edits: BlockedEdits) {
    const copy = instanceOverlayCopy(edits, 'publish');
    super(`${copy.title} ${copy.detail}`); this.name = 'InstanceOverlayExportError';
  }
}

const utf8 = new TextEncoder();
/** Is `line:column` (1-based; the canvas keys elements by it) on an element? One starts there (the column as characters
 *  OR UTF-8 bytes: non-ASCII text earlier on the line), or a multi-line opening tag spans it — a key can point at the line
 *  such a tag ENDS on (ast-updater findOpeningBracket, minus its fuzzy same-line scan). */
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

/**
 * Files-truth artifacts carry only what is in the files. An instance edit
 * written as a page prop (utils/propOverrides.ts) IS in the files — its
 * element reads the override prop. Refuse only placement edits whose element
 * does not (shapes a prop cannot express: a `.map` copy, text with
 * expressions, a dynamic img src, link attributes). Same edited-entry
 * iterators as persistence and preview; never writes the shared master.
 */
export function assertNoUnpushedInstanceOverlays(doc: Y.Doc, files: ReadonlyMap<string, string>): void {
  const shipped = (key: string, kinds: readonly (OverrideKind | null)[]) => {
    const parsed = parseKey(key);
    if (parsed?.type !== 'source' || !parsed.placement) return true;
    const source = files.get(parsed.file);
    // An edit on a deleted component renders nowhere and cannot be selected to Push/Reset: `files` holds every .astro
    // file, so a missing one is gone (owner run 2026-12-12). A missing file of another type is unknown: it still blocks.
    if (source === undefined) return parsed.file.endsWith('.astro');
    // An edit keyed to where no element starts any more (the file moved on: lines removed above it) applies to nothing
    // on the canvas and cannot be selected to Push/Reset — shipping without it is what the user sees (owner run 2026-10-16).
    if (!onElement(source, parsed.line, parsed.col)) return true;
    const loc = { file: parsed.file, line: parsed.line, column: parsed.col };
    return kinds.every(kind => {
      if (!kind) return false;
      try { return readsOverrideProp(source, loc, kind); } catch { return false; }
    });
  };
  const blocked: BlockedEdit[] = [];
  const check = (key: string, file: string, change: OverlayChange, kinds: readonly (OverrideKind | null)[]) => {
    if (!shipped(key, kinds)) blocked.push({ key, file, change });
  };
  forEachEditedSourceClassEntry(doc, ({ key, file }) => check(key, file, 'style', ['class']));
  forEachSourceTextEntry(doc, ({ key, file }) => check(key, file, 'text', ['text']));
  forEachSourceImageAttrsEntry(doc, ({ key, file, attributes }) =>
    check(key, file, 'image', Object.keys(attributes).map(a => (a === 'src' || a === 'alt' ? a : null))));
  forEachSourceLinkAttrsEntry(doc, ({ key, file, attributes, markup }) =>
    check(key, file, 'link', [...(Object.keys(attributes).length ? [null] : []), ...(markup !== undefined ? ['text' as const] : [])]));
  const [first, ...rest] = blocked;
  if (first) throw new InstanceOverlayExportError([first, ...rest]);
}
