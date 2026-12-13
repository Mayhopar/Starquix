// ACP session updates (desktop/src/agent-chat.mjs forwards them raw) → the chat's AIMessage list, so ReplyFeed draws
// every agent like the built-in one: text, thoughts, and tool rows in the order they happened.
import type { AIActivity, AIMessage } from './types';
import { closeThoughts } from './utils/activityFeed';

export interface AgentUpdate {
  sessionUpdate: string;
  content?: { type: string; text?: string };
  toolCallId?: string;
  title?: string | null;
  kind?: string | null;
  status?: string | null;
}

const STATUS: Record<string, AIActivity['status']> = { pending: 'running', in_progress: 'running', completed: 'done', failed: 'error' };
const newId = (): string => `agent-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const textOf = (u: AgentUpdate): string => (u.content?.type === 'text' ? u.content.text ?? '' : '');

/** The turn ended (answered, cancelled, or the agent died): the streaming reply completes. */
export function endAgentTurn(messages: AIMessage[], ok: boolean, now = Date.now()): AIMessage[] {
  const last = messages[messages.length - 1];
  if (last?.role !== 'assistant' || last.status !== 'streaming') return messages;
  return [...messages.slice(0, -1), { ...last, status: 'complete', endedAt: now,
    activities: (last.activities ?? []).map(a => (a.status === 'running' ? { ...a, status: ok ? 'done' : 'error' } : a)),
    thoughts: closeThoughts(last.thoughts ?? [], now) }];
}

/** replay: a reloaded session replays the user's turns too; live, the composer already added them. */
export function applyAgentUpdate(messages: AIMessage[], u: AgentUpdate, { replay, now = Date.now() }: { replay: boolean; now?: number }): AIMessage[] {
  if (u.sessionUpdate === 'user_message_chunk') {
    if (!replay) return messages;
    const last = messages[messages.length - 1];
    if (last?.role === 'user') return [...messages.slice(0, -1), { ...last, content: last.content + textOf(u) }];
    return [...endAgentTurn(messages, true, now), { id: newId(), role: 'user', content: textOf(u), timestamp: now }];
  }
  if (!['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(u.sessionUpdate)) return messages;

  const last = messages[messages.length - 1];
  const open = last?.role === 'assistant' && last.status === 'streaming';
  const rest = open ? messages.slice(0, -1) : messages;
  const m: AIMessage = open ? last : { id: newId(), role: 'assistant', content: '', timestamp: now, status: 'streaming' };
  const activities = m.activities ?? []; const n = activities.length;

  switch (u.sessionUpdate) {
    case 'agent_message_chunk': {
      const t = textOf(u); if (!t) return messages;
      const anchors = m.textAnchors ?? [];
      return [...rest, { ...m, content: m.content + t,
        textAnchors: anchors[anchors.length - 1]?.activityIndex === n ? anchors : [...anchors, { activityIndex: n, offset: m.content.length }] }];
    }
    case 'agent_thought_chunk': {
      const t = textOf(u); if (!t) return messages;
      const thoughts = m.thoughts ?? []; const lastThought = thoughts[thoughts.length - 1];
      return [...rest, { ...m, thoughts: lastThought && lastThought.activityIndex === n && !lastThought.endedAt
        ? [...thoughts.slice(0, -1), { ...lastThought, text: lastThought.text + t }]
        : [...thoughts, { id: newId(), text: t, startedAt: now, activityIndex: n }] }];
    }
    case 'tool_call':
      return [...rest, { ...m, activities: [...activities, { id: u.toolCallId ?? newId(), toolName: u.kind ?? 'other',
        label: u.title || 'Tool call', status: STATUS[u.status ?? 'pending'] ?? 'running', startedAt: now }] }];
    default: // tool_call_update
      return [...rest, { ...m, activities: activities.map(a => (a.id !== u.toolCallId ? a
        : { ...a, ...(u.title ? { label: u.title } : {}), ...(u.status ? { status: STATUS[u.status] ?? a.status } : {}) })) }];
  }
}
