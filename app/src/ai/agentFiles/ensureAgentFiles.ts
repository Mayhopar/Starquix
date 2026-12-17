import { mergeAgentsMd, mergeClaudeMd, starquixPart } from './agentFiles';

export type AgentFilesIo = {
  read(file: string): Promise<string | null>;
  write(file: string, text: string): Promise<void>;
};

/**
 * Brings AGENTS.md and CLAUDE.md up to date; writes only what changed.
 * CLAUDE.md is read after AGENTS.md is written, so a CLAUDE.md that links to
 * AGENTS.md already shows the Starquix part. Returns the files it wrote.
 */
export async function ensureAgentFiles(io: AgentFilesIo): Promise<string[]> {
  const wrote: string[] = [];
  const sync = async (file: string, merge: (existing: string | null) => string) => {
    try {
      const existing = await io.read(file);
      const next = merge(existing);
      if (next === existing) return;
      await io.write(file, next);
      wrote.push(file);
    } catch (e) {
      console.warn('[agent files]', e);
    }
  };
  await sync('AGENTS.md', (existing) => mergeAgentsMd(existing, starquixPart()));
  await sync('CLAUDE.md', mergeClaudeMd);
  return wrote;
}
