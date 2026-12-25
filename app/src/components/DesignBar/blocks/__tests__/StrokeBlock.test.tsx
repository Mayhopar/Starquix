/** Removing the stroke of one side while the others keep theirs: the side needs its own 0 over the all-sides width. */
import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../../ColorPicker', () => ({ ColorPicker: () => null }));
import { StrokeBlock } from '../StrokeBlock';
import { editMemberAtSlot } from '@/core/classes/multiEdit';

const SIDES = [['Top', 't'], ['Right', 'r'], ['Bottom', 'b'], ['Left', 'l']] as const;
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(input(label), { target: { value } });
const expand = () => fireEvent.click(screen.getByTitle('Expand to individual sides'));

let current = '';
function Harness({ initial }: { initial: string }) {
  const [classes, setClasses] = useState(initial);
  current = classes;
  return <StrokeBlock classes={classes} onClassesChange={setClasses} />;
}

describe('StrokeBlock: removing a side', () => {
  it.each(SIDES)('%s to 0 overrides the all-sides stroke and reads 0', (name, side) => {
    render(<Harness initial="border border-black" />);
    expand();
    type(`${name} stroke width`, '0');
    expect(current).toBe(`border border-black border-${side}-0`);
    for (const [other] of SIDES) expect(input(`${other} stroke width`).value).toBe(other === name ? '0' : '1');
  });

  it('a side can come back after it was removed', () => {
    render(<Harness initial="border border-black border-l-0" />);
    type('Left stroke width', '2');
    expect(current).toBe('border border-black border-l-2');
  });

  it('opens on the individual sides when one is removed', () => {
    render(<Harness initial="border border-black border-l-0" />);
    expect(input('Left stroke width').value).toBe('0');
    expect(input('Top stroke width').value).toBe('1');
  });

  it('all four removed: the all-sides field reads 0, and its edit brings every side back', () => {
    render(<Harness initial="border border-black border-t-0 border-r-0 border-b-0 border-l-0" />);
    expect(input('Stroke width').value).toBe('0');
    type('Stroke width', '4');
    expect(current).toBe('border-black border-4');
  });

  it('at a breakpoint, 0 overrides the side the base sets', () => {
    let next = '';
    render(<StrokeBlock classes="border-l-2 border-black" onClassesChange={c => { next = c; }} />);
    type('Left stroke width', '0');
    expect(editMemberAtSlot('border-l-2 border-black', { breakpoint: 'md', theme: 'light', state: 'default' }, () => next.split(' ')))
      .toBe('border-l-2 border-black md:border-l-0');
  });
});
