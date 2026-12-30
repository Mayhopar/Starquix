// On opening a project, deleted components nothing uses any more go — once, before the user deletes anything (2026-12-26 design, part 1).
// That it is no undo step: deleteComponentsGesture.test.ts, with the real undo.
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const h = vi.hoisted(() => ({ cleanUp: vi.fn(), path: 'wc://browser_a' as string | null, library: {} as object }));
vi.mock('@/hooks/useLocalProjectPath', () => ({ useLocalProjectPath: () => h.path }));
vi.mock('@/hooks/useComponentLibrary', () => ({ useComponentLibrary: () => h.library }));
vi.mock('@/services/durableEdits/deleteComponents', () => ({ cleanUpDeletedComponents: (...a: unknown[]) => h.cleanUp(...a) }));

import { DeletedComponentsCleanup } from '../DeletedComponentsCleanup';

const CARD = 'src/components/Card.astro', TAG = 'src/components/Tag.astro';
const library = (status: string, ...deleted: string[]) => ({ projectState: { status, data: [] }, deleted: deleted.map(path => ({ path })) });
beforeEach(() => { h.cleanUp.mockReset(); h.path = 'wc://browser_a'; });

describe('DeletedComponentsCleanup', () => {
  it('T6.3 runs once the library is ready, once', () => {
    h.library = library('loading');
    const app = <StrictMode><DeletedComponentsCleanup /></StrictMode>;
    const { rerender } = render(app);
    h.library = library('unavailable');
    rerender(<StrictMode><DeletedComponentsCleanup /></StrictMode>);
    expect(h.cleanUp).not.toHaveBeenCalled();
    h.library = library('ready', CARD);
    rerender(<StrictMode><DeletedComponentsCleanup /></StrictMode>);
    expect(h.cleanUp.mock.calls).toEqual([[{ projectId: 'browser_a', projectPath: 'wc://browser_a', marked: [CARD] }]]);
    h.library = library('ready', CARD, TAG);
    rerender(<StrictMode><DeletedComponentsCleanup /></StrictMode>);
    expect(h.cleanUp).toHaveBeenCalledTimes(1);
  });

  it('T6.3 nothing marked at first: a component deleted later is never cleaned', () => {
    h.library = library('ready');
    const { rerender } = render(<DeletedComponentsCleanup />);
    h.library = library('ready', CARD);
    rerender(<DeletedComponentsCleanup />);
    expect(h.cleanUp).not.toHaveBeenCalled();
  });

  it('T6.3 waits for the project, and another project gets its own', () => {
    h.path = null;
    h.library = library('ready', CARD);
    const { rerender } = render(<DeletedComponentsCleanup />);
    expect(h.cleanUp).not.toHaveBeenCalled();
    for (const path of ['wc://browser_a', 'wc://browser_b']) { h.path = path; rerender(<DeletedComponentsCleanup />); }
    expect(h.cleanUp.mock.calls.map(([args]) => args.projectId)).toEqual(['browser_a', 'browser_b']);
  });
});
