import { describe, expect, it } from 'vitest';
import { OFF, onAgentEvent, restoreTabs, savedTabs, tabTitle } from '../agentSessions';
import type { ChatSession } from '../AIContext';

describe('agent tab helpers', () => {
  const tabs: ChatSession[] = [
    { id: 'b1', messages: [{ id: 'm', role: 'user', content: 'Hello there', timestamp: 1 }] },
    { id: 't1', kind: 'terminal', messages: [] },
    { id: 'c1', kind: 'claude', sessionId: 's-1', view: 'terminal', agent: OFF, messages: [] }];

  it('savedTabs keeps ids, kinds, session ids and terminal views; restoreTabs brings them back idle and empty', () => {
    const saved = savedTabs(tabs, 'c1');
    expect(saved).toEqual({ activeId: 'c1', tabs: [{ id: 'b1', kind: 'builtin' }, { id: 't1', kind: 'terminal' },
      { id: 'c1', kind: 'claude', sessionId: 's-1', view: 'terminal' }] });
    expect(restoreTabs(saved)).toEqual({ activeId: 'c1', sessions: [{ id: 'b1', kind: 'builtin', messages: [] },
      { id: 't1', kind: 'terminal', messages: [] }, { id: 'c1', kind: 'claude', sessionId: 's-1', view: 'terminal', agent: OFF, messages: [] }] });
    expect(restoreTabs({ tabs: [], activeId: null })).toBeNull();
  });

  it('tabTitle: the first prompt, else the kind', () => {
    expect(tabs.map(tabTitle)).toEqual(['Hello there', 'Terminal', 'Claude']);
    expect(tabTitle({ id: 'x', messages: [] })).toBe('New chat');
  });

  it('onAgentEvent routes updates, asks and exits into the tab', () => {
    const live: ChatSession = { id: 'c1', kind: 'claude', agent: { ...OFF, status: 'working' }, messages: [] };
    const updated = onAgentEvent(live, 'agent-update', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } });
    expect(updated.messages[0]).toMatchObject({ role: 'assistant', content: 'hi' });
    const asked = onAgentEvent(updated, 'agent-permission', { id: '1', toolCall: { title: 'Write a.txt' }, options: [{ optionId: 'y', name: 'Allow once', kind: 'allow_once' }] });
    expect(asked.agent?.permission).toEqual({ id: '1', title: 'Write a.txt', options: [{ optionId: 'y', name: 'Allow once', kind: 'allow_once' }] });
    const died = onAgentEvent(asked, 'agent-exit', { code: 1, detail: 'boom' });
    expect(died.agent).toEqual({ ...OFF, problem: { code: 'exited', detail: 'boom' } });
    expect(died.messages[0].status).toBe('complete');
  });
});
