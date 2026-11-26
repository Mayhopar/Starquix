import { describe, it, expect } from 'vitest';
import { proseRules, proseCss, toMdx } from '../mdx';
import { classFor } from '../classes';
import type { OutNode } from '../decode';

const el = (tag: string, classes: string[], children: Array<OutNode | string> = [], attrs: Record<string, string> = {}): OutNode =>
  ({ tag, attrs, classes, children });
const P = ['mt-[16px]', 'text-[15px]'];
const A = ['text-[blue]', 'no-underline'];
const bodies = [
  [el('p', P, ['Hello ', el('a', A, ['world'], { href: '/w/' }), ' and ', el('strong', ['font-[700]'], ['bold']), '.']),
    el('h2', ['text-[24px]'], ['Section']),
    el('ul', ['pl-[20px]'], [el('li', [], ['one']), el('li', [], ['two {x}'])]),
    el('pre', ['p-[8px]'], [el('code', ['[font-family:mono]'], ['a *b*\n  c'])])],
  [el('p', P, ['Second *post*']), el('p', ['mt-[0px]'], ['odd one']), el('div', ['grid'], [el('img', ['w-full'], [], { src: '/i.png', alt: 'I' })])],
];
const rules = proseRules(bodies);

describe('prose', () => {
  it('raw markup inside a block (an inline SVG in a paragraph) is never read back as an empty element, whatever its tag', () => {
    const raw = (tag: string): OutNode => ({ tag, attrs: {}, classes: [], children: [], raw: '<path d="M0"/>' });
    for (const tag of ['#raw', 'i']) {
      const svg = el('svg', ['w-[16px]'], [raw(tag)], { viewBox: '0 0 1 1' });
      expect(toMdx([el('p', P, ['Icon ', svg])], rules)).toContain('<path d=\\"M0\\"/>');
    }
  });

  it('every block is checked by parsing it back: Markdown, else JSX, else exact HTML — never a different element', () => {
    const tricky = [
      el('p', P, ['3. not a list, *not* emphasis, <tag>, {x}, www.example.com and a_b_c']),
      el('p', P, [el('strong', ['font-[700]'], ['a']), el('strong', ['font-[700]'], [el('em', [], ['b'])]), el('strong', ['font-[700]'], [':']), ' c']),
      el('h2', ['text-[24px]'], ['  spaced  ']),
      el('pre', ['odd'], ['- a\n- b']),
    ];
    const out = toMdx(tricky, rules);
    for (const block of out.trim().split('\n\n')) expect(block.length).toBeGreaterThan(0);
    expect(out).not.toContain('Fragment'); // all of these have a Markdown or JSX form
    expect(out).toContain('<pre class="odd">');
  });

  it('each element’s look is its most common class list', () => {
    expect(rules.get('p')).toEqual(P);
    expect(rules.get('a')).toEqual(A);
  });

  it('the body is Markdown where elements look like their rule, JSX with their classes where not', () => {
    expect(toMdx(bodies[0], rules)).toBe([
      'Hello [world](/w/) and **bold**.',
      '## Section',
      '- one\n- two \\{x}',
      '```\na *b*\n  c\n```',
    ].join('\n\n') + '\n');
    expect(toMdx(bodies[1], rules)).toBe([
      'Second \\*post\\*',
      '<p class="mt-[0px]">odd one</p>',
      '<div class="grid"><img class="w-full" src="/i.png" alt="I" /></div>',
    ].join('\n\n') + '\n');
  });

  it('adjacent alike inline elements merge; touching emphasis is kept only because it parses back right', () => {
    const s = (c: Array<OutNode | string>) => el('strong', ['font-[700]'], c);
    const li = el('ul', ['pl-[20px]'], [el('li', [], [s(['Not ']), s([el('em', [], ['rich'])]), s([':']), ' text'])]);
    expect(toMdx([li], rules)).toBe('- **Not *rich*:** text\n');
    const touch = el('p', P, [el('strong', ['font-[700]'], ['a']), el('em', [], ['b'])]);
    expect(toMdx([touch], rules)).toBe('**a***b*\n'); // the parser reads it back as <strong>a</strong><em>b</em>
  });

  it('JSX keeps multi-line text as an expression, so the block stays one line and Markdown never reads it', () => {
    expect(toMdx([el('pre', ['odd'], ['- a\n- b'])], rules)).toBe('<pre class="odd">{"- a\\n- b"}</pre>\n');
  });

  it('a value Tailwind can’t carry (a raw class) is its own declaration in the rule, never @apply', () => {
    const raw = classFor('font-family', `"A B", 'C'`);
    const css = proseCss('wp-prose-posts', new Map([['p', ['mt-[16px]', raw, `${raw}-md`]]]));
    expect(css).toContain(':where(.wp-prose-posts) :where(p):not([class]) { @apply mt-[16px]; }');
    expect(css).toContain(`:where(.wp-prose-posts) :where(p):not([class]) { font-family: "A B", 'C'; }`);
    expect(css).toContain(`@media (min-width: 768px) { :where(.wp-prose-posts) :where(p):not([class]) { font-family: "A B", 'C'; } }`);
    expect(css).not.toContain('@apply wpx-');
  });

  it('the rules become CSS for Markdown elements only (an element with a class keeps its own look)', () => {
    const css = proseCss('wp-prose-posts', rules);
    expect(css).toContain(':where(.wp-prose-posts) :where(p):not([class]) { @apply mt-[16px] text-[15px]; }');
    expect(css).toContain(':where(.wp-prose-posts) :where(pre > code):not([class])');
  });
});
