import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const track = vi.hoisted(() => vi.fn());
vi.mock('@plausible-analytics/tracker', () => ({ track }));
import { trackDemo } from '../desktopApp';

describe('trackDemo', () => {
  beforeEach(() => track.mockClear());
  afterEach(() => vi.unstubAllEnvs());

  it('sends the event from the web demo build', () => {
    vi.stubEnv('VITE_SQ_WEB', '1'); vi.stubEnv('VITE_SQ_REPO', '');
    trackDemo('Project created', { how: 'new' });
    expect(track).toHaveBeenCalledWith('Project created', { props: { how: 'new' } });
  });

  it('sends nothing from the repo-mode build (npx starquix), which is also a web build', () => {
    vi.stubEnv('VITE_SQ_WEB', '1'); vi.stubEnv('VITE_SQ_REPO', '1');
    trackDemo('Project created', { how: 'new' });
    expect(track).not.toHaveBeenCalled();
  });
});
