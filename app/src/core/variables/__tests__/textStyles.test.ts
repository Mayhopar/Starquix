// Text styles: a `text` variable is ONE class, ts-<name>, in sq-variables.css (issue #149).
import { describe, it, expect } from 'vitest';
import { generateCSS } from '../cssGenerator';
import { parseCSS } from '../cssParser';
import { createDefaultCollection, type VariableCollection } from '../types';

const h1 = { type: 'text' as const, fontFamily: "'Inter', sans-serif", fontSize: '48px', fontWeight: '700', lineHeight: '1.1', letterSpacing: '' };

function collection(): VariableCollection {
  return {
    id: 'c', name: 'Variables',
    modes: [{ id: 'light', name: 'Light', isDefault: true }, { id: 'dark', name: 'Dark', isDefault: false }],
    variables: [
      { id: 'v1', name: 'h1', type: 'color', values: { light: { type: 'color', hex: '#111111', opacity: 100 } } },
      { id: 'v2', name: 'h1', type: 'text', values: { light: h1, dark: { ...h1, fontSize: '40px' } } },
    ],
  };
}

describe('text styles in sq-variables.css', () => {
  it('emits one (0,0,1)-specificity class per mode, empty fields left out, never a custom property', () => {
    expect(generateCSS(collection())).toBe(
      ':root {\n' +
      '  /* Colors */\n' +
      '  --h1: #111111;\n' +
      '}\n' +
      '\n' +
      '/* Text styles */\n' +
      ":where(.ts-h1):not(sq-text) { font-family: 'Inter', sans-serif; font-size: 48px; font-weight: 700; line-height: 1.1; }\n" +
      '\n' +
      '[data-mode="dark"] {\n' +
      '}\n' +
      ":where([data-mode=\"dark\"] .ts-h1):not(sq-text) { font-family: 'Inter', sans-serif; font-size: 40px; font-weight: 700; line-height: 1.1; }\n",
    );
  });

  it('round-trips through parseCSS: same ids, and --h1 and ts-h1 stay two variables', () => {
    const col = collection();
    const parsed = parseCSS(generateCSS(col), col);
    expect(parsed.variables).toEqual(col.variables.map(v => v.type === 'color' ? v : { ...v, values: { light: h1, dark: { ...h1, fontSize: '40px' } } }));
  });

  it('keeps a style with no values (a fresh one survives reopen)', () => {
    const col = { ...collection(), variables: [{ id: 'v', name: 'body', type: 'text' as const, values: { light: { ...h1, fontFamily: '', fontSize: '', fontWeight: '', lineHeight: '' } } }] };
    const css = generateCSS(col);
    expect(css).toContain(':where(.ts-body):not(sq-text) { }');
    expect(parseCSS(css, col).variables).toEqual(col.variables);
  });

  it('a text-only file still yields its modes', () => {
    const css = ':root {\n}\n\n:where(.ts-a):not(sq-text) { font-size: 1px; }\n\n[data-mode="dark"] {\n}\n:where([data-mode="dark"] .ts-a):not(sq-text) { font-size: 2px; }\n';
    const parsed = parseCSS(css, createDefaultCollection());
    expect(parsed.modes.map(m => [m.name, m.isDefault])).toEqual([['Light', true], ['Dark', false]]);
    const [a] = parsed.variables;
    expect(Object.values(a.values).map(v => v.type === 'text' && v.fontSize)).toEqual(['1px', '2px']);
  });

  it('reads a plain .ts-x rule typed in the Code view; other declarations are dropped', () => {
    const parsed = parseCSS('.ts-caption { font-size: 12px; text-transform: uppercase; letter-spacing: 0.1em }', createDefaultCollection());
    expect(parsed.variables).toHaveLength(1);
    expect(parsed.variables[0]).toMatchObject({ name: 'caption', type: 'text' });
    expect(Object.values(parsed.variables[0].values)[0]).toEqual({ type: 'text', fontFamily: '', fontSize: '12px', fontWeight: '', lineHeight: '', letterSpacing: '0.1em' });
  });
});
