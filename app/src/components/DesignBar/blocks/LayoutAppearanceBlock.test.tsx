/**
 * Audit #6: the Min/Max size reader and writer matched the token behind ANY variant chain, so setting Max
 * height on an accordion (`max-h-0 group-open:max-h-96`) deleted the open state and it never opened. The
 * block sees the active layer's classes; a token still carrying a variant (group-open:, peer-checked:,
 * max-md:, focus-visible:) belongs to a state the bar does not edit — read and write the bare token only.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/assets/icons', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.keys(actual).map(k => [k, () => null]));
});
import { LayoutAppearanceBlock } from './LayoutAppearanceBlock';

function edit(classes: string, label: string, value: string): string[] {
  const spy = vi.fn();
  render(<LayoutAppearanceBlock classes={classes} onClassesChange={spy} />);
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
  return spy.mock.calls.at(-1)![0].split(/\s+/).sort();
}

describe('LayoutAppearanceBlock min/max: a variant token is not the constraint (#6)', () => {
  it.each([
    ['overflow-hidden max-h-0 group-open:max-h-96', 'Max height', 'overflow-hidden group-open:max-h-96 max-h-[300px]'],
    ['max-w-xs peer-checked:max-w-md', 'Max width', 'peer-checked:max-w-md max-w-[300px]'],
    ['max-w-md max-md:max-w-full', 'Max width', 'max-md:max-w-full max-w-[300px]'],
    ['min-h-[40px] focus-visible:min-h-[48px]', 'Min height', 'focus-visible:min-h-[48px] min-h-[300px]'],
  ])('%s + %s 300 keeps the variant token', (classes, label, expected) => {
    expect(edit(classes, label, '300')).toEqual(expected.split(' ').sort());
  });

  it('a variant token alone is not read as the constraint', () => {
    render(<LayoutAppearanceBlock classes="peer-checked:max-w-md" onClassesChange={vi.fn()} />);
    expect(screen.queryByLabelText('Max width')).toBeNull();
  });
});

// Owner 2026-11-28: W / H and their min / max take px, %, vw and vh, not only px.
describe('LayoutAppearanceBlock W/H units', () => {
  it.each([
    ['w-[50px] p-4', 'Width', '%', 'p-4 w-[50%]'],
    ['h-[100px]', 'Height', 'vh', 'h-[100vh]'],
    ['w-[60vw]', 'Width', 'px', 'w-[60px]'],
    ['min-w-[10px]', 'Min width', 'vw', 'min-w-[10vw]'],
    ['max-h-[80px]', 'Max height', '%', 'max-h-[80%]'],
  ])('%s: picking %s %s writes %s', (classes, label, unit, expected) => {
    expect(edit(classes, `${label} unit`, unit)).toEqual(expected.split(' ').sort());
  });

  it.each([
    ['w-[50%] h-[100vh] min-w-[10vw] max-h-[80%]', [['Width', '50', '%'], ['Height', '100', 'vh'], ['Min width', '10', 'vw'], ['Max height', '80', '%']]],
    ['w-screen h-1/2', [['Width', '100', 'vw'], ['Height', '50', '%']]],     // Tailwind keywords as their length
    ['h-screen min-h-screen', [['Height', '100', 'vh'], ['Min height', '100', 'vh']]],
  ])('%s reads each value and unit back', (classes, fields) => {
    render(<LayoutAppearanceBlock classes={classes} onClassesChange={vi.fn()} />);
    for (const [label, value, unit] of fields) {
      expect((screen.getByLabelText(label) as HTMLInputElement).value, label).toBe(value);
      expect((screen.getByLabelText(`${label} unit`) as HTMLSelectElement).value, label).toBe(unit);
    }
  });

  it('w-3xl (a container size) is not read as a length', () => {
    render(<LayoutAppearanceBlock classes="w-3xl max-w-3xl" onClassesChange={vi.fn()} />);
    expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Max width') as HTMLInputElement).value).toBe('768');
  });

  it.each([
    ['', 'Width', '50%', 'w-[50%]'],
    ['', 'Height', '100vh', 'h-[100vh]'],
    ['w-[50%]', 'Width', '60', 'w-[60%]'],      // a bare number keeps the unit
    ['min-h-[20vh]', 'Min height', '30', 'min-h-[30vh]'],
  ])('%s + %s typed %s writes %s', (classes, label, text, expected) => {
    expect(edit(classes, label, text)).toEqual([expected]);
  });

  it('a typed value that is not a length writes nothing', () => {
    const spy = vi.fn();
    render(<LayoutAppearanceBlock classes="w-[50px]" onClassesChange={spy} />);
    fireEvent.change(screen.getByLabelText('Width'), { target: { value: '50em' } });
    expect(spy).not.toHaveBeenCalled();
  });

  it('several selected: 50px and 50% read Mixed', async () => {
    const { renderInMulti } = await import('../multi/__tests__/renderInMulti');
    renderInMulti(<LayoutAppearanceBlock classes="" onClassesChange={vi.fn()} />, ['w-[50px]', 'w-[50%]']);
    expect((screen.getByLabelText('Width') as HTMLInputElement).placeholder).toBe('Mixed');
  });
});

// #142: every value field steps with ↑/↓ (±1) and Shift (±10).
describe('LayoutAppearanceBlock min/max arrow keys', () => {
  it.each([
    ['min-w-[10px]', 'Min width', false, 'ArrowUp', 'min-w-[11px]'],
    ['max-h-[80%]', 'Max height', true, 'ArrowDown', 'max-h-[70%]'],
    ['min-w-[5px]', 'Min width', true, 'ArrowDown', 'min-w-[1px]'],      // never below 1
  ])('%s: %s Shift=%s %s writes %s', (classes, label, shiftKey, key, token) => {
    const spy = vi.fn();
    render(<LayoutAppearanceBlock classes={classes} onClassesChange={spy} />);
    fireEvent.keyDown(screen.getByLabelText(label), { key, shiftKey });
    expect(spy.mock.calls.at(-1)![0]).toBe(token);
  });
});
