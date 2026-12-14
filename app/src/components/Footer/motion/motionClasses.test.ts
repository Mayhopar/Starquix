import { describe, it, expect } from 'vitest';
import { readMotion, writeMotion, MOTION_DEFAULTS, type MotionState } from './motionClasses';

const LOAD: MotionState = { ...MOTION_DEFAULTS, fade: 0, x: null, y: { v: 24, unit: 'px' }, zoom: 95, blur: 8, duration: 700, delay: 150, ease: 'out' };
const LOAD_LINE = 'animate-in fill-mode-both fade-in slide-in-from-bottom-6 zoom-in-95 [--tw-enter-blur:8px] duration-700 delay-150 ease-out motion-reduce:animate-none';

describe('writeMotion', () => {
  it('appends the load classes after the element\'s own, keeping them', () => {
    expect(writeMotion('p-4 text-lg', LOAD)).toBe(`p-4 text-lg ${LOAD_LINE}`);
  });

  it('scroll adds the view timeline and leaves out duration and delay', () => {
    expect(writeMotion('p-4', { ...LOAD, trigger: 'scroll' })).toBe(
      'p-4 animate-in fill-mode-both fade-in slide-in-from-bottom-6 zoom-in-95 [--tw-enter-blur:8px] ease-out [animation-timeline:view()] [animation-range:entry] motion-reduce:animate-none');
  });

  it('replaces the motion it wrote before, once', () => {
    const next = writeMotion(`p-4 ${LOAD_LINE}`, { ...LOAD, fade: 50, x: { v: -100, unit: '%' }, y: null, zoom: null, blur: null, delay: 0, ease: 'in-out' });
    expect(next).toBe('p-4 animate-in fill-mode-both fade-in-50 slide-in-from-left-full duration-700 ease-in-out motion-reduce:animate-none');
  });

  it('None removes every motion class and the timing with them', () => {
    expect(writeMotion(`p-4 ${LOAD_LINE}`, { ...LOAD, trigger: 'none' })).toBe('p-4');
  });

  it('None keeps duration, delay and ease that a transition uses', () => {
    expect(writeMotion('transition-colors duration-300 ease-in hover:bg-black', { ...LOAD, trigger: 'none' }))
      .toBe('transition-colors duration-300 ease-in hover:bg-black');
  });

  it('a load animation takes over a transition\'s duration (one duration class, never two)', () => {
    const next = writeMotion('transition-colors duration-300', LOAD);
    expect(next.split(' ').filter(t => t.startsWith('duration-'))).toEqual(['duration-700']);
  });

  it('leaves breakpoint and state variants of other classes alone', () => {
    expect(writeMotion('md:p-8 hover:opacity-50', LOAD)).toBe(`md:p-8 hover:opacity-50 ${LOAD_LINE}`);
  });

  it('handles empty and undefined classes', () => {
    expect(writeMotion('', { ...LOAD, trigger: 'none' })).toBe('');
    expect(readMotion(undefined).state.trigger).toBe('none');
  });
});

describe('readMotion', () => {
  it('reads back what writeMotion wrote (load)', () => {
    expect(readMotion(`p-4 ${LOAD_LINE}`)).toEqual({ state: LOAD, custom: [] });
  });

  it('reads back what writeMotion wrote (scroll)', () => {
    const scroll = { ...LOAD, trigger: 'scroll' as const };
    const { state } = readMotion(writeMotion('p-4', scroll));
    expect(state).toEqual({ ...scroll, duration: MOTION_DEFAULTS.duration, delay: 0 });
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

  it('reads and writes both axes: a drag to the top left', () => {
    const line = writeMotion('p-4', { ...LOAD, fade: null, zoom: null, blur: null, x: { v: -37, unit: 'px' }, y: { v: -24, unit: 'px' } });
    expect(line).toContain('slide-in-from-left-[37px] slide-in-from-top-6');
    expect(readMotion(line).state).toMatchObject({ x: { v: -37, unit: 'px' }, y: { v: -24, unit: 'px' } });
  });

  it('its own reduced-motion guard is not custom', () => {
    expect(readMotion(LOAD_LINE).custom).toEqual([]);
  });
});
