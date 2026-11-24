import { it, expect } from 'vitest';
import { compact } from '../src/wp-import/compact.mjs';

const PROPS = ['display', 'color', 'padding-top', 'box-sizing'];
const UA = { display: 'block', color: 'rgb(0, 0, 0)', 'padding-top': '0px', 'box-sizing': 'content-box' };
const nodes = [
  { tag: 'body', parent: -1, attrs: {}, children: [1, 2] },
  { tag: 'div', parent: 0, attrs: {}, children: ['Hi'] },
  { tag: 'div', parent: 0, attrs: {}, children: [3] },
  { tag: 'p', parent: 2, attrs: {}, children: ['inside hidden'] },
];
const s = (display, pad, w) => ({ v: [display, 'rgb(34, 34, 34)', pad, 'border-box'], w, h: 10, cw: w });
const perWidth = [
  [s('block', '0px', 375), s('block', '8px', 375), s('none', '0px', 0), s('block', '0px', 0)],
  [s('block', '0px', 767), s('block', '16px', 767), s('none', '0px', 0), s('block', '0px', 0)],
];

it('keeps what differs from UA defaults or the parent, drops hidden subtrees', () => {
  const out = compact({ nodes, defaults: { body: UA, div: UA, p: UA }, perWidth, props: PROPS, inherited: ['color'] });
  expect(out[0].style).toEqual({ color: ['rgb(34, 34, 34)', 'rgb(34, 34, 34)'], 'box-sizing': ['border-box', 'border-box'] });
  expect(out[1].style).toEqual({ 'padding-top': ['8px', '16px'], 'box-sizing': ['border-box', 'border-box'] });
  expect(out[0].children).toEqual([1]);
  expect(out[2]).toBeNull();
  expect(out[3]).toBeNull();
  expect(out[1].box).toEqual([[375, 10], [767, 10]]);
});

it('keeps an inherited prop the UA sets on that element even when it equals the parent (a[href] colour)', () => {
  const link = [{ tag: 'body', parent: -1, attrs: {}, children: [1] }, { tag: 'a', ua: 'a[href]', parent: 0, attrs: { href: '/' }, children: ['x'] }];
  const t = color => ({ v: ['block', color, '0px', 'border-box'], w: 10, h: 10, cw: 10 });
  const out = compact({ nodes: link, defaults: { body: UA, 'a[href]': { ...UA, color: 'rgb(0, 0, 238)' } }, uaSets: { 'a[href]': ['color'] },
    perWidth: [[t('rgb(1, 1, 1)'), t('rgb(1, 1, 1)')]], props: PROPS, inherited: ['color'] });
  expect(out[1].ua).toBe('a[href]');
  expect(out[1].style.color).toEqual(['rgb(1, 1, 1)']);
});

it('keeps a non-inherited prop whose UA value is font-relative (p margin 1em) even when it equals the probe', () => {
  const para = [{ tag: 'body', parent: -1, attrs: {}, children: [1] }, { tag: 'p', parent: 0, attrs: {}, children: ['x'] }];
  const t = pad => ({ v: ['block', 'rgb(0, 0, 0)', pad, 'border-box'], w: 10, h: 10 });
  const out = compact({ nodes: para, defaults: { body: UA, p: { ...UA, 'padding-top': '16px' } }, uaSets: { p: ['padding-top'] },
    perWidth: [[t('0px'), t('16px')]], props: PROPS, inherited: ['color'] });
  expect(out[1].style['padding-top']).toEqual(['16px']);
});
