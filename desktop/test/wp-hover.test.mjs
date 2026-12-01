import { describe, it, expect } from 'vitest';
import { hoverParts, twinRules } from '../src/wp-import/hover.mjs';

const ON = ':not(.sq-h0)'; // what `:hover` becomes in a twin rule: always true, the same specificity

describe('hoverParts: whose hover a selector waits for', () => {
  it('the part itself', () => {
    expect(hoverParts('a.btn:hover')).toEqual({ twin: `a.btn${ON}`, by: null });
    expect(hoverParts('.nav > li a:hover')).toEqual({ twin: `.nav > li a${ON}`, by: null });
  });
  it('an ancestor: the selector up to the hovered element', () => {
    expect(hoverParts('.menu li:hover > ul.sub')).toEqual({ twin: `.menu li${ON} > ul.sub`, by: `.menu li${ON}` });
    expect(hoverParts('.card:hover .title span')).toEqual({ twin: `.card${ON} .title span`, by: `.card${ON}` });
    expect(hoverParts('.a:hover .b:hover')).toEqual({ twin: `.a${ON} .b${ON}`, by: null }); // the innermost decides
  });
  it(':hover inside :is() / :where() belongs to the element that carries it; commas and brackets inside are not separators', () => {
    expect(hoverParts('.card:is(:hover, .on) [data-x="a b"]')).toEqual({ twin: `.card:is(${ON}, .on) [data-x="a b"]`, by: `.card:is(${ON}, .on)` });
  });
  it('not copied: a hovered sibling, a pseudo-element, no hover at all', () => {
    expect(hoverParts('a:hover + b')).toBeNull();
    expect(hoverParts('a:hover ~ b .c')).toBeNull();
    expect(hoverParts('a:hover::after')).toBeNull();
    expect(hoverParts('a.btn')).toBeNull();
  });
});

describe('twinRules: every :hover rule again, always on', () => {
  it('one twin per hovering selector of a rule, inside the rule’s own @media; the table says which parts to look at and for what', () => {
    const { css, table } = twinRules([
      { at: [], chain: ['a:hover, a:focus, .x:hover > i'], decls: 'color: red;', props: ['color'] },
      { at: ['@media (min-width: 768px)', '@supports (display: grid)'], chain: ['.card:hover .t'], decls: 'opacity: 1 !important;', props: ['opacity'] },
      { at: [], chain: ['a::before'], decls: 'color: blue;', props: ['color'] },
    ]);
    expect(css).toBe(`a${ON} { color: red; }\n.x${ON} > i { color: red; }\n`
      + `@media (min-width: 768px) { @supports (display: grid) { .card${ON} .t { opacity: 1 !important; } } }\n`);
    expect(table).toEqual([{ match: `a${ON}`, by: null, props: ['color'] }, { match: `.x${ON} > i`, by: `.x${ON}`, props: ['color'] },
      { match: `.card${ON} .t`, by: `.card${ON}`, props: ['opacity'] }]);
  });
  it('nested rules are written out flat: `&` is the parent, a selector without it is under the parent', () => {
    const { table } = twinRules([
      { at: [], chain: ['.btn, .link', '&:hover'], decls: 'color: red;', props: ['color'] },
      { at: [], chain: ['.card:hover', '.t'], decls: 'color: red;', props: ['color'] },
    ]);
    expect(table.map(t => [t.match, t.by])).toEqual([[`:is(.btn, .link)${ON}`, null], [`:is(.card${ON}) .t`, `:is(.card${ON})`]]);
  });
  it('no hover rule: nothing', () => {
    expect(twinRules([{ at: [], chain: ['a'], decls: 'color: red;', props: ['color'] }])).toEqual({ css: '', table: [] });
  });
});
