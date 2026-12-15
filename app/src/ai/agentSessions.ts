// The AI tab's session tabs beyond the built-in chat (docs/plans/2026-12-13-agent-tabs-design.md): pure helpers AIContext
// runs. Agent events come from desktop/src/agent-chat.mjs through desktopDriver.agents.
import type { ChatSession } from './AIContext';
import type { AgentFailure, SavedTab, SavedTabs } from '@/services/desktopDriver';
import { applyAgentUpdate, endAgentTurn, type AgentUpdate } from './agentFeed';

export type AgentKind = 'claude' | 'codex' | 'opencode';
export type TabKind = 'builtin' | 'terminal' | AgentKind;
export const AGENT_KINDS: AgentKind[] = ['claude', 'codex', 'opencode'];
export const AGENT_NAMES: Record<AgentKind, string> = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' };
export const isAgent = (kind: TabKind | undefined): kind is AgentKind => !!kind && (AGENT_KINDS as string[]).includes(kind);
export const isAgentTab = (s: ChatSession | undefined): s is ChatSession & { kind: AgentKind } => isAgent(s?.kind);

export interface AgentPermission { id: string; title: string; options: { optionId: string; name: string; kind: string }[] }
/** no-reply: a turn ended without a word (codex/opencode on a model the user's plan lacks; plan log Task 3). */
export type AgentProblem = AgentFailure['error'] | 'no-reply';
export interface AgentState {
  status: 'off' | 'starting' | 'idle' | 'working';
  permission: AgentPermission | null;
  problem: { code: AgentProblem; detail?: string } | null;
  /** A reload is replaying the session's history (user turns included). */
  replaying: boolean;
}
export const OFF: AgentState = { status: 'off', permission: null, problem: null, replaying: false };

export function tabTitle(s: ChatSession): string {
  const kind = s.kind ?? 'builtin';
  const first = s.messages.find(m => m.role === 'user')?.content;
  if (kind === 'terminal') return 'Terminal';
  return first || (isAgent(kind) ? AGENT_NAMES[kind] : 'New chat');
}

export function savedTabs(sessions: ChatSession[], activeId: string): SavedTabs {
  return { activeId, tabs: sessions.map(s => ({ id: s.id, kind: s.kind ?? 'builtin',
    ...(s.sessionId ? { sessionId: s.sessionId } : {}), ...(s.view === 'terminal' ? { view: 'terminal' as const } : {}) })) };
}

/** A new or restored tab. A built-in chat has no kind: "no kind" is what the Footer reads as built-in. */
export function newTab(id: string, kind: TabKind, { sessionId, view }: Partial<SavedTab> = {}): ChatSession {
  return { id, messages: [], ...(kind === 'builtin' ? {} : { kind }), ...(sessionId ? { sessionId } : {}),
    ...(isAgent(kind) ? { view: view === 'terminal' ? 'terminal' as const : 'chat' as const, agent: OFF } : {}) };
}

/** Built-in chats were never saved (AIContext keeps them in memory): they come back empty. */
export function restoreTabs(saved: SavedTabs): { sessions: ChatSession[]; activeId: string } | null {
  if (!saved.tabs.length) return null;
  const sessions = saved.tabs.map(t => newTab(t.id, t.kind as TabKind, t));
  return { sessions, activeId: saved.activeId ?? sessions[0].id };
}

export function onAgentEvent(s: ChatSession, channel: string, payload: unknown): ChatSession {
  const agent = s.agent ?? OFF;
  if (channel === 'agent-update') return { ...s, messages: applyAgentUpdate(s.messages, payload as AgentUpdate, { replay: agent.replaying }) };
  if (channel === 'agent-permission') {
    const p = payload as { id: string; toolCall?: { title?: string }; options: AgentPermission['options'] };
    return { ...s, agent: { ...agent, permission: { id: p.id, title: p.toolCall?.title || 'The agent asks to continue', options: p.options } } };
  }
  if (channel === 'agent-exit') {
    const p = payload as { detail?: string };
    return { ...s, messages: endAgentTurn(s.messages, false), agent: { ...OFF, problem: { code: 'exited', detail: p.detail || undefined } } };
  }
  return s;
}
