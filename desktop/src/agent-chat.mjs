// Agent tabs (docs/plans/2026-12-13-agent-tabs-design.md): one ACP agent process per Claude / Codex / OpenCode tab,
// owned by Electron main. Each runs the vendor's own program, signed in by the user; Starquix never handles a login.
import { createRpc } from './acp-rpc.mjs';

export const AGENTS = ['claude', 'codex', 'opencode'];
export const ADAPTERS = { claude: '@agentclientprotocol/claude-agent-acp', codex: '@agentclientprotocol/codex-acp' };
const ID = /^[\w-]{1,100}$/; // tab and session ids (UUIDs, ses_…): this check is also what keeps resumeCommand shell-safe

/**
 * How to start `agent`'s ACP server, or null when its program is not installed. programs: the user's CLIs
 * (agent-path.mjs). adapters: the adapter scripts. path: the login shell's PATH (the agent's own tools need it).
 */
export function agentSpec(agent, { programs, adapters, execPath, env, path: PATH }) {
  const program = programs[agent];
  if (!program) return null;
  // Like shellSpec (terminal.mjs): no CLAUDE* markers or tokens inherited from a Claude session that launched the app.
  const own = Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('CLAUDE') && k !== 'ELECTRON_RUN_AS_NODE'));
  const pathKey = Object.keys(own).find(k => k.toUpperCase() === 'PATH') ?? 'PATH'; // Windows: `Path`, one key only
  const base = { ...own, [pathKey]: PATH };
  if (agent === 'opencode') return { command: program, args: ['acp'], env: base };
  // The adapters are Node scripts: the app's own runtime runs them (runAsNode fuse), as it runs the MCP relay.
  const vendor = agent === 'claude' ? { CLAUDE_CODE_EXECUTABLE: program } : { CODEX_PATH: program };
  return { command: execPath, args: [adapters[agent]], env: { ...base, ELECTRON_RUN_AS_NODE: '1', ...vendor } };
}

/** The Chat → Terminal toggle's command: the same session in the vendor's own CLI. Null for a malformed id. */
export function resumeCommand(agent, sessionId) {
  if (!ID.test(String(sessionId))) return null;
  return { claude: `claude --resume ${sessionId}`, codex: `codex resume ${sessionId}`, opencode: `opencode -s ${sessionId}` }[agent] ?? null;
}
