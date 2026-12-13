// The AI tab's session tabs per project: <project>/.sq/ai-tabs.json (.sq stays out of the snapshot, the watcher and git).
import fs from 'node:fs/promises';
import path from 'node:path';

const KINDS = new Set(['builtin', 'terminal', 'claude', 'codex', 'opencode']);
const ID = /^[\w-]{1,100}$/; // session ids end up in a typed resume command (agent-chat.mjs resumeCommand)
const MAX_TABS = 20;
const file = dir => path.join(dir, '.sq', 'ai-tabs.json');

/** The renderer writes this file: only well-formed tabs survive, and the active id names one of them. */
export function cleanTabs(value) {
  const seen = new Set();
  const tabs = (Array.isArray(value?.tabs) ? value.tabs : [])
    .filter(t => t && ID.test(String(t.id)) && KINDS.has(t.kind) && !seen.has(t.id) && seen.add(t.id))
    .slice(0, MAX_TABS)
    .map(t => ({ id: t.id, kind: t.kind,
      ...(typeof t.sessionId === 'string' && ID.test(t.sessionId) ? { sessionId: t.sessionId } : {}),
      ...(t.view === 'terminal' ? { view: 'terminal' } : {}) }));
  return { tabs, activeId: tabs.some(t => t.id === value?.activeId) ? value.activeId : tabs[0]?.id ?? null };
}

export async function readTabs(dir) {
  try { return cleanTabs(JSON.parse(await fs.readFile(file(dir), 'utf8'))); } catch { return { tabs: [], activeId: null }; }
}

export async function writeTabs(dir, value) {
  await fs.mkdir(path.dirname(file(dir)), { recursive: true });
  await fs.writeFile(file(dir), `${JSON.stringify(cleanTabs(value), null, 2)}\n`);
}
