import type { IrNode, WpIr } from '../types';

const UA = { display: 'block', position: 'static', color: 'rgb(0, 0, 0)', 'flex-direction': 'row', 'margin-left': '0px',
  'margin-right': '0px', 'max-width': 'none', width: 'auto', height: 'auto', 'object-fit': 'fill', 'box-sizing': 'content-box', 'padding-top': '0px' };
const INLINE = ['a', 'span', 'strong', 'img'];

export const six = (...v: string[]): string[] => (v.length === 1 ? Array(6).fill(v[0]) : v);

/** Node i defaults: parent 0 (body is -1), a 1000×100 box at every sample. */
export function makeIr(nodes: Array<Partial<IrNode> & { tag: string }>): WpIr {
  return {
    url: 'https://ex.com/',
    head: { title: 'Home', description: 'Desc', lang: 'en', meta: [] },
    ranges: [{ bp: 'base', width: 375 }, { bp: 'sm', width: 640 }, { bp: 'md', width: 768 }, { bp: 'lg', width: 1024 },
      { bp: 'xl', width: 1280 }, { bp: '2xl', width: 1536 }],
    defaults: Object.fromEntries(['body', 'div', 'section', 'p', 'a', 'img', 'span', 'h1', 'strong']
      .map((t) => [t, { ...UA, display: INLINE.includes(t) ? 'inline' : 'block' }])),
    nodes: nodes.map((n, i) => ({
      parent: i === 0 ? -1 : 0, attrs: {}, children: [], style: {},
      box: Array.from({ length: 6 }, () => [1000, 100] as [number, number]), ...n,
    })),
    assets: [],
    fontSources: { pageUrl: 'https://ex.com/', sheets: [], inlineCss: '', families: [] },
  };
}
