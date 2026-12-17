// save_site_about: the agent saves what it learns about the business into the
// About this site section of AGENTS.md, keeping everything the user wrote.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/utils/localElementSource', async (orig) => ({ ...(await orig<object>()), readLocalFile: vi.fn(), rewriteLocalFile: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), loading: vi.fn() }) }));

import { rewriteLocalFile } from '@/utils/localElementSource';
import { markFilesTruth } from '@/utils/localMode';
import { STARQUIX_BEGIN, STARQUIX_END, ABOUT_HEADING } from '@/ai/agentFiles/agentFiles';
import { generateCommandTools } from '../commandTools';
import { makeCtx, type ExecTool } from './testCtx';

const ID = 'browser_src_site';
const m = <T>(f: T) => f as unknown as ReturnType<typeof vi.fn>;
type Tools = Record<string, ExecTool>;
type Compute = (before: string | null) => string;

function ctx() {
  const c = makeCtx();
  c.doc.getMap('meta').set('projectId', ID);
  return c;
}
const computeOf = () => m(rewriteLocalFile).mock.calls.at(-1)?.[1] as Compute;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  markFilesTruth(ID);
  m(rewriteLocalFile).mockResolvedValue({ created: false, changed: true });
});

describe('save_site_about', () => {
  it('writes the section through rewriteLocalFile on AGENTS.md', async () => {
    const r = await (generateCommandTools(ctx()) as Tools).save_site_about.execute({ about: 'A bakery.' });
    expect(r.success).toBe(true);
    expect(r.message).toBe('Saved About this site in AGENTS.md.');
    expect(m(rewriteLocalFile).mock.calls[0][0]).toBe('AGENTS.md');
  });

  it('keeps user edits outside the section', async () => {
    await (generateCommandTools(ctx()) as Tools).save_site_about.execute({ about: 'A bakery.' });
    const before = `${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nold\n\n## Notes\n\nMine.\n`;
    const after = computeOf()(before);
    expect(after).toContain('A bakery.');
    expect(after).not.toContain('\nold\n');
    expect(after).toContain('## Notes\n\nMine.');
  });

  it('creates AGENTS.md with the Starquix part when it is missing', async () => {
    await (generateCommandTools(ctx()) as Tools).save_site_about.execute({ about: 'A bakery.' });
    const after = computeOf()(null);
    expect(after.startsWith(STARQUIX_BEGIN)).toBe(true);
    expect(after).toContain(`${ABOUT_HEADING}\n\nA bakery.`);
  });

  it('refuses outside a files-truth project', async () => {
    const c = makeCtx();
    c.doc.getMap('meta').set('projectId', 'plain_project');
    const r = await (generateCommandTools(c) as Tools).save_site_about.execute({ about: 'A bakery.' });
    expect(r.success).toBe(false);
    expect(r.message).toContain('files-truth');
    expect(rewriteLocalFile).not.toHaveBeenCalled();
  });

  it('turns a read or write error into a failed result', async () => {
    m(rewriteLocalFile).mockRejectedValue(new Error('Could not read AGENTS.md (500)'));
    const r = await (generateCommandTools(ctx()) as Tools).save_site_about.execute({ about: 'A bakery.' });
    expect(r.success).toBe(false);
    expect(r.message).toContain('Could not read AGENTS.md');
  });
});
