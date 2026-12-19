import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ScannedElement } from '@/context/SelectionContext';
import { useVariantNames } from '../useVariantNames';

const SET = "---\ninterface Props {\n  variant?: 'Default' | 'Variant2';\n}\n---\n{variant === 'Default' && <p>a</p>}\n{variant === 'Variant2' && <p>b</p>}\n";
const sources: Record<string, string> = {
  'src/components/Set.astro': SET,
  'src/components/Single.astro': '---\n---\n<p>one</p>\n',
};
vi.mock('@/services/durableEdits/projectedSource', () => ({
  readProjectedSourceState: async (_project: string, file: string) => sources[file] ?? null,
}));

const el = (key: string, parentKey: string | null, setName?: string) => ({ key, parentKey, setName }) as ScannedElement;
const scanned = [
  el('page:5:1', null, 'Set'), el('src/components/Set.astro:6:27', 'page:5:1'), el('src/components/Set.astro:7:28', 'page:5:1'),
  el('src/components/Set.astro:9:1', 'page:5:1'),
  el('page:9:1', null, 'Single'), el('src/components/Single.astro:3:1', 'page:9:1'),
];
const byKey = new Map(scanned.map(e => [e.key, e]));

describe('useVariantNames', () => {
  it('names the layers of a set by their variant, and leaves a single component in a section unnamed', async () => {
    const { result } = renderHook(() => useVariantNames('p1', scanned, byKey));
    await waitFor(() => expect(result.current.get('src/components/Set.astro:7:28')).toBe('Variant2'));
    expect(result.current.get('src/components/Set.astro:6:27')).toBe('Default');
    // A layer of a set whose branch was not matched keeps the fallback name.
    expect(result.current.get('src/components/Set.astro:9:1')).toBe('Variant');
    // A file with no variants: no entry, so the layers tree shows the component's own name.
    expect(result.current.has('src/components/Single.astro:3:1')).toBe(false);
  });
});
