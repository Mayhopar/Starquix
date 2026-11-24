import { it, expect } from 'vitest';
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
  ['background-image', 'url("https://x.com/a_b.png")', "bg-[url('https://x.com/a\\_b.png')]"],
  ['transform', 'matrix(1, 0, 0, 1, 10, 0)', '[transform:matrix(1,0,0,1,10,0)]'],
])('%s: %s → %s', (prop, value, cls) => {
  expect(classFor(prop, value)).toBe(cls);
});
