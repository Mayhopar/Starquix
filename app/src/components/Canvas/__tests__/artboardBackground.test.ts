import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { isComponentArtboard, setArtboardBackground, useArtboardBackground } from '../componentArtboard';

it('only treats component files and their viewer routes as artboards', () => {
  for (const prefix of ['', '/__sq_component_view/']) {
    expect(isComponentArtboard(prefix + 'src/components/Button.astro')).toBe(true);
    expect(isComponentArtboard(prefix + 'src/layouts/Base.astro')).toBe(false);
    expect(isComponentArtboard(prefix + 'src/pages/index.astro')).toBe(false);
  }
  expect(isComponentArtboard(null)).toBe(false);
});

it('restores a saved color per project and ignores invalid stored colors', () => {
  localStorage.setItem('sq:artboard-background:a', '#0c0a09');
  localStorage.setItem('sq:artboard-background:b', 'invalid');
  const { result, rerender } = renderHook(useArtboardBackground, { initialProps: 'a' });
  expect(result.current).toBe('#0c0a09');
  rerender('b');
  expect(result.current).toBeNull();
  act(() => setArtboardBackground('b', '#000000'));
  expect(result.current).toBe('#000000');
  rerender('a');
  expect(result.current).toBe('#0c0a09');
});

it('still changes background for this session when storage is disabled', () => {
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  try {
    const { result } = renderHook(() => useArtboardBackground('blocked'));
    act(() => setArtboardBackground('blocked', '#808080'));
    expect(result.current).toBe('#808080');
  } finally { write.mockRestore(); }
});
