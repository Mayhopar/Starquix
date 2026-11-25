// The import report's reveal: everything around the selected part dims for a moment, so it stands out on any page.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, act } from '@testing-library/react';
import { SelectionOverlay } from '../SelectionOverlay';

const rect = { top: 10, left: 20, width: 100, height: 50 };
const spot = () => document.querySelector<HTMLElement>('[data-testid="reveal-spotlight"]');
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('SelectionOverlay spotlight', () => {
  it('a reveal dims around the selection, then fades away', () => {
    vi.useFakeTimers();
    render(<SelectionOverlay selectedRect={rect} scale={1} containerOffset={{ x: 5, y: 5 }} />);
    expect(spot()).toBeNull();
    act(() => { window.dispatchEvent(new CustomEvent('sq:canvas-reveal', { detail: { top: 10 } })); });
    expect(spot()?.style).toMatchObject({ left: '25px', top: '15px', width: '100px', height: '50px' });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(spot()?.className).toMatch(/opacity-0/); // fading
    act(() => { vi.advanceTimersByTime(1000); });
    expect(spot()).toBeNull();
  });

  it('nothing selected: no spotlight', () => {
    render(<SelectionOverlay selectedRect={null} scale={1} containerOffset={{ x: 0, y: 0 }} />);
    act(() => { window.dispatchEvent(new CustomEvent('sq:canvas-reveal', { detail: { top: 0 } })); });
    expect(spot()).toBeNull();
  });
});
