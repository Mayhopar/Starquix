import { describe, it, expect } from 'vitest';
import { extractComponents } from '../components';
import type { OutNode } from '../decode';

const el = (tag: string, children: Array<OutNode | string> = [], attrs: Record<string, string> = {}, classes: string[] = []): OutNode =>
  ({ tag, attrs, classes, children });
const cta = (title: string, img: string, note = 'Free forever') => el('section', [
  el('h2', [title], {}, ['text-[24px]']),
  el('img', [], { src: img, alt: 'Pic' }, ['w-full']),
  el('p', [note], {}, ['mt-[8px]']),
  el('a', ['Start'], { href: '/start/' }, ['btn']),
  el('div', [el('span', ['A']), el('span', ['B'])]),
], {}, ['cta']);
const page = (route: string, ...content: OutNode[]) => ({ route, content: [el('main', content)] });

describe('extractComponents', () => {
  const out = extractComponents([
    page('/', el('h1', ['Home']), cta('Join us', '/a.png')),
    page('/about/', el('h1', ['About']), cta('Sign up today', '/b.png')),
    page('/contact/', el('p', ['Hi'])),
  ], new Set());

  it('a block repeated on pages is one component: what differs is a prop in the editor’s override shape', () => {
    expect(out.files['src/components/JoinUs.astro']).toBe([
      '---', 'interface Props {', '  h2Text?: string;', '  imgSrc?: string;', '}', '---',
      '<section class="cta">',
      '  <h2 class="text-[24px]">{Astro.props.h2Text ?? "Join us"}</h2>',
      '  <img alt="Pic" class="w-full" src={Astro.props.imgSrc ?? "/a.png"} />',
      '  <p class="mt-[8px]">Free forever</p>',
      '  <a href="/start/" class="btn">Start</a>',
      '  <div>',
      '    <span>A</span>',
      '    <span>B</span>',
      '  </div>',
      '</section>', '',
    ].join('\n'));
  });

  it('each place holds an instance passing only what differs there', () => {
    expect(out.contents[0][0]).toMatchObject({ tag: 'main', children: [{ tag: 'h1' }, { tag: 'JoinUs', expr: {} }] });
    expect((out.contents[1][0] as OutNode).children[1]).toMatchObject({ tag: 'JoinUs', expr: { h2Text: '"Sign up today"', imgSrc: '"/b.png"' } });
    expect(out.contents[2]).toEqual([el('main', [el('p', ['Hi'])])]);
    expect(out.imports).toEqual([['JoinUs'], ['JoinUs'], []]);
  });

  it('blocks whose text differs beside inline markup stay blocks: markup in an instance prop leaves the whole page untagged in the editor', () => {
    // Measured on wpbakery.com /awesome-testimonials/: `pHtml={"<span …>"}` made the editor's source tagger splice inside
    // the string; its parse gate then served the page untagged — not editable. Until the tagger carries markup in props.
    const block = (text: string) => el('div', [el('h3', ['Title']), el('p', [text, el('b', ['!'], {}, ['x'])]), el('span', ['a']), el('span', ['b']), el('span', ['c'])]);
    const made = extractComponents([{ route: '/', content: [el('main', [block('Hi')]), el('footer', ['f'])] },
      { route: '/b/', content: [el('main', [block('Bye')]), el('footer', ['f'])] }], new Set());
    expect(Object.keys(made.files).filter((f) => !f.includes('Footer'))).toEqual([]);
    expect(JSON.stringify(made.contents)).not.toContain('Html');
  });

  it('a block that is all a page has is the page, not a component; one of several is', () => {
    const solo = extractComponents([{ route: '/', content: [cta('Join us', '/a.png')] }, { route: '/b/', content: [cta('Join us', '/a.png')] }], new Set());
    expect(Object.keys(solo.files)).toEqual([]);
    const two = extractComponents([{ route: '/', content: [cta('Join us', '/a.png'), el('p', ['x'])] }, { route: '/b/', content: [el('p', ['y']), cta('Join us', '/a.png')] }], new Set());
    expect(Object.keys(two.files)).toEqual(['src/components/JoinUs.astro']);
  });

  it('a block whose text is only punctuation is named Block', () => {
    const dash = (t: string) => el('section', [el('p', ['—']), el('div', [el('span', [t]), el('span', ['b']), el('span', ['c']), el('span', ['d'])])]);
    expect(Object.keys(extractComponents([page('/', dash('a')), page('/b/', dash('a'))], new Set()).files)).toEqual(['src/components/Block.astro']);
  });

  it('a name that is taken gets a number', () => {
    const named = extractComponents([page('/', cta('Join us', '/a.png')), page('/b/', cta('Join us', '/a.png'))], new Set(['JoinUs']));
    expect(Object.keys(named.files)).toEqual(['src/components/JoinUs2.astro']);
    expect((named.contents[1][0] as OutNode).children[0]).toMatchObject({ tag: 'JoinUs2', expr: {} });
  });
});
