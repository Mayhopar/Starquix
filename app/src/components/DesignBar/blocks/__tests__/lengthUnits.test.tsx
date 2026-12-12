/**
 * The unit dropdown beside a length (gap, insets, radius, padding): a value reads in its own unit, typing or stepping
 * keeps that unit, and picking a unit keeps the number.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/assets/icons', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.keys(actual).map(k => [k, () => null]));
});

import { LayoutAppearanceBlock } from '../LayoutAppearanceBlock';
import { PositionBlock } from '../PositionBlock';
import { AppearanceBlock } from '../AppearanceBlock';
import { SpacingBlock } from '../SpacingBlock';

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const tokens = (classes: string) => classes.split(/\s+/).filter(Boolean).sort();

type Block = React.FC<{ classes: string; onClassesChange: (classes: string) => void }>;
const BLOCKS: Record<string, Block> = {
  Gap: LayoutAppearanceBlock as Block,
  'Top inset': PositionBlock,
  'Corner radius': AppearanceBlock,
  'Padding Y': SpacingBlock,
};
const mount = (label: string, classes: string) => {
  const spy = vi.fn();
  const B = BLOCKS[label];
  render(<B classes={classes} onClassesChange={spy} />);
  return () => { vi.runOnlyPendingTimers(); return tokens(spy.mock.calls.at(-1)![0]); }; // insets coalesce a typing burst
};

describe('length fields: the unit dropdown', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each([
    ['Gap', 'flex gap-[2rem]', '2', 'rem'],
    ['Gap', 'flex gap-4', '16', 'px'],
    ['Top inset', 'absolute top-[50%]', '50', '%'],
    ['Top inset', 'absolute top-full', '100', '%'],
    ['Corner radius', 'rounded-[0.5rem]', '0.5', 'rem'],
    ['Corner radius', 'rounded-lg', '8', 'px'],
    ['Padding Y', 'py-[1.5rem]', '1.5', 'rem'],
  ])('%s reads %s as %s %s', (label, classes, value, unit) => {
    mount(label, classes);
    expect(field(label).value).toBe(value);
    expect(field(`${label} unit`).value).toBe(unit);
  });

  it.each([
    ['Gap', 'flex gap-[2rem]', '3', 'gap-[3rem]'],
    ['Top inset', 'absolute top-[50%]', '25', 'top-[25%]'],
    ['Corner radius', 'rounded-[0.5rem]', '1', 'rounded-[1rem]'],
    ['Padding Y', 'py-[1.5rem]', '2', 'py-[2rem]'],
  ])('%s: typing keeps the unit (%s + %s → %s)', (label, classes, value, token) => {
    const written = mount(label, classes);
    fireEvent.change(field(label), { target: { value } });
    expect(written()).toContain(token);
  });

  it.each([
    ['Gap', 'flex gap-4', '%', 'gap-[16%]'],
    ['Top inset', 'absolute top-4', 'rem', 'top-[16rem]'],
    ['Corner radius', 'rounded-lg', '%', 'rounded-[8%]'],
    ['Padding Y', 'py-4', 'rem', 'py-[16rem]'],
  ])('%s: picking a unit keeps the number (%s + %s → %s)', (label, classes, unit, token) => {
    const written = mount(label, classes);
    fireEvent.change(field(`${label} unit`), { target: { value: unit } });
    expect(written()).toContain(token);
  });

  it('↑ steps in the unit shown', () => {
    const written = mount('Gap', 'flex gap-[2rem]');
    fireEvent.keyDown(field('Gap'), { key: 'ArrowUp' });
    expect(written()).toContain('gap-[3rem]');
  });

  it('an empty length shows no unit; typing writes px', () => {
    const written = mount('Top inset', 'absolute');
    expect(screen.queryByLabelText('Top inset unit')).toBeNull();
    fireEvent.change(field('Top inset'), { target: { value: '8' } });
    expect(written()).toContain('top-2');
  });
});
