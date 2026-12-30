import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ScannedElement } from '@/context/SelectionContext';
import { useMainLayers } from './useMainLayers';

const { source } = vi.hoisted(() => ({ source: { page: '' } }));
vi.mock('@/services/durableEdits/projectedSource', () => ({ readProjectedSourceState: async () => source.page }));

const LAB = 'src/component-pages/Lab.astro';
const placed = (name: string, line: number, key = `src/components/${name}.astro:2:1~s${line}`) => ({ key, tagName: 'p', parentKey: null,
  sourceLocation: { file: `src/components/${name}.astro`, line: 2, column: 1 }, usageLocation: { file: LAB, line, column: 3 } }) as unknown as ScannedElement;

describe('useMainLayers', () => {
  beforeEach(() => { source.page = "---\nimport P from '../components/P.astro';\nimport Icon from '../components/Icon.astro';\n// @sq-main P\n---\n<P />\n<P />\n<Icon />\n"; });

  it('the first copy of a component made here is the main, the rest and placed ones are instances', async () => {
    const scan = [placed('P', 7), placed('P', 6), placed('Icon', 8)];
    const { result } = renderHook(() => useMainLayers('p1', LAB, scan));
    await waitFor(() => expect([...result.current]).toEqual(['src/components/P.astro:2:1~s6']));
  });

  it('a component made a moment ago is a main before the page is read again', async () => {
    const first = [placed('P', 6)];
    const { result, rerender } = renderHook(({ scan }) => useMainLayers('p1', LAB, scan), { initialProps: { scan: first } });
    await waitFor(() => expect(result.current.size).toBe(1));
    rerender({ scan: [...first, placed('H1', 9)] });
    expect(result.current.has('src/components/H1.astro:2:1~s9')).toBe(true);
  });

  it('a site page holds instances only', () => {
    expect(renderHook(() => useMainLayers('p1', null, [placed('P', 6)])).result.current.size).toBe(0);
  });

  // T11b.6
  it('a main imported under another name is a main, its copy is not', async () => {
    source.page = "---\n// @sq-main Btn\nimport Btn from '../components/Button.astro';\n---\n<Btn />\n<Btn />\n";
    const scan = [placed('Button', 6), placed('Button', 5)];
    const { result } = renderHook(() => useMainLayers('p1', LAB, scan));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); // the page is read by now
    expect([...result.current]).toEqual(['src/components/Button.astro:2:1~s5']);
  });

  it('one file under two names: only the marked name holds the main', async () => {
    source.page = "---\n// @sq-main Btn\nimport Copy from '../components/Button.astro';\nimport Btn from '../components/Button.astro';\n---\n  <Copy />\n  <Btn />\n";
    const scan = [placed('Button', 6), placed('Button', 7)];
    const { result } = renderHook(() => useMainLayers('p1', LAB, scan));
    await waitFor(() => expect([...result.current]).toEqual(['src/components/Button.astro:2:1~s7']));
  });

  it('two components of one file name are told apart', async () => {
    source.page = "---\n// @sq-main Button\nimport Button from '../components/Button.astro';\nimport Other from '../components/ui/Button.astro';\n---\n<Other />\n<Button />\n";
    const scan = [placed('ui/Button', 6), placed('Button', 7)];
    const { result } = renderHook(() => useMainLayers('p1', LAB, scan));
    await waitFor(() => expect([...result.current]).toEqual(['src/components/Button.astro:2:1~s7']));
  });
});
