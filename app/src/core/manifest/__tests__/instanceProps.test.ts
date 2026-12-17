import { describe, expect, it } from 'vitest';
import { parseComponentManifest, propDefaults } from '../parseManifest';
import { classReadsProp, readTagProps } from '../instanceProps';

const BUTTON = `---
interface Props { buttonClass?: string;
  type?: 'main' | 'secondary' | 'stroke';
  size?: 's' | 'm' | 'l';
  wide?: boolean;
  label?: string;
}
const { type = 'main', size = 'm', wide = false } = Astro.props;
const types = { main: 'bg-black', secondary: 'bg-gray-100', stroke: 'border' };
const sizes = { s: 'h-8', m: 'h-10', l: 'h-12' };
const look = types[type];
---
<button class:list={['inline-flex size-4', look, sizes[size]]}>
  <span class="truncate">{Astro.props.label ?? "Button"}</span>
</button>
`;
const loc = (line: number, column: number) => ({ file: 'src/components/Button.astro', line, column });

it('hides the props the editor adds for hand edits', () => {
  expect(parseComponentManifest(BUTTON).props.map(p => p.name)).toEqual(['type', 'size', 'wide', 'label']);
});

it('reads defaults from the destructuring and from the ?? fallback', () => {
  expect(propDefaults(BUTTON)).toEqual({ type: 'main', size: 'm', wide: false, label: 'Button' });
});

describe('readTagProps', () => {
  const read = (tag: string) => readTagProps(tag, { file: 'src/pages/index.astro', line: 1, column: 1 });
  it('reads strings, numbers, booleans and a bare attribute', () => {
    expect(read(`<Button type="stroke" label={'Tom & "J"'} gap={24} wide open={false} />`).values)
      .toEqual({ type: 'stroke', label: 'Tom & "J"', gap: 24, wide: true, open: false });
  });
  it('reports props set by code, and a spread', () => {
    const r = read('<Button {...rest} type={kind} size="l" />');
    expect([...r.code]).toEqual(['type']);
    expect(r.spread).toBe(true);
    expect(r.values).toEqual({ size: 'l' });
  });
});

describe('classReadsProp', () => {
  it('follows the expression and a constant built from the prop', () => {
    expect(classReadsProp(BUTTON, loc(13, 1), 'size')).toBe(true);
    expect(classReadsProp(BUTTON, loc(13, 1), 'type')).toBe(true);
  });
  it('ignores an unrelated prop, a plain class and a class name spelled like the prop', () => {
    expect(classReadsProp(BUTTON, loc(13, 1), 'wide')).toBe(false);
    expect(classReadsProp(BUTTON, loc(14, 3), 'size')).toBe(false);
    expect(classReadsProp(`<b class={cond ? 'size-4' : ''}>x</b>`, loc(1, 1), 'size')).toBe(false);
  });
  it('still sees the prop once a hand edit wrapped the list', () => {
    const edited = BUTTON.replace("class:list={['inline-flex size-4', look, sizes[size]]}", "class:list={Astro.props.buttonClass ?? (['inline-flex size-4', look, sizes[size]])}");
    expect(classReadsProp(edited, loc(13, 1), 'size')).toBe(true);
  });
});

describe('source reader boundaries', () => {
  it('does not present a computed default as its literal prefix', () => {
    expect(propDefaults(`---
const { size = 'm' + suffix, wide = false || enabled, gap = 2 * scale, label: caption = 'Hello, world' } = Astro.props;
---
<span>{Astro.props.title ?? 'Title' + suffix}</span>`)).toEqual({ label: 'Hello, world' });
  });

  it('keeps same-line constant dependencies separate', () => {
    const source = `---
const { size, wide } = Astro.props;
const unrelated = 'fixed'; const look = sizes[size]; const chained = look;
---
<b class={unrelated} /><b class={chained} />`;
    expect(classReadsProp(source, loc(5, 1), 'size')).toBe(false);
    expect(classReadsProp(source, loc(5, 24), 'size')).toBe(true);
  });

  it('ignores comments when following dependencies', () => {
    expect(classReadsProp('<b class={/* size */ fixed} />', loc(1, 1), 'size')).toBe(false);
  });

  it('does not throw when class parsing cannot establish a dependency', () => {
    expect(classReadsProp('<b class={width / 2} />', loc(1, 1), 'size')).toBe(false);
  });

  it('uses the alias of a destructured prop', () => {
    const source = `---
const { size: buttonSize = 'm' } = Astro.props;
const look = sizes[buttonSize];
---
<b class={look} />`;
    expect(classReadsProp(source, loc(5, 1), 'size')).toBe(true);
  });
});

describe('lexical prop reads', () => {
  it('ignores template text but follows interpolated prop reads', () => {
    expect(classReadsProp('<b class={`border rounded`} />', loc(1, 1), 'border')).toBe(false);
    expect(classReadsProp('<b class={`border ${size}`} />', loc(1, 1), 'size')).toBe(true);
    expect(classReadsProp('<b class={`border ${`nested ${size}`}`} />', loc(1, 1), 'size')).toBe(true);
  });

  it('distinguishes object keys from shorthand, computed keys, and values', () => {
    expect(classReadsProp('<b class:list={{ wide: enabled }} />', loc(1, 1), 'wide')).toBe(false);
    expect(classReadsProp('<b class:list={{ wide }} />', loc(1, 1), 'wide')).toBe(true);
    expect(classReadsProp('<b class:list={{ [wide]: enabled }} />', loc(1, 1), 'wide')).toBe(true);
    expect(classReadsProp('<b class:list={{ active: wide }} />', loc(1, 1), 'wide')).toBe(true);
    expect(classReadsProp('<b class={active ? wide : narrow} />', loc(1, 1), 'wide')).toBe(true);
  });

  it('distinguishes prop reads from unrelated member names', () => {
    expect(classReadsProp('<b class={theme.wide} />', loc(1, 1), 'wide')).toBe(false);
    expect(classReadsProp('<b class={Astro.props.wide} />', loc(1, 1), 'wide')).toBe(true);
  });

  it('ignores commented defaults while preserving strings containing comment delimiters', () => {
    expect(propDefaults(`---
// const { size = 'wrong' } = Astro.props;
/* const { wide = true } = Astro.props; */
const { size = 'm', url = 'https://example.test', label = '/* hello */' } = Astro.props;
---
{/* Astro.props.title ?? 'wrong'; */}
<!-- {Astro.props.subtitle ?? 'wrong'} -->
{Astro.props.title ?? 'Title'}`)).toEqual({ size: 'm', url: 'https://example.test', label: '/* hello */', title: 'Title' });
  });
});

it('follows spread operands in a class list', () => {
  const source = `---
const { size = 'm' } = Astro.props;
const classes = sizes[size];
---
<b class:list={[...classes, 'flex']} />`;
  expect(classReadsProp(source, loc(5, 1), 'size')).toBe(true);
});
