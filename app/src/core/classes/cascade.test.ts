import { describe, it, expect } from 'vitest';
import { parseClasses, serializeClasses, cloneStorage, getEffectiveClasses, computeSlotContent, mergeClasses } from './index';
import type { Breakpoint, State } from './types';

/** One design-bar edit, the way DesignBar.handleClassesChange runs it: the block gets the effective tokens
 *  of the slot, returns its new list, and the slot stores what differs from what it inherits. */
function edit(classes: string, transform: (effective: string[]) => string[], bp: Breakpoint = 'xs', state: State = 'default') {
  const storage = parseClasses(classes);
  const next = cloneStorage(storage);
  next[bp].light[state] = computeSlotContent(next, bp, 'light', state, transform(getEffectiveClasses(storage, bp, 'light', state)));
  return serializeClasses(next);
}
const setOpacity = (tokens: string[]) => [...tokens.filter(t => !t.startsWith('opacity-')), 'opacity-50'];

describe('an edit keeps every class it did not touch (audit #2)', () => {
  it.each([
    'rounded-lg p-4 ring-2 ring-blue-500 shadow-lg shadow-blue-500/50',
    'mt-6 text-lg/8 text-gray-600',
    'divide-y divide-gray-100',
    'mt-4 p-4 ring-1 ring-black/5 text-sm/6 text-stone-700',
    'bg-white bg-gradient-to-r from-indigo-500 from-10% to-emerald-500 to-90%',
    'flex-1 flex-shrink-0 w-full w-[320px]',
  ])('%s', classes => {
    expect(edit(classes, setOpacity)).toBe(`${classes} opacity-50`);
  });

  it('keeps the focus layer pair when the focus state is edited', () => {
    const classes = 'ring-1 ring-inset ring-gray-300 focus:ring-2 focus:ring-inset focus:ring-indigo-600';
    expect(edit(classes, setOpacity, 'xs', 'focus').split(' ')).toEqual(expect.arrayContaining(['focus:ring-2', 'focus:ring-indigo-600', 'focus:opacity-50']));
  });

  it('an override slot stores only the edit, never copies of inherited classes', () => {
    expect(edit('ring-2 ring-blue-500 flex-1 flex-shrink-0', setOpacity, 'md')).toBe('ring-2 ring-blue-500 flex-1 flex-shrink-0 md:opacity-50');
  });
});

describe('Hidden then Visible keeps the display class (audit #7)', () => {
  it.each(['flex items-center gap-4', 'grid grid-cols-3 gap-8', 'inline-flex items-center px-4'])('%s', classes => {
    const hidden = edit(classes, tokens => [...tokens, 'hidden']);
    expect(hidden).toBe(`${classes} hidden`);
    expect(edit(hidden, tokens => tokens.filter(t => t !== 'hidden'))).toBe(classes);
  });
});

describe('a later slot still overrides an earlier one', () => {
  it('md:bg-blue-500 replaces bg-white at md and keeps the rest', () => {
    const storage = parseClasses('bg-white p-4 md:bg-blue-500');
    expect(getEffectiveClasses(storage, 'md', 'light', 'default')).toEqual(['p-4', 'bg-blue-500']);
    expect(getEffectiveClasses(storage, 'xs', 'light', 'default')).toEqual(['bg-white', 'p-4']);
  });
});

// Owner 2026-11-27: Padding Y 24 on a breakpoint snapped to 0. The Spacing block wrote md:p-6 (all sides 24), but
// the inherited py-0 / pt-0 stayed in force in the editor's cascade, though in CSS md:p-6 overrides them at md.
describe('a later slot shorthand overrides the inherited longhands it sets', () => {
  const allPadding = (px: string) => (tokens: string[]) => [...tokens.filter(t => !/^p[xytrbl]?-/.test(t)), px];
  it.each([
    ['px-6 py-0', 'px-6 py-0 md:p-6'],
    ['px-6 pt-0 pb-0', 'px-6 pt-0 pb-0 md:p-6'],
    // The slot's p-6 equals the inherited p-6, but it still has to override the inherited py-0.
    ['p-6 py-0', 'p-6 py-0 md:p-6'],
  ])('%s + md Padding 24 → %s, read back as p-6', (classes, expected) => {
    const next = edit(classes, allPadding('p-6'), 'md');
    expect(next).toBe(expected);
    expect(getEffectiveClasses(parseClasses(next), 'md', 'light', 'default')).toEqual(['p-6']);
  });

  it('md:py-2 overrides inherited pt-0 pb-0, keeps px-6', () => {
    expect(getEffectiveClasses(parseClasses('px-6 pt-0 pb-0 md:py-2'), 'md', 'light', 'default')).toEqual(['px-6', 'py-2']);
  });

  it('a longhand in a later slot does not drop the inherited shorthand', () => {
    expect(getEffectiveClasses(parseClasses('p-6 md:py-0'), 'md', 'light', 'default')).toEqual(['p-6', 'py-0']);
  });

  it('an unrelated edit on md stores no padding', () => {
    expect(edit('p-6 py-0', setOpacity, 'md')).toBe('p-6 py-0 md:opacity-50');
  });
});

// The same bug for every other shorthand in SHORTHAND_FAMILIES (merge.ts), negative and bare tokens included.
describe('every shorthand family overrides the inherited longhands it sets', () => {
  const atMd = (classes: string) => getEffectiveClasses(parseClasses(classes), 'md', 'light', 'default');

  it.each([
    ['gap-x-4 gap-y-2 md:gap-6', ['gap-6']],
    ['w-4 h-4 md:size-10', ['size-10']],
    ['top-0 left-0 inset-x-2 start-0 md:inset-4', ['inset-4']],
    ['left-0 start-0 md:inset-x-4', ['inset-x-4']],
    ['top-0 bottom-0 md:inset-y-4', ['inset-y-4']],
    ['rounded-t-lg rounded-br-none rounded-s-md md:rounded-xl', ['rounded-xl']],
    ['rounded-tl rounded-bl-lg md:rounded-l-none', ['rounded-l-none']],
    ['rounded-tl-lg md:rounded-tl', ['rounded-tl']],
    ['border-t-0 border-x-4 md:border-2', ['border-2']],
    ['border-l-0 border-r-[3px] md:border-x-2', ['border-x-2']],
    ['border-t-red-500 border-x-blue-500 md:border-gray-200', ['border-gray-200']],
    ['scale-x-75 scale-y-50 md:scale-50', ['scale-50']],
    ['overflow-x-auto overflow-y-hidden md:overflow-hidden', ['overflow-hidden']],
    ['col-start-2 col-end-4 md:col-span-6', ['col-span-6']],
    ['col-span-2 md:col-auto', ['col-auto']],
    ['row-start-1 row-end-3 md:row-span-2', ['row-span-2']],
    ['-mt-4 md:m-2', ['m-2']],
    ['mt-4 md:-mt-2', ['-mt-2']],
    ['-top-4 md:inset-0', ['inset-0']],
  ])('%s reads %j at md', (classes, expected) => {
    expect(atMd(classes)).toEqual(expected);
  });

  it.each([
    ['rounded-xl md:rounded-tl-none', ['rounded-xl', 'rounded-tl-none']],
    ['rounded-br-lg md:rounded-tl', ['rounded-br-lg', 'rounded-tl']],
    ['border-2 md:border-t-0', ['border-2', 'border-t-0']],
    ['inset-0 md:-top-4', ['inset-0', '-top-4']],
    ['col-span-2 md:col-start-3', ['col-span-2', 'col-start-3']],
  ])('a longhand does not drop the shorthand: %s reads %j at md', (classes, expected) => {
    expect(atMd(classes)).toEqual(expected);
  });

  it.each([
    ['gap-x-4', /^gap-/, 'gap-6', ['gap-6']],
    ['-mt-4', /^-?m[xytrbl]?-/, 'm-2', ['m-2']],
    ['rounded-tl-lg rounded-br', /^rounded(-|$)/, 'rounded-xl', ['rounded-xl']],
    ['border-t-0 border-gray-200', /^border(-[trblxy])?(-\d+)?$/, 'border-2', ['border-gray-200', 'border-2']],
  ])('%s, an md edit owning %s to %s, reads %j at md', (classes, owned, set, read) => {
    const next = edit(classes, tokens => [...tokens.filter(t => !owned.test(t)), set], 'md');
    expect(next).toBe(`${classes} md:${set}`);
    expect(atMd(next)).toEqual(read);
  });
});

describe('mergeClasses clears the base longhands an override shorthand sets (push write-back)', () => {
  it.each([
    ['gap-x-4 gap-y-2 p-4', 'gap-6', 'p-4 gap-6'],
    ['border-t-0 border-red-500', 'border-2', 'border-red-500 border-2'],
    ['md:rounded-tl-lg rounded-tl-lg', 'md:rounded-xl', 'rounded-tl-lg md:rounded-xl'],
    ['-mt-4 p-2', 'm-2', 'p-2 m-2'],
    ['mt-4', '-mt-2', '-mt-2'],
  ])('%s + %s → %s', (base, override, expected) => {
    expect(mergeClasses(base, override)).toBe(expected);
  });
});

describe('mergeClasses keeps every override token of a slot (audit #2, write-back path)', () => {
  it('an override carrying ring-2 ring-blue-500 keeps both', () => {
    expect(mergeClasses('p-4 ring-1 ring-gray-300', 'ring-2 ring-blue-500 opacity-50')).toBe('p-4 ring-2 ring-blue-500 opacity-50');
  });
});
