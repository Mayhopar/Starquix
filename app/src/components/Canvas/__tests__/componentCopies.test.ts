/** The copies of a component show a class edit at once, not when the save lands 5 s later (owner, 2026-12-26). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ScannedElement } from '@/context/SelectionContext';
import { _resetLocalPageSyncForTests, setLocalExpectedRoute, setLocalPageFile } from '@/utils/localPageSync';
import { followingCopies } from '../componentCopies';

const FILE = 'src/components/Button.astro';
const BOARD = 'src/component-pages/Playground.astro';
const at = (id: string, classes: string, line = 4) => ({ key: `${FILE}:${line}:1~${id}`, classes }) as ScannedElement;
const loc = { file: FILE, line: 4, column: 1 };
const scanned = [
  at('one', 'px-4 bg-blue-500 absolute left-[80px] top-[260px]'),
  at('two', 'px-4 bg-blue-500 absolute left-[300px] top-[260px]'),
  at('own', 'px-4 bg-pink-500 absolute left-[500px] top-[260px]'),
  at('one', 'absolute left-[4px] top-[4px]', 5),
  at('two', 'absolute left-[4px] top-[4px]', 5),
];
const open = (route: string, file: string) => { setLocalExpectedRoute(route); setLocalPageFile(file); };
beforeEach(() => _resetLocalPageSyncForTests());
afterEach(() => _resetLocalPageSyncForTests());

describe('followingCopies', () => {
  it('on a component page: every copy takes the new classes at its own place; other values and other lines are left alone', () => {
    open('/__sq_component_view/src/component-pages/Playground.astro', BOARD);
    expect(followingCopies(scanned[0].key, loc, 'px-4 bg-red-500 absolute left-[80px] top-[260px]', scanned))
      .toEqual([{ key: scanned[1].key, classes: 'px-4 bg-red-500 absolute left-[300px] top-[260px]' }]);
  });
  it('a layer inside the component moves in every copy: its place there is no copy\'s own', () => {
    open('/__sq_component_view/src/component-pages/Playground.astro', BOARD);
    expect(followingCopies(scanned[3].key, { ...loc, line: 5 }, 'absolute left-[20px] top-[4px]', scanned))
      .toEqual([{ key: scanned[4].key, classes: 'absolute left-[20px] top-[4px]' }]);
  });
  it('on a site page an instance edit stays on that instance', () => {
    open('/', 'src/pages/index.astro');
    expect(followingCopies(scanned[0].key, loc, 'px-4 bg-red-500', scanned)).toEqual([]);
  });
});
