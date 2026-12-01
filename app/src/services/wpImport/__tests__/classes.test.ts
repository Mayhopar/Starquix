import { describe, it, expect } from 'vitest';
import { classFor } from '../classes';

it.each([
  ['padding-top', '37px', 'pt-[37px]'],
  ['margin-top', '-10px', 'mt-[-10px]'],
  ['display', 'none', 'hidden'],
  ['flex-direction', 'column', 'flex-col'],
  ['color', 'rgb(34, 34, 34)', 'text-[rgb(34,34,34)]'],
  ['font-size', '48px', 'text-[48px]'],
  ['font-family', '"Open Sans", sans-serif', "[font-family:'Open_Sans',sans-serif]"],
  ['line-height', 'normal', '[line-height:normal]'],
  ['box-shadow', 'rgba(0, 0, 0, 0.1) 0px 2px 4px 0px', 'shadow-[rgba(0,0,0,0.1)_0px_2px_4px_0px]'],
  ['border-top-style', 'solid', '[border-top-style:solid]'],
  ['background-image', 'url("https://x.com/a_b.png")', "bg-[url('https://x.com/a_b.png')]"], // Tailwind reads url(…) raw
  ['transform', 'matrix(1, 0, 0, 1, 10, 0)', '[transform:matrix(1,0,0,1,10,0)]'],
  ['font-variant-numeric', 'tabular-nums', 'tabular-nums'],
  ['backdrop-filter', 'blur(12px)', '[backdrop-filter:blur(12px)]'],
  ['grid-template-rows', 'repeat(2, minmax(0px, 1fr))', 'grid-rows-[repeat(2,minmax(0px,1fr))]'],
  ['width', '100%', 'w-full'],
  ['width', '40%', 'w-[40%]'],
  ['height', '64px', 'h-[64px]'],
  ['margin-left', 'auto', 'ml-auto'],
  ['min-height', '100vh', 'min-h-screen'],
  ['grid-template-columns', 'repeat(3, minmax(0px, 1fr))', 'grid-cols-[repeat(3,minmax(0px,1fr))]'],
])('%s: %s → %s', (prop, value, cls) => {
  expect(classFor(prop, value)).toBe(cls);
});

import { edgeClasses, rawCss, rawDecl } from '../classes';

it('a value Tailwind can’t carry (spaces inside url(), both quote kinds) becomes a generated class with plain CSS', () => {
  const svg = `url("data:image/svg+xml;utf8,<svg viewBox='0 0 16 16'/>")`;
  const cls = classFor('mask-image', svg);
  expect(cls).toMatch(/^wpx-[0-9a-f]{8}$/);
  expect(rawDecl(cls)).toEqual({ prop: 'mask-image', value: svg });
  expect(rawCss([cls, `${cls}-md`])).toBe(`.${cls} { mask-image: ${svg}; }\n@media (min-width: 768px) { .${cls}-md { mask-image: ${svg}; } }\n`);
  expect(classFor('padding-top', '37px')).toBe('pt-[37px]');
});

describe('edgeClasses', () => {
  const raw = classFor('font-family', `"A B", 'C'`); // a value Tailwind can't carry: a raw wpx class
  const edge = { at: 'last' as const, on: 'a b-[0px]', normal: `a b-[1px] md:c ${raw}-md` };
  it('says a first/last look the way the site’s CSS does: shared, not-last, last', () => {
    expect(edgeClasses(edge)).toEqual(['a', '[&:not(:last-child)]:b-[1px]', 'md:[&:not(:last-child)]:c', `${raw}-md-notlast`, 'last:b-[0px]']);
  });
  it('through the editor’s card wrapper in a Blog list', () => {
    expect(edgeClasses(edge, true)).toEqual(['a', '[[data-sq-post-slug]:not(:last-child)>&]:b-[1px]',
      'md:[[data-sq-post-slug]:not(:last-child)>&]:c', `${raw}-md-wnotlast`, '[[data-sq-post-slug]:last-child>&]:b-[0px]']);
  });
  it('a raw class carries its variant into its CSS', () => {
    expect(rawCss([`${raw}-md-notlast`, `${raw}-wlast`])).toBe(
      `.${raw}-wlast { font-family: "A B", 'C'; }\n`.replace(`.${raw}-wlast`, `[data-sq-post-slug]:last-child > .${raw}-wlast`)
      + `@media (min-width: 768px) { .${raw}-md-notlast:not(:last-child) { font-family: "A B", 'C'; } }\n`);
  });
});
