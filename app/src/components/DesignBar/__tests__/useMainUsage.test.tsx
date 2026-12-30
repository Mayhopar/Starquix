/** Which placed copy is the main: asked by the component's file, through the page's imports. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ScannedElement } from '@/context/SelectionContext';
import { useMainUsage } from '../useMainUsage';

const { source } = vi.hoisted(() => ({ source: { page: null as string | null } }));
vi.mock('@/services/durableEdits/projectedSource', () => ({ readProjectedSourceState: async () => source.page }));

const LAB = 'src/component-pages/Lab.astro', BUTTON = 'src/components/Button.astro';
const at = (line: number, column = 1) => ({ file: LAB, line, column });
const KEY = `${BUTTON}:2:1~p1111111111111111`;
const scan = (setName?: string) => new Map([
  ['frame', { key: 'frame', parentKey: null, setName }], [KEY, { key: KEY, parentKey: setName ? 'frame' : null }],
]) as unknown as ReadonlyMap<string, ScannedElement>;
const main = (line: number, scanned = scan(), component = BUTTON) => renderHook(() => useMainUsage('p1', at(line), KEY, scanned, component)).result;

describe('useMainUsage', () => {
  beforeEach(() => { source.page = `---\n// @sq-main Btn\nimport Btn from '../components/Button.astro';\n---\n<Btn />\n<Btn />\n`; });

  it('T11a.6 a main imported under another name is a main, its copy is not', async () => {
    const scanned = scan();
    const { result, rerender } = renderHook(({ line }) => useMainUsage('p1', at(line), KEY, scanned, BUTTON), { initialProps: { line: 5 } });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe('Btn'));
    rerender({ line: 6 });
    expect(result.current).toBe(false);
  });

  it('a variant in a set under another name is a main', async () => {
    source.page = `---\nimport Btn from '../components/Button.astro';\n---\n<div data-sq-set="Btn">\n<Btn />\n<Btn size="L" />\n</div>\n<Btn />\n`;
    for (const line of [5, 6]) {
      const result = main(line, scan('Btn'));
      await waitFor(() => expect(result.current).toBe('Btn'));
    }
    const copy = main(8);
    await waitFor(() => expect(copy.current).toBe(false));
  });

  it('another component of the same file name is no main', async () => {
    source.page = `---\n// @sq-main Button\nimport Button from '../components/Button.astro';\nimport Other from '../components/ui/Button.astro';\n---\n<Button />\n<Other />\n`;
    const other = main(7, scan(), 'src/components/ui/Button.astro');
    await waitFor(() => expect(other.current).toBe(false));
    const own = main(6);
    await waitFor(() => expect(own.current).toBe('Button'));
  });

  it('a variant is known by its frame before the page is read', () => {
    source.page = null;
    expect(main(5, scan('Button')).current).toBe('Button');
  });
});
