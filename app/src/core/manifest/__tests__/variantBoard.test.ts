/**
 * Slice 1 — read-only variant board: axis extraction + configuration
 * enumeration. Reuses parseManifest (app/src/core/manifest/parseManifest.ts)
 * to produce the Manifest, then the shared preview-template module
 * (sq-variant-board.js) to derive finite axes and enumerate every
 * configuration. The same module drives SqComponentView.astro, so the parity
 * cases below pin the two entry points (manifest vs source) to one result.
 */
import { describe, it, expect } from 'vitest';
import { parseComponentManifest } from '../parseManifest';
import {
  finiteAxes,
  finiteAxesFromSource,
  enumerateConfigurations,
  boardLayout,
  formatValue,
  boardSkipReason,
} from '../../../../../preview-template/src/plugins/sq-variant-board.js';

const fm = (body: string) => `---\n${body}\n---\n<div />`;

/** The slice demo: Type (3) × Size (3) × Icon (3) × Wide (2) = 54 variants. */
const BUTTON = fm(
  `interface Props {\n` +
  `  type?: 'primary' | 'secondary' | 'stroke';\n` +
  `  size?: 's' | 'm' | 'l';\n` +
  `  icon?: 'Left' | 'Right' | 'None';\n` +
  `  wide?: boolean;\n` +
  `  label?: string;\n` +
  `}`,
);

const axesOf = (src: string) => finiteAxes(parseComponentManifest(src));

describe('axis extraction', () => {
  it('counts the demo Button as 4 finite axes in declaration order', () => {
    const axes = axesOf(BUTTON);
    expect(axes.map(a => a.name)).toEqual(['type', 'size', 'icon', 'wide']);
    expect(axes[0].values).toEqual(['primary', 'secondary', 'stroke']);
    expect(axes[1].values).toEqual(['s', 'm', 'l']);
    expect(axes[2].values).toEqual(['Left', 'Right', 'None']);
    expect(axes[3].values).toEqual([false, true]);
  });

  it('booleans are a [false, true] axis', () => {
    const axes = axesOf(fm(`interface Props {\n  wide?: boolean;\n}`));
    expect(axes).toEqual([{ name: 'wide', label: 'Wide', values: [false, true] }]);
  });

  it('numeric literal unions are an axis with numeric values', () => {
    const axes = axesOf(fm(`interface Props {\n  gap?: 1 | 2 | 3;\n}`));
    expect(axes).toEqual([{ name: 'gap', label: 'Gap', values: [1, 2, 3] }]);
  });

  it('a literal default does not remove a value from its axis', () => {
    const src = fm(
      `interface Props {\n  size?: 's' | 'm' | 'l';\n  wide?: boolean;\n}\n` +
      `const { size = 'm', wide = false } = Astro.props;`,
    );
    const axes = axesOf(src);
    expect(axes.map(a => a.name)).toEqual(['size', 'wide']);
    expect(axes[0].values).toEqual(['s', 'm', 'l']); // 'm' still present
    expect(axes[1].values).toEqual([false, true]);   // false still present
  });

  it('hidden props, free strings and free numbers are not axes', () => {
    const axes = axesOf(fm(
      `interface Props {\n` +
      `  label?: string;\n` +
      `  count?: number;\n` +
      `  class?: string;\n` +
      `  buttonClass?: string;\n` +
      `}`,
    ));
    expect(axes).toEqual([]);
  });

  it('a component with zero finite axes has an empty board', () => {
    const src = fm(`interface Props {\n  title?: string;\n}`);
    expect(axesOf(src)).toEqual([]);
    expect(enumerateConfigurations([])).toEqual([{}]);
  });
});

describe('configuration enumeration', () => {
  it('enumerates the demo Button as 54 configurations', () => {
    const configs = enumerateConfigurations(axesOf(BUTTON));
    expect(configs).toHaveLength(54);
    // Last axis (wide) varies fastest; the first stays fixed across the first two.
    expect(configs[0]).toEqual({ type: 'primary', size: 's', icon: 'Left', wide: false });
    expect(configs[1]).toEqual({ type: 'primary', size: 's', icon: 'Left', wide: true });
    expect(configs[53]).toEqual({ type: 'stroke', size: 'l', icon: 'None', wide: true });
  });

  it('board layout: first axis columns, second rows, rest sections', () => {
    const axes = axesOf(BUTTON);
    const layout = boardLayout(axes);
    expect(layout.count).toBe(54);
    expect(layout.columns?.name).toBe('type');
    expect(layout.rows?.name).toBe('size');
    expect(layout.sections.map(a => a.name)).toEqual(['icon', 'wide']);
  });
});

describe('boardSkipReason (components that keep their single view)', () => {
  const FILE = 'src/components/Button.astro';

  it('the demo Button opens as a board', () => {
    expect(boardSkipReason(BUTTON, FILE)).toBeNull();
  });

  it('layouts and page routes keep their view', () => {
    expect(boardSkipReason(BUTTON, 'src/layouts/Base.astro')).toBe('layout');
    expect(boardSkipReason(BUTTON, 'src/pages/blog/[slug].astro')).toBe('layout');
  });

  it('system components keep their view', () => {
    expect(boardSkipReason(BUTTON, 'src/components/sq/Media.astro')).toBe('system');
    expect(boardSkipReason(BUTTON, 'src/components/SqStubContent.astro')).toBe('system');
  });

  it('slot components keep their view', () => {
    expect(boardSkipReason(fm(`interface Props {\n  wide?: boolean;\n}`) + '\n<div><slot /></div>', FILE)).toBe('slot');
    expect(boardSkipReason(fm(`interface Props {\n  wide?: boolean;\n}`) + '\n<div><slot name="footer" /></div>', FILE)).toBe('slot');
  });

  it('blog cards (collection entry props) keep their view', () => {
    const card = fm(`interface Props {\n  post: CollectionEntry<'blog'>;\n  wide?: boolean;\n}`);
    expect(boardSkipReason(card, 'src/components/BlogCard.astro')).toBe('collection');
  });
});

describe('formatValue (editor scenery)', () => {
  it('booleans read On/Off, everything else stringifies', () => {
    expect(formatValue(true)).toBe('On');
    expect(formatValue(false)).toBe('Off');
    expect(formatValue('Left')).toBe('Left');
    expect(formatValue(2)).toBe('2');
  });
});

describe('parity: source parser agrees with the manifest parser', () => {
  const cases: Array<[string, string]> = [
    ['demo Button', BUTTON],
    ['numeric union', fm(`interface Props {\n  gap?: 1 | 2 | 3;\n}`)],
    ['zero axes', fm(`interface Props {\n  title?: string;\n}`)],
    ['hidden class prop', fm(`interface Props {\n  class?: string;\n  kind?: 'a' | 'b';\n}`)],
  ];

  it.each(cases)('%s', (_name, src) => {
    expect(finiteAxesFromSource(src)).toEqual(finiteAxes(parseComponentManifest(src)));
  });
});
