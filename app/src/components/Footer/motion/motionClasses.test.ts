import { describe, it, expect } from 'vitest';
import { readMotion, writeMotion, previewKeyframe, motionNotes, MOTION_DEFAULTS, type MotionState } from './motionClasses';

const LOAD: MotionState = { ...MOTION_DEFAULTS, fade: 0, slide: { dir: 'bottom', distance: '6' }, zoom: 95, blur: 8, duration: 700, delay: 150, ease: 'out' };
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
    const next = writeMotion(`p-4 ${LOAD_LINE}`, { ...LOAD, fade: 50, slide: { dir: 'left', distance: '' }, zoom: null, blur: null, delay: 0, ease: 'in-out' });
    expect(next).toBe('p-4 animate-in fill-mode-both fade-in-50 slide-in-from-left duration-700 ease-in-out motion-reduce:animate-none');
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
    expect(state).toMatchObject({ trigger: 'load', fade: 0, slide: null, zoom: null, blur: null, duration: 150, delay: 0 });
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

  it('its own reduced-motion guard is not custom', () => {
    expect(readMotion(LOAD_LINE).custom).toEqual([]);
  });
});

describe('previewKeyframe', () => {
  it('turns the start state into a Web Animations keyframe', () => {
    expect(previewKeyframe(LOAD)).toEqual({
      from: { opacity: '0', transform: 'translate3d(0, 1.5rem, 0) scale(0.95)', filter: 'blur(8px)' },
      duration: 700, delay: 150, easing: 'cubic-bezier(0, 0, 0.2, 1)',
    });
  });

  it('slides by the Tailwind spacing key in each direction', () => {
    const at = (dir: 'top' | 'bottom' | 'left' | 'right', distance: string) =>
      previewKeyframe({ ...LOAD, fade: null, zoom: null, blur: null, slide: { dir, distance } }).from.transform;
    expect(at('top', '4')).toBe('translate3d(0, -1rem, 0)');
    expect(at('left', '')).toBe('translate3d(-100%, 0, 0)');
    expect(at('right', 'px')).toBe('translate3d(1px, 0, 0)');
    expect(at('bottom', '1/2')).toBe('translate3d(0, 50%, 0)');
  });

  it('scroll previews on a clock with no delay', () => {
    expect(previewKeyframe({ ...LOAD, trigger: 'scroll' })).toMatchObject({ duration: 700, delay: 0 });
  });

  it('leaves out properties the start state does not set', () => {
    expect(previewKeyframe({ ...LOAD, fade: null, slide: null, zoom: null, blur: null }).from).toEqual({});
  });
});

describe('motionNotes', () => {
  it('warns about an element\'s own transform and a shared transition timing', () => {
    expect(motionNotes('-translate-x-1/2 transition-opacity')).toEqual({ ownTransform: true, transition: true });
    expect(motionNotes('p-4')).toEqual({ ownTransform: false, transition: false });
  });
  it('reads and writes the back easings as arbitrary values', () => {
    const classes = writeMotion('p-4', { ...MOTION_DEFAULTS, ease: 'in-out-back' });
    expect(classes).toContain('ease-[cubic-bezier(0.68,-0.6,0.32,1.6)]');
    expect(readMotion(classes).state.ease).toBe('in-out-back');
    expect(readMotion(classes).custom).toEqual([]);
    expect(writeMotion(classes, { ...MOTION_DEFAULTS, ease: 'out' })).not.toContain('cubic-bezier');
  });
});
