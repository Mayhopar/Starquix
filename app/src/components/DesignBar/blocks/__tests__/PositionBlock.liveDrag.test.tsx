/**
 * D5 (plan docs/plans/2026-12-20-variant-properties-and-drag.md): the Position values change during the drag.
 * Left and Top show the dragged place while the pointer moves; with no live offset they show the classes.
 * The live value is for display only — no class write reads it.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

const KEY = 'src/pages/index.astro:3:1';
vi.mock('@/context/SelectionContext', () => ({ useSelectedKeyOptional: () => KEY }));
vi.mock('@/assets/icons', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.keys(actual).map(k => [k, () => null]));
});

import { PositionBlock } from '../PositionBlock';
import { dragOffsetStore } from '@/components/Canvas/dragOffsetStore';

afterEach(() => { act(() => { dragOffsetStore.set(null); }); });

const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

describe('PositionBlock during a drag', () => {
  it('shows Left and Top plus the live offset of the selected key', () => {
    render(<PositionBlock classes="absolute left-[10px] top-[20px]" onClassesChange={vi.fn()} />);
    expect(input('Left inset').value).toBe('10');
    expect(input('Top inset').value).toBe('20');

    act(() => { dragOffsetStore.set({ key: KEY, dx: 40, dy: 30 }); });
    expect(input('Left inset').value).toBe('50');
    expect(input('Top inset').value).toBe('50');
  });

  it('shows the classes again once the live offset is cleared', () => {
    render(<PositionBlock classes="absolute left-[10px] top-[20px]" onClassesChange={vi.fn()} />);
    act(() => { dragOffsetStore.set({ key: KEY, dx: 40, dy: 30 }); });
    expect(input('Left inset').value).toBe('50');
    act(() => { dragOffsetStore.set(null); });
    expect(input('Left inset').value).toBe('10');
    expect(input('Top inset').value).toBe('20');
  });

  it('ignores a live offset that belongs to another key', () => {
    render(<PositionBlock classes="absolute left-[10px] top-[20px]" onClassesChange={vi.fn()} />);
    act(() => { dragOffsetStore.set({ key: 'src/pages/about.astro:2:1', dx: 40, dy: 30 }); });
    expect(input('Left inset').value).toBe('10');
    expect(input('Top inset').value).toBe('20');
  });

  it('a live offset never reaches a class write', () => {
    const spy = vi.fn();
    render(<PositionBlock classes="absolute left-[10px] top-[20px]" onClassesChange={spy} />);
    act(() => { dragOffsetStore.set({ key: KEY, dx: 40, dy: 30 }); });
    expect(spy).not.toHaveBeenCalled();
  });
});
