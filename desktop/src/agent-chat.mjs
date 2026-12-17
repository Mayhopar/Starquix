// Agent tabs (docs/plans/2026-12-13-agent-tabs-design.md): one ACP agent process per Claude / Codex / OpenCode tab,
// owned by Electron main. Each runs the vendor's own program, signed in by the user; Starquix never handles a login.
import { createRpc } from './acp-rpc.mjs';
import { projectLifetime } from './terminal.mjs';

export const AGENTS = ['claude', 'codex', 'opencode'];
export const ADAPTERS = { claude: '@agentclientprotocol/claude-agent-acp', codex: '@agentclientprotocol/codex-acp' };
/** Variables that make Claude Code use an API key instead of the user's subscription login. */
const CLAUDE_API_AUTH = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
export const ID = /^[\w-]{1,100}$/; // tab, terminal and session ids (UUIDs, ses_…); also what keeps resumeCommand shell-safe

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
  // Claude runs on the user's own subscription login (owner 2026-12-17): an API key or token in the environment would
  // switch Claude Code to API-key auth (billed per token, no Remote Control).
  const auth = agent === 'claude' ? CLAUDE_API_AUTH : [];
  const adapterEnv = Object.fromEntries(Object.entries(base).filter(([k]) => !auth.includes(k)));
  return { command: execPath, args: [adapters[agent]], env: { ...adapterEnv, ELECTRON_RUN_AS_NODE: '1', ...vendor } };
}

/** The Chat → Terminal toggle's command: the same session in the vendor's own CLI. Null for a malformed id. */
export function resumeCommand(agent, sessionId) {
  if (!ID.test(String(sessionId))) return null;
  return { claude: `claude --resume ${sessionId}`, codex: `codex resume ${sessionId}`, opencode: `opencode -s ${sessionId}` }[agent] ?? null;
}

const PROTOCOL_VERSION = 1;
const AUTH_REQUIRED = -32000; // ACP's "Authentication required"
const SESSION_NOT_FOUND = -32002; // ACP's "Resource not found": session/load of an id the agent has no transcript for
// Updates that mean the agent answered. A turn without one ended silently: codex and opencode do that when their model
// is not on the user's plan (spike, plan log Task 3), and only stderr says why.
const REPLIES = new Set(['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'plan']);
const tailOf = tab => tab.stderr.trim().split('\n').slice(-3).join('\n');

/**
 * One ACP agent process per agent tab. spawn(spec, cwd) → a ChildProcess. specFor(agent) → Promise<spec | null>.
 * emit(channel, projectId, tabId, payload): 'agent-update' | 'agent-permission' | 'agent-exit'. mcpServers: what every
 * session gets (the Starquix relay). Results are plain objects, never throws: an Error's fields don't survive IPC.
 * Lifetime: terminal.mjs projectLifetime, as the AI tab's shells.
 */
export function createAgentChats({ spawn, specFor, emit, mcpServers, clientInfo, graceMs = 30_000 }) {
  const tabs = new Map();
  const key = (projectId, tabId) => `${projectId}\u0000${tabId}`;
  const failure = error => ({ error: error?.code === AUTH_REQUIRED ? 'signed-out' : error?.code === 'exited' ? 'exited' : 'failed',
    detail: String(error?.message ?? error) });
  /** Forget the tab first (so its exit after a deliberate stop stays silent), fail its requests, decline its asks. */
  const end = (k, tab, message) => {
    tabs.delete(k);
    tab.rpc.close(Object.assign(new Error(message), { code: 'exited' }));
    for (const answer of [...tab.permissions.values()]) answer(null);
  };

  function stop(projectId, tabId) {
    const k = key(projectId, tabId); const tab = tabs.get(k); if (!tab) return;
    end(k, tab, 'The agent stopped');
    try { tab.child.kill(); } catch { /* already gone */ }
  }

  async function start(projectId, tabId, agent, cwd, sessionId) {
    if (!ID.test(String(tabId)) || !AGENTS.includes(agent) || (sessionId != null && !ID.test(String(sessionId)))) {
      return { error: 'failed', detail: 'Unknown agent or tab' };
    }
    stop(projectId, tabId);
    let spec, child;
    try { spec = await specFor(agent); } catch (error) { return failure(error); }
    if (!spec) return { error: 'not-installed' };
    try { child = spawn(spec, cwd); } catch (error) { return failure(error); }
    const k = key(projectId, tabId);
    const tab = { projectId, tabId, child, sessionId: null, permissions: new Map(), asked: 0, stderr: '', spoke: false };
    tab.rpc = createRpc({
      write: line => child.stdin.write(line),
      onRequest: (method, params) => {
        if (method !== 'session/request_permission') throw Object.assign(new Error(`Starquix does not offer ${method}`), { code: -32601 });
        const id = String(++tab.asked);
        return new Promise(resolve => {
          tab.permissions.set(id, optionId => {
            tab.permissions.delete(id);
            resolve({ outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } });
          });
          emit('agent-permission', projectId, tabId, { id, toolCall: params?.toolCall ?? {}, options: params?.options ?? [] });
        });
      },
      onNotification: (method, params) => {
        if (method !== 'session/update' || !params?.update) return; // adapters also send their own (auth, quota) notices
        if (REPLIES.has(params.update.sessionUpdate)) tab.spoke = true;
        emit('agent-update', projectId, tabId, params.update);
      },
    });
    tabs.set(k, tab);
    child.stdout.setEncoding('utf8'); child.stdout.on('data', tab.rpc.feed);
    child.stderr?.setEncoding('utf8'); child.stderr?.on('data', text => { tab.stderr = (tab.stderr + text).slice(-4000); });
    child.stdin.on('error', () => {}); // EPIPE once the agent died: 'close' reports it
    const gone = code => {
      if (tabs.get(k) !== tab) return; // a deliberate stop is silent
      end(k, tab, tailOf(tab) || 'The agent stopped');
      emit('agent-exit', projectId, tabId, { code, detail: tailOf(tab) });
    };
    child.on('close', code => gone(code)); // 'close': after stdio drained, so the stderr tail is complete
    child.on('error', () => gone(null)); // spawn failures (ENOENT) arrive here

    try {
      const init = await tab.rpc.request('initialize', { protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo });
      const fresh = async () => (await tab.rpc.request('session/new', { cwd, mcpServers })).sessionId;
      if (sessionId && init?.agentCapabilities?.loadSession) {
        // Claude Code writes a session's transcript at its first prompt: a tab reopened before that has a saved id the
        // agent cannot find (-32002). Start a new session then; any other load failure still fails the start.
        try { await tab.rpc.request('session/load', { sessionId, cwd, mcpServers }); }
        catch (error) { if (error?.code !== SESSION_NOT_FOUND) throw error; sessionId = await fresh(); }
      } else sessionId = await fresh();
      tab.sessionId = sessionId;
      return { sessionId };
    } catch (error) {
      const result = failure(error);
      stop(projectId, tabId);
      return result;
    }
  }

  async function prompt(projectId, tabId, text) {
    const tab = tabs.get(key(projectId, tabId));
    if (!tab?.sessionId) return { error: 'exited' };
    try {
      tab.spoke = false;
      const result = await tab.rpc.request('session/prompt', { sessionId: tab.sessionId, prompt: [{ type: 'text', text: String(text) }] });
      const done = { stopReason: result?.stopReason ?? 'end_turn' };
      if (tab.spoke || done.stopReason === 'cancelled') return done;
      // shortcut: stderr is a second pipe and may land after stdout's answer; 50 ms covers a local pipe. Upgrade if a
      // real agent's reason shows up late in the chat.
      await new Promise(resolve => setTimeout(resolve, 50));
      return { ...done, noReply: true, detail: tailOf(tab) };
    } catch (error) { return failure(error); }
  }

  return {
    start, prompt, stop,
    cancel(projectId, tabId) {
      const tab = tabs.get(key(projectId, tabId)); if (!tab?.sessionId) return;
      for (const answer of [...tab.permissions.values()]) answer(null); // ACP: a cancelled turn's open asks answer `cancelled`
      tab.rpc.notify('session/cancel', { sessionId: tab.sessionId });
    },
    answer(projectId, tabId, id, optionId) {
      tabs.get(key(projectId, tabId))?.permissions.get(String(id))?.(typeof optionId === 'string' ? optionId : null);
    },
    ...projectLifetime(graceMs, stops => { for (const tab of [...tabs.values()]) if (stops(tab.projectId)) stop(tab.projectId, tab.tabId); }),
  };
}
