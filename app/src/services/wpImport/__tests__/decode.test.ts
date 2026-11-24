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

  it('inline SVG is scrubbed and sized', () => {
    const ir = makeIr([{ tag: 'body', children: [1] },
      { tag: 'svg', raw: '<svg width="1em" onclick="x()"><script>x()</script><path d="M0"/></svg>', box: Array.from({ length: 6 }, () => [24, 24] as [number, number]) }]);
    expect(first(decodePage(ir, ctx(ir))).raw).toBe('<svg width="24" height="24"><path d="M0"/></svg>');
  });
});
