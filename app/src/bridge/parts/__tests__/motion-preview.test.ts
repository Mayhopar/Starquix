/**
 * Motion tab: MOTION_PREVIEW plays or pauses the selected element's entrance with the Web Animations API, and design
 * mode holds tailwindcss-animate entrances at their end state (design: docs/plans/2026-12-13-motion-tab-design.md).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mountBridgeForTest, resetHarnessDom, type HarnessBridge } from './harness';

type Anim = { cancel: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; currentTime: number | null; onfinish: (() => void) | null };
type MotionBridge = HarnessBridge & { handleMotionPreview(p: unknown): void };

const FROM = { opacity: '0', transform: 'translate3d(0, 1.5rem, 0)' };
let animate: ReturnType<typeof vi.fn>;
let anims: Anim[];

beforeEach(() => {
  resetHarnessDom();
  anims = [];
  animate = vi.fn(() => { const a: Anim = { cancel: vi.fn(), pause: vi.fn(), currentTime: null, onfinish: null }; anims.push(a); return a; });
  (Element.prototype as unknown as { animate: unknown }).animate = animate;
  document.body.innerHTML = '<section data-key="hero"><h1 data-key="title">Hi</h1></section>';
});
afterEach(() => { delete (Element.prototype as unknown as { animate?: unknown }).animate; vi.restoreAllMocks(); });

const mount = () => mountBridgeForTest() as MotionBridge;

describe('MOTION_PREVIEW', () => {
  it('play runs the start keyframe into the element\'s own look, with the panel\'s timing', () => {
    const bridge = mount();
    bridge.handleMotionPreview({ key: 'title', action: 'play', from: FROM, duration: 700, delay: 150, easing: 'linear' });
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.contexts[0]).toBe(document.querySelector('[data-key="title"]'));
    expect(animate.mock.calls[0]).toEqual([[{ offset: 0, ...FROM }], { duration: 700, delay: 150, easing: 'linear', fill: 'both' }]);
  });

  it('a finished play is removed, so the element shows its own look again', () => {
    const bridge = mount();
    bridge.handleMotionPreview({ key: 'title', action: 'play', from: FROM, duration: 700, delay: 0, easing: 'linear' });
    anims[0].onfinish!();
    expect(anims[0].cancel).toHaveBeenCalledTimes(1);
  });

  it('seek pauses at the slider\'s point, with no delay', () => {
    const bridge = mount();
    bridge.handleMotionPreview({ key: 'title', action: 'seek', progress: 0.25, from: FROM, duration: 800, delay: 300, easing: 'linear' });
    expect(animate.mock.calls[0][1]).toMatchObject({ delay: 0, duration: 800 });
    expect(anims[0].pause).toHaveBeenCalled();
    expect(anims[0].currentTime).toBe(200);
  });

  it('one preview per element: elements play together, a new one replaces that element\'s last, stop ends one or all', () => {
    const bridge = mount();
    bridge.handleMotionPreview({ key: 'title', action: 'play', from: FROM, duration: 700, delay: 0, easing: 'linear' });
    bridge.handleMotionPreview({ key: 'hero', action: 'seek', progress: 1, from: FROM, duration: 700, delay: 0, easing: 'linear' });
    expect(anims[0].cancel).not.toHaveBeenCalled();
    bridge.handleMotionPreview({ key: 'hero', action: 'seek', progress: 0.5, from: FROM, duration: 700, delay: 0, easing: 'linear' });
    expect(anims[1].cancel).toHaveBeenCalledTimes(1);
    bridge.handleMotionPreview({ key: 'title', action: 'stop' });
    expect(anims[0].cancel).toHaveBeenCalledTimes(1);
    bridge.handleMotionPreview({ action: 'stop' });
    expect(anims[2].cancel).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenCalledTimes(3);
  });

  it('finish, seek and stop re-measure rects, so the selection box leaves the animated position', () => {
    const bridge = mount();
    const rects = vi.spyOn(bridge as unknown as { scheduleRectsUpdate(): void }, 'scheduleRectsUpdate');
    bridge.handleMotionPreview({ key: 'title', action: 'play', from: FROM, duration: 700, delay: 0, easing: 'linear' });
    expect(rects).not.toHaveBeenCalled();
    anims[0].onfinish!();
    expect(rects).toHaveBeenCalledTimes(1);
    bridge.handleMotionPreview({ key: 'title', action: 'seek', progress: 0.5, from: FROM, duration: 700, delay: 0, easing: 'linear' });
    expect(rects).toHaveBeenCalledTimes(2);
    bridge.handleMotionPreview({ key: 'title', action: 'stop' });
    expect(rects).toHaveBeenCalledTimes(3); // the seek's animation ended
  });

  it('an unknown key does nothing', () => {
    mount().handleMotionPreview({ key: 'gone', action: 'play', from: FROM, duration: 700, delay: 0, easing: 'linear' });
    expect(animate).not.toHaveBeenCalled();
  });
});

describe('design mode holds entrances at their end state', () => {
  it('design CSS turns off animate-in; preview CSS leaves it running', () => {
    const bridge = mount();
    delete (bridge as unknown as Record<string, unknown>).updateDesignModeStyles; // the real BRIDGE_STYLES method
    bridge.styleElement = document.createElement('style');
    bridge.updateDesignModeStyles();
    expect(bridge.styleElement.textContent).toContain('.animate-in { animation: none !important; }');
    bridge.mode = 'preview';
    bridge.updateDesignModeStyles();
    expect(bridge.styleElement.textContent).toBe('');
  });
});
