// MOVE_ELEMENT: a canvas drag moves the element's own left/top and holds the dropped place until the written classes
// render there (owner report 2026-12-24: after a drop the element went back, then to the dropped place).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountBridgeForTest, resetHarnessDom, type HarnessBridge } from './harness';

type MoveBridge = HarnessBridge & { handleMoveElement: (p: { key: string; x: number; y: number; phase: 'live' | 'drop' | 'cancel'; freeRight?: boolean }) => void };
const KEY = 'src/pages/index.astro:3:1';

describe('handleMoveElement', () => {
  let bridge: MoveBridge, el: HTMLElement, css: { left: number; top: number }, frames: FrameRequestCallback[];
  const frame = () => frames.splice(0).forEach(f => f(0));
  beforeEach(() => {
    resetHarnessDom();
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    bridge = mountBridgeForTest() as MoveBridge;
    el = document.createElement('div');
    document.body.appendChild(el);
    bridge.findElementByKey = () => el;
    css = { left: 10, top: 20 };   // what the class rules place it at
    const at = (side: 'left' | 'top') => el.style[side] ? parseFloat(el.style[side]) : css[side];
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({ left: `${at('left')}px`, top: `${at('top')}px` }) as CSSStyleDeclaration);
    el.getBoundingClientRect = () => ({ left: at('left'), top: at('top') }) as DOMRect;
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('follows the pointer from where the press found it', () => {
    bridge.handleMoveElement({ key: KEY, x: 5, y: 5, phase: 'live' });
    bridge.handleMoveElement({ key: KEY, x: 30, y: 40, phase: 'live' });
    expect([el.style.left, el.style.top]).toEqual(['40px', '60px']);
  });

  it('holds the dropped place until the class rules place it there, then leaves no inline style', () => {
    bridge.handleMoveElement({ key: KEY, x: 30, y: 40, phase: 'drop' });
    frame(); frame();
    expect([el.style.left, el.style.top]).toEqual(['40px', '60px']);
    css = { left: 40, top: 60 };
    frame();
    expect(el.getAttribute('style') ?? '').toBe('');
    expect(frames).toHaveLength(0);
  });

  it('starts a second drag from a place still held, and the first hold never ends it', () => {
    bridge.handleMoveElement({ key: KEY, x: 30, y: 40, phase: 'drop' });
    bridge.handleMoveElement({ key: KEY, x: 1, y: 2, phase: 'live' });
    css = { left: 41, top: 62 };
    frame();
    expect([el.style.left, el.style.top]).toEqual(['41px', '62px']);
  });

  it('holds page refreshes while the pointer is down, not after the drop', () => {
    const held = () => (bridge as unknown as { refreshHeld: () => boolean }).refreshHeld();
    bridge.handleMoveElement({ key: KEY, x: 30, y: 40, phase: 'live' });
    expect(held()).toBe(true);
    bridge.handleMoveElement({ key: KEY, x: 30, y: 40, phase: 'drop' });
    expect(held()).toBe(false);
    bridge.handleMoveElement({ key: KEY, x: 31, y: 40, phase: 'live' });
    bridge.handleMoveElement({ key: KEY, x: 0, y: 0, phase: 'cancel' });
    expect(held()).toBe(false);
  });

  it('cancel puts back the element and its authored inline style', () => {
    el.style.left = '7px';
    bridge.handleMoveElement({ key: KEY, x: 30, y: 40, phase: 'live', freeRight: true });
    bridge.handleMoveElement({ key: KEY, x: 0, y: 0, phase: 'cancel' });
    expect(el.getAttribute('style')).toBe('left: 7px;');
  });
});
