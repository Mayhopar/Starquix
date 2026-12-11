/** #142: the R/G/B fields step like every other value field — ↑/↓ ±1, Shift ±10, kept within 0–255. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CustomColorPicker } from '../CustomColorPicker';

const step = (hex: string, label: string, key: string, shiftKey = false) => {
  const onChange = vi.fn();
  render(<CustomColorPicker value={hex} onChange={onChange} onClose={vi.fn()} />);
  const input = screen.getByLabelText(label);
  fireEvent.keyDown(input, { key, shiftKey });
  fireEvent.blur(input);
  return onChange.mock.calls.at(-1)?.[0];
};

describe('CustomColorPicker R/G/B arrow keys', () => {
  it('Shift+ArrowUp adds 10 to the channel', () => expect(step('#000000', 'Red', 'ArrowUp', true)).toBe('#0a0000'));
  it('ArrowDown subtracts 1', () => expect(step('#00ff00', 'Green', 'ArrowDown')).toBe('#00fe00'));
  it('stays within 255', () => expect(step('#0000fa', 'Blue', 'ArrowUp', true)).toBe('#0000ff'));
});
