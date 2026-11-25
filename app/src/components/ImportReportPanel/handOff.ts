/**
 * Hands an import-report task to an AI agent (docs/plans/2026-11-25-wordpress-import-needs-ai-ledger.md, "Hand-off"):
 *  - Starquix AI: the AI panel opens with the task in its composer (Footer, `sq:ai-prompt`), for the user to send;
 *  - Claude Code / Codex (signed in): the task is saved as `.starquix/ai-task.md`, the Terminal opens, and the agent starts
 *    on it — only when the shell is at its prompt. With anything running there (an agent may be waiting on a permission,
 *    which a typed Enter would answer) nothing is typed: the line to give it is copied instead.
 */
import { desktopDriver } from '@/services/desktopDriver';
import { filesTruthPath } from '@/utils/localMode';
import { localFetch } from '@/utils/sqLocalBase';

export type Agent = 'claude' | 'codex';
export type Target = 'starquix' | Agent;
export const TARGET_LABEL: Record<Target, string> = { starquix: 'Starquix AI', claude: 'Claude Code', codex: 'Codex' };
/** What the agent is told: the task itself is in the project. */
export const TASK_LINE = 'Read .starquix/ai-task.md and do what it asks.';
const IDLE_WAIT_MS = 3000; // a shell just started is not at its prompt yet
const KILL_LINE = '\u0015'; // ⌃U: whatever was half-typed at the prompt goes, so the command runs as written

/** 'composer' (Starquix AI), 'started' (the agent runs in the Terminal) or 'copied' (the Terminal was busy: the line
 *  to give the agent is on the clipboard). */
export async function handOff(target: Target, prompt: string, projectId: string): Promise<'composer' | 'started' | 'copied'> {
  if (target === 'starquix') {
    window.dispatchEvent(new CustomEvent('sq:ai-prompt', { detail: { prompt } }));
    return 'composer';
  }
  const saved = await localFetch('/__sq/local/import-report', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: filesTruthPath(projectId), name: 'ai-task.md', text: prompt }) });
  if (!saved.ok) throw new Error('The task couldn’t be saved in the project.');
  window.dispatchEvent(new CustomEvent('sq:open-terminal'));
  await desktopDriver.terminal.attach(projectId); // starts the shell if the Terminal was never opened
  const deadline = Date.now() + IDLE_WAIT_MS;
  while (!(await desktopDriver.terminal.idle(projectId))) {
    if (Date.now() >= deadline) {
      await navigator.clipboard.writeText(TASK_LINE);
      return 'copied';
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  await desktopDriver.terminal.input(projectId, `${KILL_LINE}${target} "${TASK_LINE}"\r`);
  return 'started';
}
