// A file outside src/ (AGENTS.md) must never be rebuilt from nothing because a
// read failed: a read error rejects and nothing is written.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const localFetch = vi.fn();
vi.mock('@/services/pendingProjectMutations', () => ({ getActiveSaveProjectId: () => 'browser_p' }));
vi.mock('../sqLocalBase', () => ({ localFetch: (...a: unknown[]) => localFetch(...a) }));

import { rewriteLocalFile } from '../localElementSource';

const reply = (body: string, headers: Record<string, string> = {}) =>
  ({ ok: true, headers: { get: (k: string) => headers[k] ?? null }, arrayBuffer: async () => new TextEncoder().encode(body).buffer });
const writes = () => localFetch.mock.calls.filter((c) => String(c[0]).includes('write-file'));

beforeEach(() => { vi.clearAllMocks(); });

describe('rewriteLocalFile outside src/', () => {
  it('rejects and writes nothing when the read fails', async () => {
    localFetch.mockResolvedValue({ ok: false, status: 500, headers: { get: () => null } });
    const compute = vi.fn(() => 'fresh');
    await expect(rewriteLocalFile('AGENTS.md', compute)).rejects.toThrow(/Could not read AGENTS.md/);
    expect(compute).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
  });

  it('calls compute(null) and writes when the file is missing', async () => {
    localFetch.mockImplementation(async (url: string) => String(url).includes('write-file') ? { ok: true } : reply('', { 'x-sq-missing': '1' }));
    const compute = vi.fn(() => 'fresh');
    await rewriteLocalFile('AGENTS.md', compute);
    expect(compute).toHaveBeenCalledWith(null);
    expect(writes()).toHaveLength(1);
  });
});
