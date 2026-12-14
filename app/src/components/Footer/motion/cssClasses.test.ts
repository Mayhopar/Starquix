import { describe, expect, it } from 'vitest';
import { cssToClasses, overlayClasses, recordDiff } from './cssClasses';

describe('cssToClasses', () => {
  it('maps properties to arbitrary classes and keywords to named ones', () => {
    expect([...cssToClasses({ 'max-height': '28px', visibility: 'hidden', 'background-color': 'rgb(1, 2, 3)', 'z-index': '2' })])
      .toEqual([['max-h-[28px]', 'max-height'], ['invisible', 'visibility'], ['bg-[rgb(1,2,3)]', 'background-color'], ['z-[2]', 'z-index']]);
  });
  it('writes other properties as arbitrary properties and skips variables and easing', () => {
    expect([...cssToClasses({ 'mix-blend-mode': 'multiply', '--sqm-on': '1', 'animation-timing-function': 'step-end' }).keys()])
      .toEqual(['[mix-blend-mode:multiply]']);
  });
  it('adds a length hint for var() font sizes', () => {
    expect([...cssToClasses({ 'font-size': 'var(--h1)' }).keys()]).toEqual(['text-[length:var(--h1)]']);
  });
});

describe('overlayClasses', () => {
  it('puts the point on the canvas breakpoint and drops that breakpoint\'s same-property classes', () => {
    const o = overlayClasses('p-4 max-h-10 lg:max-h-12 lg:bg-white', { 'max-height': '28px' }, 'lg');
    expect(o.classes).toBe('p-4 max-h-10 lg:bg-white lg:max-h-[28px]');
    expect(o.props.get('lg:max-h-[28px]')).toBe('max-height');
  });
  it('uses no prefix at xs', () => {
    expect(overlayClasses('opacity-50', { opacity: '0.2' }, 'xs').classes).toBe('opacity-[0.2]');
  });
});

describe('recordDiff', () => {
  const shown = 'p-4 lg:max-h-[28px]';
  const props = new Map([['lg:max-h-[28px]', 'max-height']]);
  it('resolves added classes without the breakpoint and drops removed overlay properties', () => {
    expect(recordDiff(shown, 'p-4 lg:max-h-[40px] lg:bg-red-500', props, 'lg'))
      .toEqual({ add: ['max-h-[40px]', 'bg-red-500'], drop: ['max-height'], refused: [] });
  });
  it('ignores removed own classes and refuses other variants', () => {
    expect(recordDiff(shown, 'lg:max-h-[28px] hover:bg-red-500', props, 'lg'))
      .toEqual({ add: [], drop: [], refused: ['hover:bg-red-500'] });
  });
});
