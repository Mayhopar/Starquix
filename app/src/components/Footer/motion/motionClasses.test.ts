import { describe, it, expect } from 'vitest';
import { readMotion, stripMotion, type MotionState } from './motionClasses';

const LOAD: MotionState = { trigger: 'load', fade: 0, x: null, y: { v: 24, unit: 'px' }, zoom: 95, blur: 8, duration: 700, delay: 150, ease: 'out' };
const LOAD_LINE = 'animate-in fill-mode-both fade-in slide-in-from-bottom-6 zoom-in-95 [--tw-enter-blur:8px] duration-700 delay-150 ease-out motion-reduce:animate-none';
const SCROLL_LINE = 'animate-in fill-mode-both fade-in slide-in-from-bottom-6 zoom-in-95 [--tw-enter-blur:8px] ease-out [animation-timeline:view()] [animation-range:entry] motion-reduce:animate-none';
const strip = (classes: string) => stripMotion(classes.split(' ').filter(Boolean)).join(' ');

describe('stripMotion', () => {
  it('removes every v1 motion class and the timing with them', () => {
    expect(strip(`p-4 ${LOAD_LINE}`)).toBe('p-4');
    expect(strip(`p-4 ${SCROLL_LINE}`)).toBe('p-4');
  });

  it('keeps duration, delay and ease that a transition uses', () => {
    expect(strip('transition-colors duration-300 ease-in hover:bg-black animate-in fade-in'))
      .toBe('transition-colors duration-300 ease-in hover:bg-black');
  });

  it('leaves breakpoint and state variants of other classes alone', () => {
    expect(strip(`md:p-8 hover:opacity-50 ${LOAD_LINE}`)).toBe('md:p-8 hover:opacity-50');
  });

  it('handles empty and undefined classes', () => {
    expect(strip('')).toBe('');
    expect(readMotion(undefined).state.trigger).toBe('none');
  });
});

describe('readMotion', () => {
  it('reads a load entrance', () => {
    expect(readMotion(`p-4 ${LOAD_LINE}`)).toEqual({ state: LOAD, custom: [] });
  });

  it('reads a scroll entrance', () => {
    expect(readMotion(`p-4 ${SCROLL_LINE}`)).toEqual({ state: { ...LOAD, trigger: 'scroll', duration: 150, delay: 0 }, custom: [] });
  });

  it('no animate-in means no motion', () => {
    expect(readMotion('p-4 fade-in').state.trigger).toBe('none');
  });

  it('defaults timing the way the plugin does when a class is missing', () => {
    const { state } = readMotion('animate-in fade-in');
    expect(state).toMatchObject({ trigger: 'load', fade: 0, x: null, y: null, zoom: null, blur: null, duration: 150, delay: 0 });
  });

  it.each([
    ['animate-split-box', 'a hand-written keyframe'],
    ['animate-spin', 'a core animation'],
    ['animate-[wiggle_1s_ease-in-out_infinite]', 'an arbitrary animation'],
    ['[animation-timeline:--split]', 'a named scroll timeline'],
    ['md:animate-in', 'a breakpoint-prefixed entrance'],
    ['motion-safe:animate-in', 'a variant-prefixed entrance'],
    ['lg:motion-safe:[@supports_(animation-timeline:view())]:animate-edm-scene', 'the landing page scene'],
  ])('%s is custom (%s)', (token) => {
    expect(readMotion(`p-4 ${token}`).custom).toEqual([token]);
  });

  it('a slide value it cannot read as a length is custom', () => {
    expect(readMotion('animate-in slide-in-from-top-[calc(100%-2rem)]').custom).toEqual(['slide-in-from-top-[calc(100%-2rem)]']);
  });

  it.each([
    ['slide-in-from-bottom', { v: 100, unit: '%' }],
    ['slide-in-from-top-4', { v: -16, unit: 'px' }],
    ['slide-in-from-top-px', { v: -1, unit: 'px' }],
    ['slide-in-from-bottom-1/2', { v: 50, unit: '%' }],
    ['slide-in-from-bottom-[37px]', { v: 37, unit: 'px' }],
    ['slide-in-from-top-[2.5rem]', { v: -40, unit: 'px' }],
  ])('reads %s as a y offset (an agent may write any of these)', (token, y) => {
    expect(readMotion(`animate-in ${token}`).state.y).toEqual(y);
  });

  it('reads both axes: a slide from the top left', () => {
    expect(readMotion('animate-in slide-in-from-left-[37px] slide-in-from-top-6').state).toMatchObject({ x: { v: -37, unit: 'px' }, y: { v: -24, unit: 'px' } });
  });

  it('its own reduced-motion guard is not custom', () => {
    expect(readMotion(LOAD_LINE).custom).toEqual([]);
  });
});
