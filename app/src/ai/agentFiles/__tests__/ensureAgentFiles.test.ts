import { describe, it, expect } from 'vitest';
import { ensureAgentFiles, type AgentFilesIo } from '../ensureAgentFiles';
import { ABOUT_HEADING, STARQUIX_BEGIN, STARQUIX_END, mergeAgentsMd, starquixPart } from '../agentFiles';

function mem(init: Record<string, string>, alias: Record<string, string> = {}) {
  const files = new Map(Object.entries(init));
  const key = (f: string) => alias[f] ?? f;
  const io = {
    files,
    writes: 0,
    async read(f: string) { return files.get(key(f)) ?? null; },
    async write(f: string, t: string) { io.writes++; files.set(key(f), t); },
  };
  return io satisfies AgentFilesIo & { files: Map<string, string>; writes: number };
}
/** CLAUDE.md reads and writes the AGENTS.md entry, like a symlink. */
const linked = () => mem({}, { 'CLAUDE.md': 'AGENTS.md' });

describe('ensureAgentFiles', () => {
  it('creates both files in a new project', async () => {
    const io = mem({});
    expect(await ensureAgentFiles(io)).toEqual(['AGENTS.md', 'CLAUDE.md']);
    expect(io.files.get('CLAUDE.md')).toBe('@AGENTS.md\n');
    expect(io.files.get('AGENTS.md')).toBe(mergeAgentsMd(null, starquixPart()));
  });
  it('writes nothing when both files are current', async () => {
    const io = mem({ 'AGENTS.md': mergeAgentsMd(null, starquixPart()), 'CLAUDE.md': '@AGENTS.md\n' });
    expect(await ensureAgentFiles(io)).toEqual([]);
    expect(io.writes).toBe(0);
  });
  it('refreshes an old Starquix part and keeps About this site', async () => {
    const io = mem({ 'AGENTS.md': `${STARQUIX_BEGIN}\nold\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery.\n`, 'CLAUDE.md': '@AGENTS.md\n' });
    expect(await ensureAgentFiles(io)).toEqual(['AGENTS.md']);
    expect(io.files.get('AGENTS.md')).toContain('A bakery.');
  });
  it('reads CLAUDE.md after writing AGENTS.md (a symlinked CLAUDE.md sees the markers)', async () => {
    const io = linked();
    await ensureAgentFiles(io);
    expect(io.files.get('AGENTS.md')).not.toContain('@AGENTS.md');
    expect(io.writes).toBe(1);
  });
  it('a failed write does not throw', async () => {
    const io = { read: async () => null, write: async () => { throw new Error('disk'); } };
    await expect(ensureAgentFiles(io)).resolves.toEqual([]);
  });
  it('a read error leaves the file unwritten', async () => {
    const written: string[] = [];
    const io = {
      read: async (f: string) => { if (f === 'AGENTS.md') throw new Error('500'); return null; },
      write: async (f: string) => { written.push(f); },
    };
    const res = await ensureAgentFiles(io);
    expect(written).not.toContain('AGENTS.md');
    expect(res).not.toContain('AGENTS.md');
  });
});
