/**
 * Motion tab: MOTION_PREVIEW plays or pauses key point animations with the Web Animations API, and design mode turns
 * the CSS animations the tab edits off (design: docs/plans/2026-12-14-motion-keyframes-design.md).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mountBridgeForTest, resetHarnessDom, type HarnessBridge } from './harness';

type Anim = {
  cancel: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; currentTime: number | null; onfinish: (() => void) | null;
};
type MotionBridge = HarnessBridge & { handleMotionPreview(p: unknown): void };

const KEYFRAMES = [{ offset: 0, translate: '0px 24px', opacity: '0', easing: 'linear' }, { offset: 1, translate: '0px 0px', opacity: '1', easing: 'linear' }];
const TIMING = { keyframes: KEYFRAMES, duration: 700, delay: 150, iterations: 1 };
let animate: ReturnType<typeof vi.fn>;
let anims: Anim[];

beforeEach(() => {
  resetHarnessDom();
  anims = [];
  animate = vi.fn(() => {
    const a: Anim = { cancel: vi.fn(), pause: vi.fn(), currentTime: null, onfinish: null };
    anims.push(a);
    return a;
  });
  (Element.prototype as unknown as { animate: unknown }).animate = animate;
  document.body.innerHTML = '<section data-key="hero"><h1 data-key="title">Hi</h1></section>';
});
afterEach(() => { delete (Element.prototype as unknown as { animate?: unknown }).animate; vi.restoreAllMocks(); });

const mount = () => mountBridgeForTest() as MotionBridge;
const title = () => document.querySelector('[data-key="title"]')!;

describe('MOTION_PREVIEW', () => {
  it('play runs the key points with their timing', () => {
    mount().handleMotionPreview({ key: 'title', action: 'play', ...TIMING, iterations: Infinity });
    expect(animate.mock.contexts[0]).toBe(title());
    expect(animate.mock.calls[0]).toEqual([KEYFRAMES, { duration: 700, delay: 150, iterations: Infinity, direction: 'normal', fill: 'both' }]);
  });

  it('a finished play is removed, so the element shows its own look again', () => {
    mount().handleMotionPreview({ key: 'title', action: 'play', ...TIMING });
    anims[0].onfinish!();
    expect(anims[0].cancel).toHaveBeenCalledTimes(1);
  });

  it('seek pauses at a time from the start, delay included', () => {
    mount().handleMotionPreview({ key: 'title', action: 'seek', ...TIMING, time: 400 });
    expect(animate.mock.calls[0][1]).toMatchObject({ delay: 150, duration: 700 });
    expect(anims[0].pause).toHaveBeenCalled();
    expect(anims[0].currentTime).toBe(400);
  });

  it('one preview per element: elements play together, a new one replaces that element\'s last, stop ends one or all', () => {
    const bridge = mount();
    bridge.handleMotionPreview({ key: 'title', action: 'play', ...TIMING });
    bridge.handleMotionPreview({ key: 'hero', action: 'seek', ...TIMING, time: 700 });
    expect(anims[0].cancel).not.toHaveBeenCalled();
    bridge.handleMotionPreview({ key: 'hero', action: 'seek', ...TIMING, time: 300 });
    expect(anims[1].cancel).toHaveBeenCalledTimes(1);
    bridge.handleMotionPreview({ key: 'title', action: 'stop' });
    expect(anims[0].cancel).toHaveBeenCalledTimes(1);
    bridge.handleMotionPreview({ action: 'stop' });
    expect(anims[2].cancel).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenCalledTimes(3);
  });

  it('finish, seek and stop re-measure rects, so the selection box follows the element', () => {
    const bridge = mount();
    const rects = vi.spyOn(bridge as unknown as { scheduleRectsUpdate(): void }, 'scheduleRectsUpdate');
    bridge.handleMotionPreview({ key: 'title', action: 'play', ...TIMING });
    expect(rects).not.toHaveBeenCalled();
    anims[0].onfinish!();
    expect(rects).toHaveBeenCalledTimes(1);
    bridge.handleMotionPreview({ key: 'title', action: 'seek', ...TIMING, time: 0 });
    expect(rects).toHaveBeenCalledTimes(2);
    bridge.handleMotionPreview({ key: 'title', action: 'stop' });
    expect(rects).toHaveBeenCalledTimes(3); // the seek's animation ended
  });

  it('an unknown key does nothing', () => {
    mount().handleMotionPreview({ key: 'gone', action: 'play', ...TIMING });
    expect(animate).not.toHaveBeenCalled();
  });
});

describe('design mode turns off the CSS animations the tab edits', () => {
  it('design CSS turns off animate-[sq-*] and animate-in; preview CSS leaves them running', () => {
    const bridge = mount();
    delete (bridge as unknown as Record<string, unknown>).updateDesignModeStyles; // the real BRIDGE_STYLES method
    bridge.styleElement = document.createElement('style');
    bridge.updateDesignModeStyles();
    expect(bridge.styleElement.textContent).toContain('.animate-in, [class*="animate-[sq-"] { animation: none !important; }');
    bridge.mode = 'preview';
    bridge.updateDesignModeStyles();
    expect(bridge.styleElement.textContent).toBe('');
  });
});
