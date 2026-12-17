// ask_user: a no-op tool. The question goes in the reply text; the chat shows Skip.
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/utils/localElementSource', async (orig) => ({ ...(await orig<object>()), readLocalFile: vi.fn(), rewriteLocalFile: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), loading: vi.fn() }) }));

import { rewriteLocalFile } from '@/utils/localElementSource';
import { commandRegistry } from '../commandRegistry';
import { generateCommandTools } from '../commandTools';
import { makeCtx, type ExecTool } from './testCtx';

describe('ask_user', () => {
  it('returns at once and changes nothing', async () => {
    const ctx = makeCtx();
    const r = await (generateCommandTools(ctx) as Record<string, ExecTool>).ask_user.execute({ question: 'Who is it for?', about: 'site' });
    expect(r).toEqual({ success: true, message: 'Asked. End your reply with the question and wait for the answer.' });
    expect(ctx.dispatch).not.toHaveBeenCalled();
    expect(ctx.takeSnapshot).not.toHaveBeenCalled();
    expect(rewriteLocalFile).not.toHaveBeenCalled();
  });

  it('is a project tool that takes no snapshot and needs a question and an about', () => {
    const e = commandRegistry.ask_user;
    expect(e.category).toBe('project');
    expect(e.noSnapshot).toBe(true);
    expect(e.schema.safeParse({ question: 'Q?', about: 'task' }).success).toBe(true);
    expect(e.schema.safeParse({ question: '', about: 'task' }).success).toBe(false);
    expect(e.schema.safeParse({ question: 'Q?', about: 'other' }).success).toBe(false);
  });
});
