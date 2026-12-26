import { describe, expect, it } from 'vitest';
import { analyticsMode } from '../analyticsMode';

describe('analyticsMode', () => {
  it('sends nothing from a repo-mode build (npx starquix), whatever the address', () => {
    expect(analyticsMode('http:', { VITE_SQ_REPO: '1' })).toBe('none');
  });
  it('keeps Plausible for the web demo and our collector for the desktop app', () => {
    expect(analyticsMode('https:', {})).toBe('plausible');
    expect(analyticsMode('starquix:', {})).toBe('numbers');
  });
});
