import { describe, it, expect } from 'vitest';
import { decodePage, type OutNode, type DecodeContext } from '../decode';
import type { WpIr } from '../types';
import { makeIr, six } from './fixtures';

const ctx = (ir: WpIr, extra: Partial<DecodeContext> = {}): DecodeContext =>
  ({ assetMap: new Map(), linkMap: new Map(), defaults: ir.defaults, ...extra });
const first = (n: OutNode) => n.children[0] as OutNode;

describe('decodePage', () => {
  it('emits mobile-first: base, then md: only where it changes', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'div', style: { display: six('flex'), 'flex-direction': six('column', 'column', 'row', 'row', 'row', 'row') }, children: ['x'] }]);
    expect(first(decodePage(ir, ctx(ir))).classes).toEqual(['flex', 'flex-col', 'md:flex-row']);
  });

  it('inherited values equal to the parent are not repeated', () => {
    const ir = makeIr([{ tag: 'body', style: { color: six('rgb(34, 34, 34)') }, children: [1] },
      { tag: 'p', style: { color: six('rgb(34, 34, 34)') }, children: ['Hi'] }]);
    const body = decodePage(ir, ctx(ir));
    expect(body.classes).toEqual(['text-[rgb(34,34,34)]']);
    expect(first(body).classes).toEqual([]);
  });

  it('an inherited value the UA itself sets on the element is kept even when it equals the parent (link colour)', () => {
    const ir = { ...makeIr([{ tag: 'body', style: { color: six('rgb(1, 1, 1)') }, children: [1] },
      { tag: 'a', ua: 'a[href]', attrs: { href: '/x' }, style: { color: six('rgb(1, 1, 1)') }, children: ['x'] }]), uaSets: { 'a[href]': ['color'] } };
    ir.defaults['a[href]'] = { ...ir.defaults.a, color: 'rgb(0, 0, 238)' };
    expect(first(decodePage(ir, ctx(ir))).classes).toEqual(['text-[rgb(1,1,1)]']);
  });

  it('a UA value that depends on the element (p margin 1em) is always written; currentcolor ones follow the text colour', () => {
    const ir = { ...makeIr([{ tag: 'body', children: [1] },
      { tag: 'p', style: { 'margin-top': six('16px'), color: six('rgb(9, 9, 9)'), 'text-decoration-color': six('rgb(9, 9, 9)') }, children: ['x'] }]),
    uaSets: { p: ['margin-top'] } };
    ir.defaults.p = { ...ir.defaults.p, 'margin-top': '16px', 'text-decoration-color': 'rgb(0, 0, 0)' };
    expect(first(decodePage(ir, ctx(ir))).classes).toEqual(['mt-[16px]', 'text-[rgb(9,9,9)]']);
  });

  it('a wrapper that draws and lays out nothing collapses into its child', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'div', children: [2] }, { tag: 'section', parent: 1, children: ['x'] }]);
    expect(first(decodePage(ir, ctx(ir))).tag).toBe('section');
  });

  it('links to captured pages go local, javascript: links lose href, images use the copied asset', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2, 3] },
      { tag: 'a', attrs: { href: 'https://ex.com/about/#team' }, children: ['About'] },
      { tag: 'a', attrs: { href: 'javascript:void(0)' }, children: ['Menu'] },
      { tag: 'img', attrs: { src: 'https://ex.com/a.png', alt: 'A', width: '10' } }]);
    const out = decodePage(ir, ctx(ir, {
      linkMap: new Map([['https://ex.com/about/', '/about/']]),
      assetMap: new Map([['https://ex.com/a.png', '/wp-assets/x.png']]),
    }));
    expect(out.children.map((c) => (c as OutNode).attrs)).toEqual([{ href: '/about/#team' }, {}, { src: '/wp-assets/x.png', alt: 'A' }]);
  });

  it('form fields keep the attributes that size them', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'textarea', attrs: { rows: '8', cols: '40', name: 'msg' } }]);
    expect(first(decodePage(ir, ctx(ir))).attrs).toEqual({ rows: '8', cols: '40', name: 'msg' });
  });

  it('z-index on a flex or grid item is kept though it is not positioned; on a plain static element it says nothing', () => {
    // themeisle.com: cards are `z-index: 1` flex items over their row's backdrop (::before, z-index 0) — dropped, the
    // backdrop covered them.
    const ir = makeIr([{ tag: 'body', children: [1, 3] },
      { tag: 'div', style: { display: six('flex') }, children: [2] },
      { tag: 'div', parent: 1, style: { 'z-index': six('1'), top: six('5px') }, children: ['card'] },
      { tag: 'div', style: { 'z-index': six('1') }, children: ['plain'] }]);
    const body = decodePage(ir, ctx(ir));
    expect(first(first(body)).classes).toEqual(['z-[1]']); // top without a position still says nothing
    expect((body.children[1] as OutNode).classes).toEqual([]);
  });

  it('a flex item under a `display: contents` wrapper is still a flex item: what it says as one is kept', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'div', style: { display: six('flex') }, children: [2] },
      { tag: 'div', parent: 1, style: { display: six('contents') }, children: [3] },
      { tag: 'div', parent: 2, style: { 'z-index': six('1'), 'flex-grow': six('1') }, children: ['card'] }]);
    const wrapper = first(first(decodePage(ir, ctx(ir))));
    expect(first(wrapper).classes).toEqual(['z-[1]', 'grow-[1]']);
  });

  it('what says nothing on a phone and the same thing where it matters is said from there: a card’s `align-self` in a row that is flex from tablet up', () => {
    // wpbakery.com /awesome-testimonials/: cards `align-self: flex-start` at every width, their row `display: flex;
    // align-items: center` from 992 px — the copy centred them (1.8 % of the page at 1440).
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'div', style: { display: six('block', 'block', 'flex', 'flex', 'flex', 'flex') }, children: [2] },
      { tag: 'p', parent: 1, style: { 'align-self': six('flex-start') }, children: ['card'] }]);
    expect(first(first(decodePage(ir, ctx(ir)))).classes).toEqual(['md:self-start']);
    // …and a value that only follows its parent is not said again where the parent changes.
    const follows = makeIr([{ tag: 'body', style: { color: six('rgb(1, 1, 1)', 'rgb(1, 1, 1)', 'rgb(2, 2, 2)', 'rgb(2, 2, 2)', 'rgb(2, 2, 2)', 'rgb(3, 3, 3)') }, children: [1] },
      { tag: 'p', style: { color: six('rgb(1, 1, 1)', 'rgb(1, 1, 1)', 'rgb(2, 2, 2)', 'rgb(2, 2, 2)', 'rgb(2, 2, 2)', 'rgb(9, 9, 9)') }, children: ['x'] }]);
    expect(first(decodePage(follows, ctx(follows))).classes).toEqual(['2xl:text-[rgb(9,9,9)]']);
  });

  it('`content` on the span that stands for a pseudo-element: a string says nothing (it is the span’s text), a picture is the span’s own ::before', () => {
    // themeisle.com: list check marks are `li::before { content: url(check.svg) }` — an image of its own size inside the pseudo-element's box.
    const ir = makeIr([{ tag: 'body', children: [1, 2] },
      { tag: 'span', style: { content: six('url("https://old.example/check.svg")'), display: six('block') }, children: [] },
      { tag: 'span', style: { content: six('"*"') }, children: ['*'] }]);
    const body = decodePage(ir, ctx(ir, { assetMap: new Map([['https://old.example/check.svg', '/wp-assets/check.svg']]) }));
    expect(first(body).classes).toEqual(["before:[content:url('/wp-assets/check.svg')]", 'block']);
    expect((body.children[1] as OutNode).classes).toEqual([]);
  });

  it('auto margins centre a capped block', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'div', children: ['x'],
      style: { 'margin-left': six('auto'), 'margin-right': six('auto'), 'max-width': six('800px') } }]);
    expect(first(decodePage(ir, ctx(ir))).classes).toEqual(['ml-auto', 'mr-auto', 'max-w-[800px]']);
  });

  it('sizes come as authored: auto adds nothing, % and px stay, per breakpoint', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2] },
      { tag: 'div', style: { width: six('100%', '100%', '40%', '40%', '40%', '40%'), height: six('64px') }, children: ['x'] },
      { tag: 'div', style: { width: six('auto') }, children: ['y'] }]);
    const out = decodePage(ir, ctx(ir));
    expect((out.children[0] as OutNode).classes).toEqual(['w-full', 'h-[64px]', 'md:w-[40%]']);
    expect((out.children[1] as OutNode).classes).toEqual([]);
  });

  it('inline SVG is an element: its classes per breakpoint, its own attributes, its inside raw and scrubbed', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'svg', attrs: { viewBox: '0 0 24 24', onclick: 'x()', width: '1em' }, raw: '<script>x()</script><path d="M0" onclick="x()"/>',
        style: { width: six('16px', '16px', '24px', '24px', '24px', '24px'), fill: six('rgb(255, 0, 0)') } }]);
    const svg = first(decodePage(ir, ctx(ir)));
    expect(svg).toMatchObject({ tag: 'svg', attrs: { viewBox: '0 0 24 24' }, classes: ['w-[16px]', '[fill:rgb(255,0,0)]', 'md:w-[24px]'] });
    expect(svg.children).toEqual([{ tag: '#raw', attrs: {}, classes: [], children: [], raw: '<path d="M0"/>' }]);
  });

  it('a srcset is kept whole or not at all: with a file missing the image falls back to its own file (no blurry subset)', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2] },
      { tag: 'img', attrs: { src: 'https://ex.com/a.png', sizes: '100vw', srcset: 'https://ex.com/cdn/f=auto,w=400/a.png 400w, https://ex.com/a.png 1200w' } },
      { tag: 'img', attrs: { src: 'https://ex.com/a.png', srcset: 'https://ex.com/a.png 1x, https://ex.com/gone.png 2x', sizes: '50vw' } }]);
    const out = decodePage(ir, ctx(ir, { assetMap: new Map([['https://ex.com/a.png', '/wp-assets/a.png'], ['https://ex.com/cdn/f=auto,w=400/a.png', '/wp-assets/s.png']]) }));
    expect(out.children.map((c) => (c as OutNode).attrs)).toEqual([
      { src: '/wp-assets/a.png', srcset: '/wp-assets/s.png 400w, /wp-assets/a.png 1200w', sizes: '100vw' },
      { src: '/wp-assets/a.png' }]);
  });

  it('a picture keeps the sources that have a file; a video its file, poster, sources and playback state; audio stays', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 5, 7] },
      { tag: 'picture', children: [2, 3, 4] },
      { tag: 'source', parent: 1, attrs: { srcset: 'https://ex.com/m.webp', media: '(max-width: 600px)', type: 'image/webp' } },
      { tag: 'source', parent: 1, attrs: { srcset: 'https://ex.com/gone.avif', type: 'image/avif' } },
      { tag: 'img', parent: 1, attrs: { src: 'https://ex.com/a.png', alt: 'A' } },
      { tag: 'video', attrs: { poster: 'https://ex.com/a.png', autoplay: '', muted: '', loop: '', playsinline: '' }, children: [6] },
      { tag: 'source', parent: 5, attrs: { src: 'https://ex.com/v.mp4', type: 'video/mp4' } },
      { tag: 'audio', attrs: { src: 'https://ex.com/big.mp3', controls: '' } }]);
    const assetMap = new Map([['https://ex.com/a.png', '/wp-assets/a.png'], ['https://ex.com/m.webp', '/wp-assets/m.webp'], ['https://ex.com/v.mp4', '/wp-assets/v.mp4']]);
    const [picture, video, audio] = decodePage(ir, ctx(ir, { assetMap })).children as OutNode[];
    expect(picture.children).toEqual([
      { tag: 'source', attrs: { srcset: '/wp-assets/m.webp', media: '(max-width: 600px)', type: 'image/webp' }, classes: [], children: [] },
      { tag: 'img', attrs: { src: '/wp-assets/a.png', alt: 'A' }, classes: [], children: [] }]);
    expect(video).toMatchObject({ tag: 'video', attrs: { poster: '/wp-assets/a.png', autoplay: '', muted: '', loop: '', playsinline: '' },
      children: [{ tag: 'source', attrs: { src: '/wp-assets/v.mp4', type: 'video/mp4' }, classes: [], children: [] }] });
    expect(audio).toMatchObject({ tag: 'audio', attrs: { src: 'https://ex.com/big.mp3', controls: '' } }); // not downloaded: stays on its host
  });

  it('select options, fieldsets, table columns and control state stay themselves', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 3, 4] },
      { tag: 'select', attrs: { name: 't', multiple: '' }, children: [2] },
      { tag: 'option', parent: 1, attrs: { value: 'b', selected: '', disabled: '' }, children: ['B'] },
      { tag: 'input', ua: 'input[type=checkbox]', attrs: { type: 'checkbox', checked: '', required: '' } },
      { tag: 'fieldset', children: [5] }, { tag: 'colgroup', parent: 4, children: [6] }, { tag: 'col', parent: 5 }]);
    const [select, input, fieldset] = decodePage(ir, ctx(ir)).children as OutNode[];
    expect(select).toMatchObject({ tag: 'select', attrs: { name: 't', multiple: '' },
      children: [{ tag: 'option', attrs: { value: 'b', selected: '', disabled: '' }, children: ['B'] }] });
    expect(input.attrs).toEqual({ type: 'checkbox', checked: '', required: '' });
    expect(fieldset).toMatchObject({ tag: 'fieldset', children: [{ tag: 'colgroup', children: [{ tag: 'col' }] }] });
  });
});

// Hover looks (docs/plans/2026-11-26-wordpress-import-growth-ledger.md, J).
describe('breakpoints', () => {
  it('a class says the project’s name for the width it starts at; a width with no name says itself', () => {
    const ir = { ...makeIr([{ tag: 'body', children: [1] }, { tag: 'p', style: { 'padding-top': ['0px', '4px', '8px'] }, children: ['x'] }]),
      ranges: [{ width: 375 }, { width: 600 }, { width: 783 }] };
    ir.nodes.forEach((n) => { if (n) n.box = n.box.slice(0, 3); });
    expect(first(decodePage(ir, ctx(ir))).classes).toEqual(['w600:pt-[4px]', 'w783:pt-[8px]']);
    expect(first(decodePage(ir, ctx(ir, { screens: new Map([[783, 'md']]) }))).classes).toEqual(['w600:pt-[4px]', 'md:pt-[8px]']);
  });
});

describe('hover looks', () => {
  it('its own hover: `hover:` classes, stacked by breakpoint; where hover changes nothing further up, the rest look is said again; its transition', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'a', attrs: { href: '/x' }, style: { color: six('rgb(1, 1, 1)') }, children: ['x'], transition: 'color 0.2s ease 0s',
        hover: [{ by: 1, style: { color: ['rgb(255, 0, 0)', 'rgb(255, 0, 0)', 'rgb(0, 0, 255)', 'rgb(0, 0, 255)', null, null] } }] }]);
    expect(first(decodePage(ir, ctx(ir))).classes).toEqual(['text-[rgb(1,1,1)]', 'hover:text-[rgb(255,0,0)]', 'md:hover:text-[rgb(0,0,255)]',
      'xl:hover:text-[rgb(1,1,1)]', '[transition:color_0.2s_ease_0s]']);
  });

  it('an ancestor’s hover: the ancestor is a named group (by its depth: the same on every page), the part waits for it', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'div', children: [2, 3] },
      { tag: 'div', parent: 1, style: { display: six('none') }, children: ['Sub'], hover: [{ by: 1, style: { display: six('block') } }] },
      { tag: 'span', parent: 1, children: ['Title'], hover: [{ by: 1, style: { color: [null, null, 'rgb(255, 0, 0)', 'rgb(255, 0, 0)', 'rgb(255, 0, 0)', 'rgb(255, 0, 0)'] } }] }]);
    const card = first(decodePage(ir, ctx(ir)));
    expect(card.classes).toEqual(['group/d1']);
    expect((card.children as OutNode[]).map((c) => c.classes)).toEqual([['hidden', 'group-hover/d1:block'], ['md:group-hover/d1:text-[rgb(255,0,0)]']]);
  });

  it('a hover value that shows nothing is no class: a colour that only follows the text colour, an outline or a border that isn’t drawn', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'a', attrs: { href: '/x' }, style: { color: six('rgb(1, 1, 1)') }, children: ['x'], hover: [{ by: 1, style: {
        color: six('rgb(255, 0, 0)'), 'text-decoration-color': six('rgb(255, 0, 0)'), 'outline-color': six('rgb(255, 0, 0)'), 'outline-width': six('0px'),
        'border-top-color': six('rgb(0, 0, 255)') } }] }]);
    Object.assign(ir.defaults.a, { 'outline-style': 'none', 'border-top-width': '0px' }); // what the capture sends for any node
    expect(first(decodePage(ir, ctx(ir))).classes).toEqual(['text-[rgb(1,1,1)]', 'hover:text-[rgb(255,0,0)]']);
  });

  it('a prop the node doesn’t set at rest: hovered on narrow screens only, its default is said again from where hover stops', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'a', attrs: { href: '/x' }, children: ['x'], hover: [{ by: 1, style: { 'padding-top': ['4px', '4px', '4px', null, null, null] } }] }]);
    expect(first(decodePage(ir, ctx(ir))).classes).toEqual(['hover:pt-[4px]', 'lg:hover:pt-[0px]']);
  });

  it('a hover value Tailwind can’t carry is left out; a hover background is the copy’s own file', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'a', attrs: { href: '/x' }, children: ['x'], hover: [{ by: 1, style: { 'font-family': six(`"A", 'B'`), 'background-image': six('url("https://ex.com/h.png")') } }] }]);
    expect(first(decodePage(ir, ctx(ir, { assetMap: new Map([['https://ex.com/h.png', '/wp-assets/h.png']]) }))).classes).toEqual(["hover:bg-[url('/wp-assets/h.png')]"]);
  });
});

// Growth ledger, R: a slider's row, at rest in the copy; the layout's script turns it.
describe('tracks', () => {
  it('a track says so — and that it turns endlessly, or by itself; a control says where it turns its track', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2, 3, 4] }, { tag: 'div', track: { loop: true, auto: 4000 }, children: ['a'] },
      { tag: 'div', track: { loop: false }, children: ['b'] }, { tag: 'a', attrs: { href: '#' }, turns: '+1', children: ['Next'] },
      { tag: 'span', turns: '2', children: ['•'] }]);
    expect(decodePage(ir, ctx(ir)).children.map((c) => (c as OutNode).attrs)).toEqual([
      { 'data-sq-track': 'loop', 'data-sq-auto': '4000' }, { 'data-sq-track': '' }, { href: '#', 'data-sq-slide': '+1' }, { 'data-sq-slide': '2' }]);
  });
});

// Growth ledger, L: what a click on a control changes, measured like a hover look and waiting for the control's state.
describe('open looks', () => {
  const menu = (panel: Partial<WpIr['nodes'][number]> = {}) => makeIr([{ tag: 'body', children: [1] },
    { tag: 'div', children: [2, 3] },
    { tag: 'a', parent: 1, attrs: { href: '#', 'aria-expanded': 'false', 'aria-controls': 'panel' }, children: ['Menu'], control: { pick: false } },
    { tag: 'div', parent: 1, style: { display: six('none') }, children: ['Panel'], open: [{ by: 2, style: { display: ['block', 'block', 'block', null, null, null] } }], ...panel }]);

  it('a toggle: the smallest part holding the control and what it changes is a named group; the parts wait for its state; the control says what it opens', () => {
    const ir = menu();
    const header = first(decodePage(ir, ctx(ir)));
    expect(header.classes).toEqual(['group/d1']);
    const [control, panel] = header.children as OutNode[];
    expect(control.attrs).toEqual({ href: '#', 'data-sq-toggle': 'd1 c1', 'aria-expanded': 'false' }); // its state for assistive tech stays (the script keeps it true)
    expect(panel.classes).toEqual(['hidden', 'group-data-[sq-open=c1]/d1:block', 'lg:group-data-[sq-open=c1]/d1:hidden']);
  });

  it('the group’s own look waits for its own state; an animated opening keeps its transition', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'div', children: [2], transition: 'padding 0.3s', open: [{ by: 2, style: { 'padding-top': six('4px') } }] },
      { tag: 'a', parent: 1, attrs: { href: '#' }, children: ['More'], control: { pick: false } }]);
    expect(first(decodePage(ir, ctx(ir))).classes).toEqual(['group/d1', 'data-[sq-open=c1]:pt-[4px]', '[transition:padding_0.3s]']);
  });

  it('a pick (a tab): it sets the state and stays; the control that leads back clears it; two controls of one group are told apart by their order', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'div', children: [2, 3, 4, 5, 6] },
      { tag: 'a', parent: 1, attrs: { href: '#' }, children: ['One'] },
      { tag: 'a', parent: 1, attrs: { href: '#' }, children: ['Two'], control: { pick: true, back: 2 } },
      { tag: 'a', parent: 1, attrs: { href: '#' }, children: ['Three'], control: { pick: true, back: 2 } },
      { tag: 'p', parent: 1, children: ['First'], open: [{ by: 3, style: { display: six('none') } }, { by: 4, style: { display: six('none') } }] },
      { tag: 'p', parent: 1, style: { display: six('none') }, children: ['Second'], open: [{ by: 3, style: { display: six('block') } }] }]);
    const tabs = first(decodePage(ir, ctx(ir)));
    const [one, two, three, firstPanel, second] = tabs.children as OutNode[];
    expect([one, two, three].map((c) => c.attrs['data-sq-pick'])).toEqual(['d1', 'd1 c1', 'd1 c2']);
    expect(firstPanel.classes).toEqual(['group-data-[sq-open=c1]/d1:hidden', 'group-data-[sq-open=c2]/d1:hidden']);
    expect(second.classes).toEqual(['hidden', 'group-data-[sq-open=c1]/d1:block']);
  });

  it('repeated parts (an FAQ’s items) come out alike: each is its own group, named by depth', () => {
    const item = (at: number) => [
      { tag: 'div', children: [at + 1, at + 2] },
      { tag: 'a', parent: at, attrs: { href: '#' }, children: ['Q'], control: { pick: false } },
      { tag: 'p', parent: at, style: { display: six('none') }, children: ['A'], open: [{ by: at + 1, style: { display: six('block') } }] }];
    const ir = makeIr([{ tag: 'body', children: [1, 4] }, ...item(1), ...item(4)]);
    const [a, b] = decodePage(ir, ctx(ir)).children as OutNode[];
    expect(a.classes).toEqual(['group/d1']);
    expect(b).toEqual(a);
  });

  it('a look waiting for a node that is no control is left out', () => {
    const ir = menu();
    delete ir.nodes[2]!.control;
    const header = first(decodePage(ir, ctx(ir)));
    expect(header.classes).toEqual([]);
    expect((header.children as OutNode[])[1].classes).toEqual(['hidden']);
  });
});
