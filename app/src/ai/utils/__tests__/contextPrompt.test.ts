import { expect, it } from 'vitest';
import { withContextElements, withWhere } from '../contextPrompt';

it('puts the selected elements ahead of the prompt, in the format the built-in agent always sent', () => {
  const el = { key: 'src/pages/index.astro:4:2', elementId: 'e', tagName: 'h1', displayLabel: 'h1', classes: 'text-xl', html: '<h1>Hi</h1>' };
  expect(withContextElements('Make it red', [el, { ...el, key: '' }])).toBe(
    '## Context Elements\nUse the sourceKey value below when calling update_element_by_key.\n'
    + '- sourceKey: "src/pages/index.astro:4:2" | tag: <h1>\n  classes: "text-xl"\n  html:\n<h1>Hi</h1>\n\nMake it red');
  expect(withContextElements('Hi', [])).toBe('Hi');
});

it('puts the where-you-are line ahead of the prompt, naming the page and its href', () => {
  expect(withWhere('Hi', { page: { name: 'Home', href: '/' }, breakpoint: 'md', width: 768 }))
    .toBe('## Where you are\nStarquix, page Home (/), canvas width md (768px).\n\nHi');
});

it('omits the page when none is active, but still names the breakpoint and width', () => {
  expect(withWhere('Hi', { page: null, breakpoint: 'base', width: 375 }))
    .toBe('## Where you are\nStarquix, canvas width base (375px).\n\nHi');
});
