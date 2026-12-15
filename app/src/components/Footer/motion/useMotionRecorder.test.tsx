import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { pointsOf, type Motion } from './motionKeyframes';

const spin1 = [
  { offset: 0, css: { opacity: '0', visibility: 'hidden', 'max-height': '0' } },
  { offset: 0.26407, css: { opacity: '0', visibility: 'hidden', 'max-height': '0' } },
  { offset: 0.26417, css: { opacity: '1', visibility: 'visible', 'max-height': '28px' } },
  { offset: 1, css: { opacity: '1', visibility: 'visible', 'max-height': '28px' } },
];
const motion: Motion = { name: 'edm-c1-spin1', axis: 'time', loop: true, points: pointsOf(spin1, 0, 10000)!,
  found: { source: {} as never, start: 0, end: 10000, pseudo: null } };

const h = vi.hoisted(() => ({
  ui: { open: true, recording: true, at: 0, axis: 'time' },
  write: vi.fn(),
  ask: vi.fn(),
}));
const item = { element: { key: 'k1', tagName: 'SPAN' }, classes: 'p-4', read: { motion, custom: [] } };
const target = { item, write: (...a: unknown[]) => h.write(...a) };
vi.mock('./useMotion', () => ({ useRecordingAt: () => (h.ui.open && h.ui.recording ? h.ui.at : null), useRecordTarget: () => target }));
vi.mock('./motionQuery', () => ({ askFrames: h.ask }));

import { useMotionRecorder } from './useMotionRecorder';

describe('useMotionRecorder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.ui = { open: true, recording: true, at: motion.points[1].at, axis: 'time' };
    h.ask.mockResolvedValue({ 'max-height': '40px' });
    h.write.mockResolvedValue(null);
  });

  it('shows the key point\'s CSS on the breakpoint and saves an edit into the point only', async () => {
    const { result } = renderHook(() => useMotionRecorder('k1', 'p-4', 'lg'));
    expect(result.current!.overlay.split(' ')).toContain('lg:max-h-[28px]');
    let saved = false;
    await act(async () => { saved = await result.current!.setClasses('k1', result.current!.overlay.replace('lg:max-h-[28px]', 'lg:max-h-[40px]')); });
    expect(saved).toBe(true);
    expect(h.ask).toHaveBeenCalledWith({ kind: 'resolve', key: 'k1', base: ['p-4'], add: ['max-h-[40px]'] }, 'lg');
    expect(h.write.mock.calls[0][0]).toBe(item);
    const next = h.write.mock.calls[0][1] as Motion;
    expect(next.points[1].css['max-height']).toBe('40px');
    expect(next.points.filter((_, i) => i !== 1)).toEqual(motion.points.filter((_, i) => i !== 1));
  });

  it('is off while no key point records', () => {
    h.ui = { ...h.ui, recording: false };
    expect(renderHook(() => useMotionRecorder('k1', 'p-4', 'lg')).result.current).toBeNull();
  });

  it('refuses another variant and says why', async () => {
    const { result } = renderHook(() => useMotionRecorder('k1', 'p-4', 'lg'));
    let saved = true;
    await act(async () => { saved = await result.current!.setClasses('k1', `${result.current!.overlay} hover:bg-red-500`); });
    expect(saved).toBe(false);
    expect(h.write).not.toHaveBeenCalled();
    expect(result.current!.problem).toBe("A key point holds the element's default look. hover:bg-red-500 cannot be recorded.");
  });
});
