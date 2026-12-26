// A user's own repo (`npx starquix`): their AGENTS.md / CLAUDE.md are theirs, the editor writes neither on open.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const ensure = vi.fn(async () => {});
vi.mock('@/services/desktopDriver', () => ({ isDesktop: () => true }));
vi.mock('@/utils/localMode', () => ({ isLocalProjectId: () => true }));
vi.mock('../ensureAgentFiles', () => ({ ensureAgentFiles: ensure }));

import { useAgentFiles } from '../useAgentFiles';

afterEach(() => { vi.unstubAllEnvs(); ensure.mockClear(); });

describe('useAgentFiles', () => {
  it('writes the agent files when a desktop project opens', async () => {
    renderHook(() => useAgentFiles('p1'));
    await vi.waitFor(() => expect(ensure).toHaveBeenCalledTimes(1));
  });

  it('writes nothing in a user\'s repo (repo mode)', async () => {
    vi.stubEnv('VITE_SQ_REPO', '1');
    renderHook(() => useAgentFiles('repo_1'));
    await new Promise(r => setTimeout(r, 50));
    expect(ensure).not.toHaveBeenCalled();
  });
});
