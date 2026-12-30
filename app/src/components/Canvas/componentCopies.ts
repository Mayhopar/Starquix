import type { ScannedElement } from '@/context/SelectionContext';
import type { SourceLocation } from '@/store/types';
import { sameTokenSet } from '@/core/classes';
import { writesSourceClasses } from '@/services/durableEdits/classCommands';
import { atPlace, splitPlace } from '@/services/durableEdits/componentPageLayout';
import { sourceLineOf } from '@/store/sourceOverrideEntries';
import { parseSourceLocationFromKey } from '@/utils/sourceLocationKey';

/**
 * The other copies an edit of `key` changes: elements drawn from the file line
 * it writes. The file reaches them on its own when the save lands, 5 s later for
 * a class edit; the canvas shows them the change at once (Figma, owner 2026-12-26).
 *
 * Each copy keeps its own place on the page; a layer inside the component has
 * one place, the same in every copy. A copy that rendered something else before
 * the edit has a value of its own there and is left to the file. An instance
 * edited on a site page writes no file: it has no followers.
 */
export function followingCopies(key: string, sourceLocation: SourceLocation | undefined, classes: string, scanned: readonly ScannedElement[]): Array<{ key: string; classes: string }> {
  const line = sourceLineOf(key);
  const edited = scanned.find(el => el.key === key);
  if (!edited || !writesSourceClasses(sourceLocation ?? parseSourceLocationFromKey(key) ?? undefined)) return [];
  const before = splitPlace(edited.classes);
  const own = before.rest.split(' ').filter(Boolean);
  return scanned.flatMap(el => {
    // The prefix first: this runs over the whole page on every slider tick.
    if (el.key === key || !el.key.startsWith(line) || sourceLineOf(el.key) !== line) return [];
    const { place, rest } = splitPlace(el.classes);
    return sameTokenSet(own, rest) ? [{ key: el.key, classes: place === before.place ? classes : atPlace(classes, place) }] : [];
  });
}
