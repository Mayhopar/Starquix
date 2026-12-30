/**
 * task-207 Task 1. Cases are the A-rows of
 * docs/plans/2026-08-11-task-207-variant-system-design.md.
 */
import { describe, it, expect } from 'vitest';
import { parseComponentManifest, manifestFromFrontmatter, manifestForComponent } from '../parseManifest';
import type { Manifest } from '../types';

const fm = (body: string) => `---\n${body}\n---\n<div />`;

/** The user's REAL untyped component (fixtures/local-astro-project). */
const DOUBLE_IMAGE = fm(
  `import { resolveAsset } from './resolveAsset';\n` +
  `const { src1, src2, alt1 = '', alt2 = '', caption = '', customClass = '' } = Astro.props;`,
);

const CREDIT = fm(`const { role, name } = Astro.props;`);

const MEDIA = fm(
  `interface Props {\n` +
  `  /** @media */\n` +
  `  items?: (string | null)[];\n` +
  `  class?: string;\n` +
  `  /** @unit px */\n` +
  `  gap?: number;\n` +
  `}\n` +
  `const { items = [null], class: cls = 'col-span-8', gap } = Astro.props;`,
);

const byName = (src: string, name: string) =>
  parseComponentManifest(src).props.find(p => p.name === name);

describe('tier 1 — untyped destructuring (the common case, F1)', () => {
  it('src1/src2 read as media slots by NAME', () => {
    expect(byName(DOUBLE_IMAGE, 'src1')?.control).toEqual({ kind: 'slot' });
    expect(byName(DOUBLE_IMAGE, 'src2')?.control).toEqual({ kind: 'slot' });
  });

  it('everything else is a text field, defaults captured', () => {
    expect(byName(DOUBLE_IMAGE, 'caption')).toEqual({
      name: 'caption', label: 'Caption', control: { kind: 'text' }, default: '',
    });
  });

  it('class-ish props are hidden (A13) — they would poison class writes', () => {
    expect(byName(DOUBLE_IMAGE, 'customClass')).toBeUndefined();
  });

  it('a component with no media props still yields a manifest', () => {
    expect(parseComponentManifest(CREDIT).props.map(p => p.name)).toEqual(['role', 'name']);
  });
});

describe('tier 2 — typed Props wins over the destructuring (A3)', () => {
  it('@media on an array prop → growable slots', () => {
    expect(byName(MEDIA, 'items')?.control).toEqual({ kind: 'slots' });
  });

  it('number + @unit px → numeric knob', () => {
    expect(byName(MEDIA, 'gap')?.control).toEqual({ kind: 'number', unit: 'px' });
  });

  it('class is hidden even when declared in Props', () => {
    expect(byName(MEDIA, 'class')).toBeUndefined();
  });

  it('a string-literal union → enum (A8 threshold not reached)', () => {
    const src = fm(`interface Props {\n  align?: 'left' | 'center' | 'right';\n}`);
    expect(byName(src, 'align')?.control).toEqual({
      kind: 'enum', values: ['left', 'center', 'right'],
    });
  });

  it('a numeric union → enum with numbers, not strings (A9)', () => {
    const src = fm(`interface Props {\n  cols?: 1 | 2 | 3;\n}`);
    expect(byName(src, 'cols')?.control).toEqual({ kind: 'enum', values: [1, 2, 3] });
  });

  it('boolean → toggle', () => {
    expect(byName(fm(`interface Props {\n  wide?: boolean;\n}`), 'wide')?.control)
      .toEqual({ kind: 'boolean' });
  });

  it('string | null is a text field, not an enum (A7)', () => {
    expect(byName(fm(`interface Props {\n  cap?: string | null;\n}`), 'cap')?.control)
      .toEqual({ kind: 'text' });
  });

  it('an object/nested type is OMITTED, never a text field (A6)', () => {
    const src = fm(`interface Props {\n  post?: CollectionEntry<'works'>;\n}`);
    expect(byName(src, 'post')).toBeUndefined();
  });

  it('type Props = {…} alias form parses too', () => {
    const src = fm(`type Props = {\n  /** @media */\n  src?: string;\n};`);
    expect(byName(src, 'src')?.control).toEqual({ kind: 'slot' });
  });
});

describe('Props on one line', () => {
  it.each(['interface Props', 'type Props ='])('%s: every property with its own control', (head) => {
    const src = fm(`${head} { label?: string; count?: number, size?: 'S' | 'M'; class?: string }\nconst { label = 'Buy', size = 'S' } = Astro.props;\nfunction later() {\n}`);
    expect(parseComponentManifest(src).props.map(p => [p.name, p.control.kind])).toEqual([['label', 'text'], ['count', 'number'], ['size', 'enum']]);
  });

  it('one property, and one only the markup reads', () => {
    expect(byName(`---\ninterface Props { note?: string }\n---\n<p>{Astro.props.note ?? "Hi"}</p>`, 'note')?.control).toEqual({ kind: 'text' });
  });

  it('an object in it is no option, nor what stands inside the object', () => {
    expect(parseComponentManifest(fm(`interface Props { post: { title: string }; size?: 'S' | 'M' }\nconst { post, size = 'S' } = Astro.props;`)).props.map(p => [p.name, p.control.kind]))
      .toEqual([['size', 'enum']]);
  });
});

describe('Props added to another type', () => {
  it.each([
    ['interface, over several lines', "interface Props extends HTMLAttributes<'a'> {\n  size?: 'S' | 'L';\n  wide?: boolean;\n  label?: string;\n  items?: string[];\n}"],
    ['interface, on one line', "interface Props extends Omit<Base, 'x'>, Other { size?: 'S' | 'L'; wide?: boolean; label?: string; items?: string[] }"],
    ['type', "type Props = HTMLAttributes<'a'> & {\n  size?: 'S' | 'L';\n  wide?: boolean;\n  label?: string;\n  items?: string[];\n};"],
  ])('%s: its own properties with their control, those of the other type as before', (_, types) => {
    const { props } = manifestFromFrontmatter(`${types}\nconst { href = '/', size = 'S', wide, items, class: cls, ...rest } = Astro.props;`);
    expect(props.map(p => [p.name, p.control.kind])).toEqual([['size', 'enum'], ['wide', 'boolean'], ['label', 'text'], ['href', 'text'], ['items', 'text']]);
  });

  const kinds = (types: string, taken: string) => Object.fromEntries(manifestFromFrontmatter(`${types}\nconst { ${taken} } = Astro.props;`).props
    .map(p => [p.name, p.unsure ? `${p.control.kind}?` : p.control.kind]));

  it.each([
    ['type, the object further in', "type Props = HTMLAttributes<'a'> &\n  VariantProps<typeof button> & {\n    size?: 'S' | 'L';\n    label?: string;\n  };"],
    ['interface, the brace not at the margin', "  interface Props\n    extends Base {\n    size?: 'S' | 'L';\n    label?: string;\n  }"],
    ['a long list on lines of its own', "interface Props extends Base {\n  size?:\n    | 'S'\n    | 'L';\n  label?: string;\n}"],
    ['Windows line endings', "type Props = Base & {\r\n    size?:\r\n      | 'S'\r\n      | 'L';\r\n    label?: string;\r\n  };"],
  ])('%s', (_, types) => expect(kinds(types, "size = 'S', label = 'Buy'")).toEqual({ size: 'enum', label: 'text' }));

  it('a type with no control of its own keeps a text field; one that may be a choice list says so', () => {
    expect(kinds("type Variant = 'a' | 'b';\ninterface Props extends Base { variant?: Variant; width?: number | string; label?: string }",
      "variant = 'a', width = 16, label = 'Buy', intent = 'x', ...rest")).toEqual({ label: 'text', variant: 'text?', width: 'text', intent: 'text?' });
  });

  it('the same when nothing has a control, or the type stands elsewhere', () => {
    expect(kinds('interface Props { variant?: Variant; width?: number | string }', "variant = 'a', width = 16")).toEqual({ variant: 'text?', width: 'text' });
    expect(kinds('type Props = VariantProps<typeof button>;', "size = 'S'")).toEqual({ size: 'text?' });
  });

  it.each([
    ['a remark', "size?: 'S' | 'L'; // how big, 'L' is new", 'label?: string; // the text'],
    ['a remark in stars', "size?: 'S' | 'L'; /* how big; { */", 'label?: string /** the text */;'],
    ['a remark and no sign', "size?: 'S' | 'L' // how big", 'label?: string // the text'],
    ['a comma', "size?: 'S' | 'L',", 'label?: string,'],
    ['a comma and a remark', "size?: 'S' | 'L', // how big", 'label?: string, // the text'],
    ['a remark per choice', "size?:\n    | 'S' // small\n    | 'L'; // large", 'label?: string;'],
    ['another property on its line', "size?: 'S' | 'L'; wide?: boolean[]; // both", 'label?: string;'],
    ['a remark before it', "/** how big */ size?: 'S' | 'L';", '/* the text */ label?: string;'],
  ])('%s beside a property does not hide its type', (_, size, label) => {
    for (const head of ['interface Props {', "interface Props extends HTMLAttributes<'a'> {", 'type Props = Base & {']) for (const end of ['\n', '\r\n'])
      expect(kinds(`${head}\n  ${size}\n  ${label}\n}`.replace(/\n/g, end), "size = 'S', label = 'Buy'")).toEqual({ size: 'enum', label: 'text' });
  });

  it('two strokes inside quotes are no remark, and a remark on one line hides nothing after it', () => {
    const { props } = manifestFromFrontmatter("interface Props {\n  base?: 'http://a.b' | '/*c*/'; // where\n}");
    expect(props[0].control).toEqual({ kind: 'enum', values: ['http://a.b', '/*c*/'] });
    expect(kinds('interface Props { label?: string /* a, b; c */; count?: number }', "label = 'Buy'")).toEqual({ label: 'text', count: 'number' });
  });

  it('what stands inside an object over several lines is no property', () => {
    expect(kinds('interface Props extends Base {\n  cta?: {\n    link: { href: string };\n    text: string;\n  };\n  label?: string;\n}', "label = 'Buy'")).toEqual({ label: 'text' });
  });

  it('a type of another name before it, and a remark that names it, are not it', () => {
    const { props } = manifestFromFrontmatter("// see interface Props\nconst look = { a: string };\ntype Props = Base\nconst { size = 'S' } = Astro.props;");
    expect(props.map(p => [p.name, p.control.kind])).toEqual([['size', 'text']]);
  });
});

describe('annotations degrade, never throw (D3)', () => {
  it('an unknown/typo tag is ignored; the type still resolves (A10)', () => {
    const src = fm(`interface Props {\n  /** @varaint a|b */\n  gap?: number;\n}`);
    expect(byName(src, 'gap')?.control).toEqual({ kind: 'number', unit: 'px' });
  });

  it('@label overrides the humanized name', () => {
    const src = fm(`interface Props {\n  /** @label Corner radius */\n  radius?: number;\n}`);
    expect(byName(src, 'radius')?.label).toBe('Corner radius');
  });

  it('@min/@max/@step ride the numeric control', () => {
    const src = fm(`interface Props {\n  /** @min 0 @max 64 @step 4 */\n  gap?: number;\n}`);
    expect(byName(src, 'gap')?.control).toEqual({
      kind: 'number', unit: 'px', min: 0, max: 64, step: 4,
    });
  });

  it('@hidden removes an otherwise-editable prop', () => {
    const src = fm(`interface Props {\n  /** @hidden */\n  slug?: string;\n}`);
    expect(byName(src, 'slug')).toBeUndefined();
  });
});

describe('degradation (A14–A16)', () => {
  it('no frontmatter at all → empty manifest', () => {
    expect(parseComponentManifest('<div>hi</div>')).toEqual({ props: [] });
  });

  it('empty string → empty manifest', () => {
    expect(parseComponentManifest('')).toEqual({ props: [] });
  });

  it('a data-* index signature never becomes a prop', () => {
    const src = fm('interface Props {\n  [key: `data-${string}`]: string | undefined;\n}');
    expect(parseComponentManifest(src).props).toEqual([]);
  });

  it('only the FIRST frontmatter fence is scanned (A16)', () => {
    const src = `---\nconst { a } = Astro.props;\n---\n<p>---\nconst { b } = Astro.props;\n---</p>`;
    expect(parseComponentManifest(src).props.map(p => p.name)).toEqual(['a']);
  });
});

/**
 * task-207 Task 7 / D11: the scan payload already carries each local
 * component's frontmatter BODY (component-discovery's extractFrontmatter,
 * confirmed at runtime against /__sq/local/scan-components) — no new
 * endpoint and no fence re-wrapping at the call site.
 */
describe('manifestForComponent (scan payload → manifest)', () => {
  const MEDIA_FM = `interface Props {\n  /** @media */\n  items?: (string | null)[];\n  /** @unit px */\n  gap?: number;\n}`;
  const FALLBACK: Manifest = { props: [{ name: 'x', label: 'X', control: { kind: 'text' } }] };
  const scan = [{ path: 'src/components/sq/Media.astro', frontmatter: MEDIA_FM }];

  it('parses the scanned frontmatter when the component is there', () => {
    expect(manifestForComponent(scan, 'src/components/sq/Media.astro').props.map(p => p.name))
      .toEqual(['items', 'gap']);
  });

  it('falls back when the component is absent (WC has no local scan)', () => {
    expect(manifestForComponent(scan, 'src/components/sq/Nope.astro', FALLBACK)).toEqual(FALLBACK);
  });

  it('falls back when the scanned frontmatter yields no props', () => {
    const empty = [{ path: 'a.astro', frontmatter: 'const x = 1;' }];
    expect(manifestForComponent(empty, 'a.astro', FALLBACK)).toEqual(FALLBACK);
  });

  it('with no fallback, an absent component is an empty manifest, never a throw', () => {
    expect(manifestForComponent([], 'nope.astro')).toEqual({ props: [] });
  });

  it('manifestFromFrontmatter and parseComponentManifest agree', () => {
    expect(manifestFromFrontmatter(MEDIA_FM)).toEqual(parseComponentManifest(`---\n${MEDIA_FM}\n---\n<div />`));
  });
});

/** Changing a layer's text or image on one instance makes a property for it (utils/propOverrides.ts). It is reset per layer, so it is no option. */
describe('properties made for a layer', () => {
  const names = (source: string) => parseComponentManifest(source).props.map(p => p.name);
  const typed = (props: string, template: string, code = '') => `---\n${code}interface Props { ${props}\n  size?: 'S' | 'L';\n}\n---\n${template}\n`;

  it('the text of its element, and the source and description of an image', () => {
    expect(names(typed('h2Text?: string;', '<h2>{Astro.props.h2Text ?? "Hi"}</h2>'))).toEqual(['size']);
    expect(names(typed('imgSrc?: string;\n  imgAlt?: string;', '<img class="a" src={Astro.props.imgSrc ?? "/a.jpg"} alt={Astro.props.imgAlt ?? "A"} />'))).toEqual(['size']);
    expect(names(typed('h2Text2?: string;', '<h2 class="[&>b]:p-1">\n  {Astro.props.h2Text2 ?? "Don\'t"}\n</h2>'))).toEqual(['size']);
  });

  it('handed on to a component inside, with or without a value of its own', () => {
    const code = "import Card from './Card.astro';\n";
    expect(names(typed('cardH2Text?: string;', '<Card h2Text={Astro.props.cardH2Text} />', code))).toEqual(['size']);
    expect(names(typed('cardH2Text2?: string;', '<div><Card h2Text={Astro.props.cardH2Text2 ?? "Hi"} /></div>', code))).toEqual(['size']);
    expect(names(typed('cardImgSrc?: string;', '<Card imgSrc={Astro.props.cardImgSrc} />', code))).toEqual(['size']);
  });

  it('with Windows line endings, beside an attribute of the same name, and taken out of a spread', () => {
    const source = typed('h2Text?: string;', '<div {...rest}>\n  <h2>{Astro.props.h2Text ?? "Hi"}</h2>\n  <Card h2Text="Other" />\n</div>', 'const { h2Text, ...rest } = Astro.props;\n');
    expect(names(source)).toEqual(['size']);
    expect(names(source.replace(/\n/g, '\r\n'))).toEqual(['size']);
  });

  it('keeps what a person wrote as an option', () => {
    const kept = (name: string, template: string, code = '') => expect(names(typed(`${name}?: string;`, template, code))).toEqual([name, 'size']);
    kept('buttonText', '<button>{buttonText}</button>', "const { buttonText = 'Buy' } = Astro.props;\n");
    kept('buttonText', '<button>{buttonText}</button>', 'const { buttonText, ...rest } = Astro.props;\n');
    kept('note', '<p>{Astro.props.note ?? "A note"}</p>');
    kept('h2Text', '<p>{Astro.props.h2Text ?? "Hi"}</p>');
    kept('h2Text', '<h2 title={Astro.props.h2Text}>{Astro.props.h2Text ?? "Hi"}</h2>');
    kept('h2Text', '<h2>{Astro.props.h2Text}</h2>');
    kept('buttonText', '<Button text={Astro.props.buttonText ?? "Go"} />');
    kept('h2Text', '<h2>{Astro.props.h2Text ?? "Hi"}</h2>', 'const slug = Astro.props.h2Text;\n');
  });
});
