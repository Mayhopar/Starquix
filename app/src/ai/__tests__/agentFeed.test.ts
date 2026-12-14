import { describe, expect, it } from 'vitest';
import { applyAgentUpdate, endAgentTurn, type AgentUpdate } from '../agentFeed';
import type { AIMessage } from '../types';

const text = (t: string): AgentUpdate => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } });
const run = (updates: AgentUpdate[], replay = false, start: AIMessage[] = []) =>
  updates.reduce((m, u) => applyAgentUpdate(m, u, { replay, now: 1000 }), start);

describe('applyAgentUpdate', () => {
  it('text chunks stream into one reply', () => {
    const [m] = run([text('Hel'), text('lo')]);
    expect(m).toMatchObject({ role: 'assistant', content: 'Hello', status: 'streaming', textAnchors: [{ activityIndex: 0, offset: 0 }] });
  });

  it('a tool call becomes an activity; text after it anchors after it; its update settles it', () => {
    const [m] = run([text('Reading. '),
      { sessionUpdate: 'tool_call', toolCallId: 'a', title: 'Read index.astro', kind: 'read', status: 'pending' },
      text('Done.'),
      { sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' }]);
    expect(m.activities).toEqual([{ id: 'a', toolName: 'read', label: 'Read index.astro', status: 'done', startedAt: 1000 }]);
    expect(m.content).toBe('Reading. Done.');
    expect(m.textAnchors).toEqual([{ activityIndex: 0, offset: 0 }, { activityIndex: 1, offset: 9 }]);
  });

  it('thought chunks merge until a tool call starts a new one', () => {
    const [m] = run([
      { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Let me ' } },
      { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'look.' } },
      { sessionUpdate: 'tool_call', toolCallId: 'a', title: 'ls', kind: 'execute', status: 'in_progress' },
      { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Next.' } }]);
    expect(m.thoughts?.map(t => [t.text, t.activityIndex])).toEqual([['Let me look.', 0], ['Next.', 1]]);
  });

  it('user chunks are ignored live, and replayed on reload where they close the reply before them', () => {
    const user: AgentUpdate = { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hi' } };
    expect(run([user])).toEqual([]);
    const replayed = run([user, text('answer'), user], true);
    expect(replayed.map(m => [m.role, m.content, m.status])).toEqual([['user', 'hi', undefined], ['assistant', 'answer', 'complete'], ['user', 'hi', undefined]]);
  });

  it('updates the chat does not draw leave the list as it was', () => {
    const start = run([text('x')]);
    expect(applyAgentUpdate(start, { sessionUpdate: 'plan' }, { replay: false })).toBe(start);
  });
});

describe('endAgentTurn', () => {
  it('completes the streaming reply: running tools end done (or error on failure), open thoughts end', () => {
    const open = run([{ sessionUpdate: 'tool_call', toolCallId: 'a', title: 'x', status: 'in_progress' },
      { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 't' } }]);
    const [ok] = endAgentTurn(open, true, 2000);
    expect(ok).toMatchObject({ status: 'complete', endedAt: 2000, activities: [{ status: 'done' }], thoughts: [{ endedAt: 2000 }] });
    expect(endAgentTurn(open, false, 2000)[0].activities?.[0].status).toBe('error');
    expect(endAgentTurn(ok ? [ok] : [], true)).toEqual([ok]);
  });
});
