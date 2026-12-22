import { expect, it } from 'vitest';
import { isComponentPageArtboard, omitComponentPageArtboards } from '../componentPageArtboard';
import type { ScannedElement } from '@/context/SelectionContext';
const root = { key: 'root', parentKey: null, tagName: 'div', classes: 'relative w-full min-h-screen', sourceLocation: { file: 'src/component-pages/Page1.astro', line: 4, column: 1 } } as ScannedElement;
it('hides the generated artboard and promotes its mains or sets', () => {
  expect(isComponentPageArtboard(root)).toBe(true);
  const child = { ...root, key: 'child', parentKey: 'root', classes: '', setName: 'Button' };
  expect(omitComponentPageArtboards([root, child])).toEqual([{ ...child, parentKey: null }]);
});
it('keeps Site containers and ordinary Assets divs', () => {
  expect(isComponentPageArtboard({ ...root, sourceLocation: { ...root.sourceLocation!, file: 'src/pages/index.astro' } })).toBe(false);
  expect(isComponentPageArtboard({ ...root, classes: 'relative w-full' })).toBe(false);
});

it('keeps nested user containers with scaffold classes', () => {
  expect(isComponentPageArtboard({ ...root, parentKey: 'user' })).toBe(false);
});
