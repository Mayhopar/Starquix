import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Field, UnitSelect } from '..';

const unitOf = (label: string) => screen.getByLabelText(`${label} unit`) as HTMLSelectElement;

describe('Field units: the unit dropdown', () => {
  it('shows the unit as a dropdown of `units`; picking one calls onUnitChange', () => {
    const onUnitChange = vi.fn();
    render(<Field aria-label="Gap" type="number" value="2" onChange={() => {}} unit="rem" units={['px', 'rem']} onUnitChange={onUnitChange} />);
    expect(unitOf('Gap').value).toBe('rem');
    fireEvent.change(unitOf('Gap'), { target: { value: 'px' } });
    expect(onUnitChange).toHaveBeenCalledWith('px');
  });

  it('lists the current unit even when the field does not offer it', () => {
    render(<Field aria-label="Gap" value="10" onChange={() => {}} unit="em" units={['px', '%']} onUnitChange={() => {}} />);
    expect([...unitOf('Gap').options].map(o => o.value)).toEqual(['px', '%', 'em']);
  });

  it('Mixed shows no unit (there is no one unit)', () => {
    render(<Field aria-label="Gap" value="" onChange={() => {}} unit="px" units={['px']} onUnitChange={() => {}} mixed />);
    expect(screen.queryByLabelText('Gap unit')).toBeNull();
  });

  it('no unit (an empty field) shows no dropdown; without `units` a unit stays plain text', () => {
    const { rerender } = render(<Field aria-label="Gap" value="" onChange={() => {}} units={['px']} onUnitChange={() => {}} />);
    expect(screen.queryByLabelText('Gap unit')).toBeNull();
    rerender(<Field aria-label="Gap" value="2" onChange={() => {}} unit="px" />);
    expect(screen.queryByLabelText('Gap unit')).toBeNull();
    expect(screen.getByText('px')).toBeTruthy();
  });

  it('sits before the trailing slot', () => {
    render(<Field aria-label="Size" value="16" onChange={() => {}} unit="px" units={['px']} onUnitChange={() => {}}
      trailing={<button type="button" aria-label="Size options" />} />);
    const unit = unitOf('Size');
    expect(unit.compareDocumentPosition(screen.getByLabelText('Size options')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('UnitSelect stands alone in a hand-built field box', () => {
    const onChange = vi.fn();
    render(<UnitSelect aria-label="Width unit" value="%" units={['px', '%']} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Width unit'), { target: { value: 'px' } });
    expect(onChange).toHaveBeenCalledWith('px');
  });
});
