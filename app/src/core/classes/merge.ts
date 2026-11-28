/**
 * Unified Class System - Merge Utilities
 *
 * Provides slot-based class merging for combining base classes with overrides.
 * Used by ClassStoreContext, generateAstro, and selectors for consistent behavior.
 */

import { getPropertyGroup } from './properties';

/**
 * A property group and the longhand groups it also sets, as in CSS: a later `md:p-6` overrides an inherited
 * `py-0`, and an override `p-6` clears a base `pt-0`. Each entry lists every longhand (not one level).
 */
export const SHORTHAND_FAMILIES: Record<string, readonly string[]> = {
  'p-': ['px-', 'py-', 'pt-', 'pr-', 'pb-', 'pl-'],
  'px-': ['pl-', 'pr-'],
  'py-': ['pt-', 'pb-'],
  'm-': ['mx-', 'my-', 'mt-', 'mr-', 'mb-', 'ml-'],
  'mx-': ['ml-', 'mr-'],
  'my-': ['mt-', 'mb-'],
  'gap-': ['gap-x-', 'gap-y-'],
  'size-': ['w-', 'h-'],
  'inset-': ['inset-x-', 'inset-y-', 'top-', 'right-', 'bottom-', 'left-', 'start-', 'end-'],
  'inset-x-': ['left-', 'right-', 'start-', 'end-'],
  'inset-y-': ['top-', 'bottom-'],
  'rounded-': [
    'rounded-t-', 'rounded-r-', 'rounded-b-', 'rounded-l-', 'rounded-s-', 'rounded-e-',
    'rounded-tl-', 'rounded-tr-', 'rounded-br-', 'rounded-bl-',
  ],
  'rounded-t-': ['rounded-tl-', 'rounded-tr-'],
  'rounded-r-': ['rounded-tr-', 'rounded-br-'],
  'rounded-b-': ['rounded-br-', 'rounded-bl-'],
  'rounded-l-': ['rounded-tl-', 'rounded-bl-'],
  'standalone:borderWidth': [
    'standalone:borderWidthT', 'standalone:borderWidthR', 'standalone:borderWidthB', 'standalone:borderWidthL',
    'standalone:borderWidthX', 'standalone:borderWidthY',
  ],
  'standalone:borderWidthX': ['standalone:borderWidthL', 'standalone:borderWidthR'],
  'standalone:borderWidthY': ['standalone:borderWidthT', 'standalone:borderWidthB'],
  'border-': ['border-t-', 'border-r-', 'border-b-', 'border-l-', 'border-x-', 'border-y-'],
  'border-x-': ['border-l-', 'border-r-'],
  'border-y-': ['border-t-', 'border-b-'],
  'scale-': ['scale-x-', 'scale-y-'],
  'overflow-': ['overflow-x-', 'overflow-y-'],
  // col-auto and col-span-2 both set grid-column, which sets grid-column-start / -end.
  'col-': ['col-span-', 'col-start-', 'col-end-'],
  'col-span-': ['col-', 'col-start-', 'col-end-'],
  'row-': ['row-span-', 'row-start-', 'row-end-'],
  'row-span-': ['row-', 'row-start-', 'row-end-'],
};

/**
 * Find the last modifier colon in a Tailwind class name.
 * Colons inside square brackets (arbitrary values) are not modifier separators.
 *
 * @example
 * findLastModifierColon('bg-red-500')           // -1
 * findLastModifierColon('xl:bg-red-500')        // 2
 * findLastModifierColon('bg-[url(data:image)]') // -1 (colon is inside brackets)
 * findLastModifierColon('md:bg-[url(data:image)]') // 2
 */
function findLastModifierColon(className: string): number {
  let bracketDepth = 0;
  let lastColonOutsideBrackets = -1;

  for (let i = 0; i < className.length; i++) {
    const char = className[i];
    if (char === '[') {
      bracketDepth++;
    } else if (char === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (char === ':' && bracketDepth === 0) {
      lastColonOutsideBrackets = i;
    }
  }

  return lastColonOutsideBrackets;
}

/**
 * Get the property slot for a class, including responsive/modifier prefix handling.
 * Wraps getPropertyGroup with modifier prefix extraction.
 *
 * @example
 * getPropertySlot('bg-red-500')           // 'bg-'
 * getPropertySlot('xl:bg-red-500')        // 'xl:bg-'
 * getPropertySlot('xl:dark:hover:bg-red-500') // 'xl:dark:hover:bg-'
 * getPropertySlot('font-sans')            // 'standalone:fontFamily'
 * getPropertySlot('md:font-bold')         // 'md:standalone:fontWeight'
 * getPropertySlot('bg-[url(data:image)]') // 'bg-' (colon in arbitrary value ignored)
 */
export function getPropertySlot(className: string): string {
  // Extract modifier prefix and base class
  // e.g., 'xl:dark:hover:bg-red-500' → modifierPrefix='xl:dark:hover:', baseClass='bg-red-500'
  // Note: colons inside brackets are part of arbitrary values, not modifiers
  const colonIndex = findLastModifierColon(className);
  const modifierPrefix = colonIndex >= 0 ? className.slice(0, colonIndex + 1) : '';
  const baseClass = colonIndex >= 0 ? className.slice(colonIndex + 1) : className;

  // Use getPropertyGroup from core classes system - it handles standalone groups
  // (fontFamily, fontWeight, textSize, etc.) that share prefixes but are different slots
  const group = getPropertyGroup(baseClass);

  return modifierPrefix + group;
}

/**
 * Merge classes using slot-based replacement.
 * Override classes replace base classes with the same property slot; every override token of a slot is kept
 * (ring-2 ring-blue-500 share a slot and both stay — audit #2).
 *
 * @example
 * mergeClasses('bg-red-500 text-white', 'bg-blue-500')
 * // → 'bg-blue-500 text-white'
 *
 * mergeClasses('font-sans text-red-500', 'font-serif')
 * // → 'font-serif text-red-500' (font family doesn't clobber text color)
 *
 * mergeClasses('p-4 m-2', 'p-8 rounded-lg')
 * // → 'p-8 m-2 rounded-lg'
 *
 * mergeClasses(null, 'bg-red-500')
 * // → 'bg-red-500' (handles null/undefined gracefully)
 */
export function mergeClasses(
  baseClasses: string | string[] | null | undefined,
  overrideClasses: string | string[] | null | undefined
): string {
  // Handle null/undefined inputs
  const baseArr = !baseClasses
    ? []
    : typeof baseClasses === 'string'
      ? baseClasses.split(/\s+/).filter(Boolean)
      : baseClasses.filter(Boolean);
  const overrideArr = !overrideClasses
    ? []
    : typeof overrideClasses === 'string'
      ? overrideClasses.split(/\s+/).filter(Boolean)
      : overrideClasses.filter(Boolean);

  if (overrideArr.length === 0) return baseArr.join(' ');

  // Build map of override slots
  const overrideBySlot = new Map<string, string[]>();
  for (const cls of overrideArr) {
    const slot = getPropertySlot(cls);
    overrideBySlot.set(slot, [...overrideBySlot.get(slot) ?? [], cls]);
  }

  // Longhand slots an override shorthand also sets, under its own modifiers (`md:px-0` clears `md:pl-*`, not
  // `pl-*`). A base class in one of these slots is dropped without being replaced.
  const clearedSlots = new Set<string>();
  for (const cls of overrideArr) {
    const modifiers = cls.slice(0, findLastModifierColon(cls) + 1);
    for (const longhand of SHORTHAND_FAMILIES[getPropertyGroup(cls.slice(modifiers.length))] ?? []) clearedSlots.add(modifiers + longhand);
  }

  const result: string[] = [];
  const usedSlots = new Set<string>();

  // Replace base classes where slots match; drop base classes in cleared slots
  for (const cls of baseArr) {
    const slot = getPropertySlot(cls);
    if (overrideBySlot.has(slot)) {
      if (!usedSlots.has(slot)) {
        result.push(...overrideBySlot.get(slot)!);
        usedSlots.add(slot);
      }
    } else if (clearedSlots.has(slot)) {
      // Shorthand/axis superseded by a more specific override — drop it.
    } else {
      result.push(cls);
    }
  }

  // Add override classes that didn't replace existing slots
  for (const [slot, classes] of overrideBySlot) {
    if (!usedSlots.has(slot)) {
      result.push(...classes);
    }
  }

  return result.join(' ');
}

/**
 * Token-SET equality between a token list and a class string — order- and
 * duplicate-insensitive. THE no-op-override predicate (task-102): the
 * asterisk/divergence read side and the write-side override dedup must agree
 * on this exact comparison or phantom indicators reappear.
 */
export function sameTokenSet(tokens: string[], classString: string): boolean {
  const a = new Set(tokens);
  const b = new Set(classString.split(/\s+/).filter(Boolean));
  if (a.size !== b.size) return false;
  for (const t of a) if (!b.has(t)) return false;
  return true;
}
