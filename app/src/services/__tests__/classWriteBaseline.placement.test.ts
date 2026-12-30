/**
 * Copies of one component share a file line but not a place: `<P class="absolute left-[80px] …" />` gives each its own.
 * One value per line handed the main's place to every copy — recolouring the main dropped its copies on top of it, and
 * an edit of a copy was refused ("left-[80px] is produced by a dynamic part of this element's class").
 */
import { beforeEach, expect, it } from 'vitest';
import { clearPendingWrite, getClassWriteBaseline, noteOwnPlace, notePendingWrite, noteClassWriteBaseline, observeScannedValue, pendingWriteValue, setClassWriteBaseline } from '../classWriteBaseline';

const LINE = `src/components/P${crypto.randomUUID()}.astro:4:1`;
const MAIN = `${LINE}~s1111111111111111`, COPY = `${LINE}~s2222222222222222`;
const main = (colour: string) => `w-4 ${colour} absolute left-[80px] top-[60px]`;
const copy = (colour: string) => `w-4 ${colour} absolute left-[40px] top-[484px]`;

beforeEach(() => {
  clearPendingWrite('classes', LINE);
  // A scan: every copy tells what it renders.
  for (const [key, classes] of [[MAIN, main('bg-red')], [COPY, copy('bg-red')]]) noteOwnPlace(key, classes);
  setClassWriteBaseline(MAIN, main('bg-red'));
});

it('a write waiting for the canvas is painted on a copy at the copy’s own place', () => {
  notePendingWrite('classes', MAIN, main('bg-green'));
  expect(observeScannedValue('classes', COPY, copy('bg-red'))).toBe('stale');
  expect(pendingWriteValue('classes', COPY)).toBe(copy('bg-green'));
  expect(pendingWriteValue('classes', MAIN)).toBe(main('bg-green'));
});

it('a copy that shows the written value has arrived', () => {
  notePendingWrite('classes', MAIN, main('bg-green'));
  expect(observeScannedValue('classes', COPY, copy('bg-green'))).toBe('arrived');
  expect(pendingWriteValue('classes', MAIN)).toBeUndefined();
});

it('the baseline an edit of a copy is written against has the copy’s place', () => {
  noteClassWriteBaseline(COPY, copy('bg-red'));
  expect(getClassWriteBaseline(COPY)).toBe(copy('bg-red'));
  expect(getClassWriteBaseline(MAIN)).toBe(main('bg-red'));
});

it('a landed write known only by its line reads right for every copy', () => {
  setClassWriteBaseline(LINE, main('bg-green'));
  expect(getClassWriteBaseline(COPY)).toBe(copy('bg-green'));
  expect(getClassWriteBaseline(MAIN)).toBe(main('bg-green'));
});

it('a copy that was just moved is not put back where the last scan saw it', () => {
  setClassWriteBaseline(COPY, 'w-4 bg-red absolute left-[99px] top-[1px]');
  expect(getClassWriteBaseline(COPY)).toBe('w-4 bg-red absolute left-[99px] top-[1px]');
  expect(getClassWriteBaseline(MAIN)).toBe(main('bg-red'));
});
