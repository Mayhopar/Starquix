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
const full = v => Object.fromEntries(v.map((x, k) => [k, x])); // a sample with every value given
const s = (display, pad, w) => ({ s: full([display, 'rgb(34, 34, 34)', pad, 'border-box']), w, h: 10 });
const perWidth = [
  [s('block', '0px', 375), s('block', '8px', 375), s('none', '0px', 0), s('block', '0px', 0)],
  [s('block', '0px', 767), s('block', '16px', 767), s('none', '0px', 0), s('block', '0px', 0)],
];

it('a sample holds only what differs from the UA default; a missing value is that default', () => {
  const sparse = [[{ s: { 1: 'rgb(34, 34, 34)', 3: 'border-box' }, w: 10, h: 10 }, { s: { 1: 'rgb(34, 34, 34)', 2: '8px' }, w: 10, h: 10 }]]; // the div inherits the body colour: not a UA default, so it's there
  const out = compact({ nodes: nodes.slice(0, 2).map(n => ({ ...n, children: n.children.filter(c => c !== 2) })), defaults: { body: UA, div: UA },
    perWidth: sparse, props: PROPS, inherited: ['color'] });
  expect(out[1].style).toEqual({ 'padding-top': ['8px'], 'box-sizing': ['content-box'] });
});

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
  const t = color => ({ s: full(['block', color, '0px', 'border-box']), w: 10, h: 10 });
  const out = compact({ nodes: link, defaults: { body: UA, 'a[href]': { ...UA, color: 'rgb(0, 0, 238)' } }, uaSets: { 'a[href]': ['color'] },
    perWidth: [[t('rgb(1, 1, 1)'), t('rgb(1, 1, 1)')]], props: PROPS, inherited: ['color'] });
  expect(out[1].ua).toBe('a[href]');
  expect(out[1].style.color).toEqual(['rgb(1, 1, 1)']);
});

it('keeps a non-inherited prop whose UA value is font-relative (p margin 1em) even when it equals the probe', () => {
  const para = [{ tag: 'body', parent: -1, attrs: {}, children: [1] }, { tag: 'p', parent: 0, attrs: {}, children: ['x'] }];
  const t = pad => ({ s: full(['block', 'rgb(0, 0, 0)', pad, 'border-box']), w: 10, h: 10 });
  const out = compact({ nodes: para, defaults: { body: UA, p: { ...UA, 'padding-top': '16px' } }, uaSets: { p: ['padding-top'] },
    perWidth: [[t('0px'), t('16px')]], props: PROPS, inherited: ['color'] });
  expect(out[1].style['padding-top']).toEqual(['16px']);
});

it('a prop whose UA value is the text colour stays only where it differs from the node’s own colour', () => {
  const P2 = ['display', 'color', 'border-top-color'];
  const D = { display: 'block', color: 'rgb(0, 0, 0)', 'border-top-color': 'rgb(0, 0, 0)' };
  const two = [{ tag: 'body', parent: -1, attrs: {}, children: [1, 2] }, { tag: 'p', parent: 0, attrs: {}, children: ['a'] }, { tag: 'p', parent: 0, attrs: {}, children: ['b'] }];
  const smp = [[{ s: {}, w: 1, h: 1 }, { s: { 1: 'rgb(9, 9, 9)', 2: 'rgb(9, 9, 9)' }, w: 1, h: 1 }, { s: { 1: 'rgb(9, 9, 9)', 2: 'rgb(255, 0, 0)' }, w: 1, h: 1 }]];
  const out = compact({ nodes: two, defaults: { body: D, p: D }, followsColor: ['border-top-color'], perWidth: smp, props: P2, inherited: ['color'] });
  expect(out[1].style['border-top-color']).toBeUndefined();
  expect(out[2].style['border-top-color']).toEqual(['rgb(255, 0, 0)']);
});

it('a wrapper a script removed at some width (an unpinned pin wrapper) is box-less there; its content stays', () => {
  const tree = [{ tag: 'body', parent: -1, attrs: {}, children: [1] }, { tag: 'div', parent: 0, attrs: {}, children: [2] },
    { tag: 'h1', parent: 1, attrs: {}, children: ['Hero'] }];
  const t = (color, pad) => ({ s: full(['block', color, pad, 'border-box']), w: 10, h: 10 });
  const out = compact({ nodes: tree, defaults: { body: UA, div: UA, h1: UA }, props: PROPS, inherited: ['color'],
    perWidth: [[t('rgb(1, 1, 1)', '0px'), undefined, t('rgb(1, 1, 1)', '0px')], [t('rgb(1, 1, 1)', '0px'), t('rgb(1, 1, 1)', '8px'), t('rgb(1, 1, 1)', '0px')]] });
  expect(out[1].style.display).toEqual(['contents', 'block']);
  expect(out[1].style['padding-top']).toEqual(['0px', '8px']);
  expect(out[1].style.color).toBeUndefined(); // where it's gone, its content inherited from the body
  expect(out[2].children).toEqual(['Hero']);
});

it('a node gone with its content at some width (re-rendered on resize) keeps its look from a width that had it', () => {
  const tree = [{ tag: 'body', parent: -1, attrs: {}, children: [1] }, { tag: 'p', parent: 0, attrs: {}, children: ['x'] }];
  const t = pad => ({ s: full(['block', 'rgb(0, 0, 0)', pad, 'border-box']), w: 10, h: 10 });
  const out = compact({ nodes: tree, defaults: { body: UA, p: UA }, props: PROPS, inherited: ['color'],
    perWidth: [[t('0px'), undefined], [t('0px'), t('8px')]] });
  expect(out[1].style['padding-top']).toEqual(['8px', '8px']);
});

it('a dialog closed at every width (a consent preference centre) goes: without the page\'s scripts it can never open', () => {
  const P = ['display', 'visibility'];
  const D = { display: 'block', visibility: 'visible' };
  const tree = [{ tag: 'body', parent: -1, attrs: {}, children: [1, 3] }, { tag: 'div', parent: 0, attrs: { role: 'dialog' }, children: [2] },
    { tag: 'p', parent: 1, attrs: {}, children: ['Preferences'] }, { tag: 'div', parent: 0, attrs: { role: 'dialog' }, children: ['Menu'] }];
  const t = visibility => ({ s: { 1: visibility }, w: 10, h: 10 });
  const out = compact({ nodes: tree, defaults: { body: D, div: D, p: D }, props: P, inherited: ['visibility'],
    perWidth: [[t('visible'), t('hidden'), t('hidden'), t('visible')], [t('visible'), t('hidden'), t('hidden'), t('hidden')]] });
  expect(out[1]).toBeNull();
  expect(out[0].children).toEqual([3]); // one open at some width stays
});

// Hover looks (growth ledger, J): per sample, [node, prop, value, the node whose hover it waits for].
it('a hover look is the node’s, per sample (null where hover changes nothing); one hidden at rest that a hover shows stays', () => {
  const hover = [
    [[1, 1, 'rgb(255, 0, 0)', 1], [2, 0, 'block', 0], [3, 1, 'rgb(0, 0, 255)', 2]],
    [[2, 0, 'block', 0], [1, 2, '16px', 1]], // the same as at rest there (16px): no look
  ];
  const out = compact({ nodes, defaults: { body: UA, div: UA, p: UA }, perWidth, props: PROPS, inherited: ['color'], hover, transitions: [[1, 'color 0.2s ease 0s'], [3, 'all 0s ease 0s']] });
  expect(out[1].hover).toEqual([{ by: 1, style: { color: ['rgb(255, 0, 0)', null] } }]);
  expect(out[1].transition).toBe('color 0.2s ease 0s');
  expect(out[2].hover).toEqual([{ by: 0, style: { display: ['block', 'block'] } }]); // shown while <body> is hovered: kept, with its content
  expect(out[0].children).toEqual([1, 2]);
  expect(out[3].hover).toEqual([{ by: 2, style: { color: ['rgb(0, 0, 255)', null] } }]);
  expect(out[3].transition).toBeUndefined(); // 0s: no transition
  expect(out[0].hover).toBeUndefined();
});

it('a hover look waiting for a node that is not in the copy goes with it', () => {
  const out = compact({ nodes, defaults: { body: UA, div: UA, p: UA }, perWidth, props: PROPS, inherited: ['color'], hover: [[[1, 1, 'rgb(255, 0, 0)', 2]], []] });
  expect(out[2]).toBeNull();
  expect(out[1].hover).toBeUndefined();
});

it('a hover look a node only inherits (its parent has the same, at rest and hovered) is the parent’s, not its own', () => {
  const shown = perWidth.map(sample => sample.map((x, i) => (i === 2 ? s('block', '0px', 10) : x)));
  const red = 'rgb(255, 0, 0)';
  const out = compact({ nodes, defaults: { body: UA, div: UA, p: UA }, perWidth: shown, props: PROPS, inherited: ['color'], hover: [[[2, 1, red, 2], [3, 1, red, 2]], []] });
  expect(out[2].hover).toEqual([{ by: 2, style: { color: [red, null] } }]);
  expect(out[3].hover).toBeUndefined();
});

it('content a probed click showed stays though hidden at every width (a menu panel, an FAQ answer): hidden in the copy, not lost', () => {
  const out = compact({ nodes, defaults: { body: UA, div: UA, p: UA }, perWidth, props: PROPS, inherited: ['color'], revealed: [2] });
  expect(out[2].style.display).toEqual(['none', 'none']);
  expect(out[3].children).toEqual(['inside hidden']);
  expect(out[0].children).toEqual([1, 2]);
});

// Open looks (growth ledger, L): per sample, [node, prop, value, the control clicked]; `controls`: [node, { pick, back }].
it('an open look is the node’s, per sample, waiting for its control; the control says how it opens; hidden content it shows stays', () => {
  const open = [
    [[2, 0, 'block', 1], [3, 1, 'rgb(0, 0, 255)', 1], [1, 2, '8px', 1]], // the control's own padding as at rest (8px): no look
    [],
  ];
  const out = compact({ nodes, defaults: { body: UA, div: UA, p: UA }, perWidth, props: PROPS, inherited: ['color'], open,
    controls: [[1, { pick: false }]], transitions: [[2, 'opacity 0.3s ease 0s']] });
  expect(out[2].open).toEqual([{ by: 1, style: { display: ['block', null] } }]);
  expect(out[2].transition).toBe('opacity 0.3s ease 0s');
  expect(out[3].open).toEqual([{ by: 1, style: { color: ['rgb(0, 0, 255)', null] } }]);
  expect(out[1].open).toBeUndefined();
  expect(out[1].control).toEqual({ pick: false });
  expect(out[0].children).toEqual([1, 2]); // shown when open: kept, with its content
});

it('a control nothing in the copy waits for is no control; a way back that isn’t in the copy is none', () => {
  const none = compact({ nodes, defaults: { body: UA, div: UA, p: UA }, perWidth, props: PROPS, inherited: ['color'], open: [[], []], controls: [[1, { pick: false }]] });
  expect(none[1].control).toBeUndefined();
  const shown = perWidth.map(sample => sample.map((x, i) => (i === 2 ? s('block', '0px', 10) : x)));
  const picked = compact({ nodes: [...nodes, { tag: 'div', parent: 0, attrs: {}, children: [] }], defaults: { body: UA, div: UA, p: UA },
    perWidth: shown.map(sample => [...sample, s('none', '0px', 0)]), props: PROPS, inherited: ['color'],
    open: [[[2, 2, '4px', 1]], []], controls: [[1, { pick: true, back: 4 }], [3, { pick: true, back: 1 }]] });
  expect(picked[4]).toBeNull();
  expect(picked[1].control).toEqual({ pick: true }); // its way back (node 4) is hidden at every width: gone
  expect(picked[3].control).toBeUndefined(); // nothing waits for it
});

it('a look value that only follows the text colour (a border’s, an underline’s) is the colour’s look, not its own', () => {
  // The Astra demo's palette swatches recolour the page: every part's four border colours, underline and rule colours
  // came out as classes of their own — about 23,500 of the 24,000 in a five-page copy — though none of them is set.
  const P = ['display', 'color', 'text-decoration-color', 'border-top-color'];
  const [grey, red, blue] = ['rgb(34, 34, 34)', 'rgb(255, 0, 0)', 'rgb(0, 0, 255)'];
  const base = { display: 'block', color: 'rgb(0, 0, 0)', 'text-decoration-color': 'rgb(0, 0, 0)', 'border-top-color': 'rgb(0, 0, 0)' };
  const tree = [
    { tag: 'body', parent: -1, attrs: {}, children: [1, 3, 4] }, { tag: 'div', parent: 0, attrs: {}, children: [2] },
    { tag: 'p', parent: 1, attrs: {}, children: ['text'] }, { tag: 'p', parent: 0, attrs: {}, children: ['framed'] },
    { tag: 'div', parent: 0, attrs: {}, children: ['Swatch'] },
  ];
  const follows = { s: { 1: grey, 2: grey, 3: grey }, w: 10, h: 10 }, framed = { s: { 1: grey, 2: grey, 3: blue }, w: 10, h: 10 };
  const open = [[0, 1, 2, 3, 4].flatMap(i => [[i, 1, red, 4], [i, 2, red, 4], [i, 3, red, 4]])]; // under the swatch's state everything is red
  const out = compact({ nodes: tree, defaults: { body: base, div: base, p: base }, perWidth: [[follows, follows, follows, framed, follows]], props: P,
    inherited: ['color'], followsColor: ['text-decoration-color', 'border-top-color'], open, controls: [[4, { pick: true }]] });
  expect(out[0].open).toEqual([{ by: 4, style: { color: [red] } }]);                 // the colour itself, where it is set
  expect([out[1].open, out[2].open, out[4].open]).toEqual([undefined, undefined, undefined]);
  expect(out[3].open).toEqual([{ by: 4, style: { 'border-top-color': [red] } }]);     // a border with a colour of its own at rest is a look
});
