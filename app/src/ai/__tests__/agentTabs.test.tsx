import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import React from 'react';
import { AIProvider, useAI } from '../AIContext';

vi.mock('@/context', () => ({ useTool: () => ({ activeTool: 'ai' }) }));
vi.mock('@/store', () => ({ useEditorDoc: () => null }));
vi.mock('@/store/selectors', () => ({ selectResolvedStaticMarkup: () => null }));
vi.mock('@/store/types', () => ({ parseKey: () => null }));
// vi.hoisted: vi.mock factories run before the module body, so the mock driver must be hoisted with them.
type Emit = (channel: string, id: string, tabId: string, payload: unknown) => void;
const { driver, bus } = vi.hoisted(() => {
  const bus: { emit: Emit } = { emit: () => {} };
  const driver = {
    aiTabs: { read: vi.fn(), write: vi.fn(async () => {}) },
    agents: { start: vi.fn(), prompt: vi.fn(), cancel: vi.fn(async () => {}), answer: vi.fn(async () => {}), stop: vi.fn(async () => {}),
      onEvent: (cb: Emit) => { bus.emit = cb; return () => {}; } },
    terminal: { close: vi.fn(async () => {}) },
  };
  return { driver, bus };
});
vi.mock('@/services/desktopDriver', () => ({ isDesktop: () => true, desktopDriver: driver }));

function mount() {
  let api!: ReturnType<typeof useAI>;
  const Probe = () => { api = useAI(); return null; };
  render(<React.StrictMode><AIProvider projectId="p"><Probe /></AIProvider></React.StrictMode>); // the app runs StrictMode in dev
  return () => api;
}

describe('agent tabs in AIContext', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('restores the saved strip, saves changes, and starts an agent tab on demand', async () => {
    driver.aiTabs.read.mockResolvedValue({ activeId: 'c1', tabs: [{ id: 'c1', kind: 'claude', sessionId: 's-1' }] });
    driver.agents.start.mockResolvedValue({ sessionId: 's-1' });
    const api = mount();
    await waitFor(() => expect(api().sessions.map(s => s.id)).toEqual(['c1']));
    await act(() => api().startAgent(api().sessions[0]));
    expect(driver.agents.start).toHaveBeenCalledWith('p', 'c1', 'claude', 's-1');
    expect(api().sessions[0].agent?.status).toBe('idle');
    act(() => api().newSession('terminal'));
    await waitFor(() => expect(driver.aiTabs.write).toHaveBeenLastCalledWith('p', expect.objectContaining({
      tabs: [{ id: 'c1', kind: 'claude', sessionId: 's-1' }, expect.objectContaining({ kind: 'terminal' })] })));
  });

  it('a prompt carries the selection as text; updates for the tab stream into it; the turn completes', async () => {
    driver.aiTabs.read.mockResolvedValue({ activeId: null, tabs: [] });
    driver.agents.start.mockResolvedValue({ sessionId: 's-2' });
    let finish!: (r: unknown) => void;
    driver.agents.prompt.mockReturnValue(new Promise(r => { finish = r; }));
    const api = mount();
    act(() => api().newSession('codex'));
    const tab = () => api().sessions.find(s => s.kind === 'codex')!;
    await act(() => api().startAgent(tab()));
    const el = { key: 'k', elementId: 'e', tagName: 'p', displayLabel: 'p' };
    act(() => { void api().sendAgentPrompt(tab(), 'hi', [el]); });
    expect(driver.agents.prompt).toHaveBeenCalledWith('p', tab().id, expect.stringContaining('- sourceKey: "k" | tag: <p>'));
    expect(tab().agent?.status).toBe('working');
    act(() => bus.emit('agent-update', 'p', tab().id, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'yo' } }));
    await act(async () => { finish({ stopReason: 'end_turn' }); });
    expect(tab().messages.map(m => [m.role, m.content, m.status])).toEqual([['user', 'hi', undefined], ['assistant', 'yo', 'complete']]);
    expect(tab().agent?.status).toBe('idle');
  });

  it('the saved strip comes back when the project is still opening at mount, and is never overwritten first', async () => {
    vi.useFakeTimers();
    try {
      let open = false; // no desktop owner until the project opens
      driver.aiTabs.read.mockImplementation(async () => {
        if (!open) throw new DOMException('Desktop owner changed', 'AbortError');
        return { activeId: 'c1', tabs: [{ id: 'c1', kind: 'claude', sessionId: 's-1' }] };
      });
      const api = mount();
      await act(() => vi.advanceTimersByTimeAsync(2000));
      expect(driver.aiTabs.write).not.toHaveBeenCalled();
      open = true;
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(api().sessions.map(s => s.id)).toEqual(['c1']);
    } finally { vi.useRealTimers(); }
  });

  it('a tab opened while the project is still opening starts once the project is ready', async () => {
    driver.aiTabs.read.mockResolvedValue({ activeId: null, tabs: [] });
    driver.agents.start.mockRejectedValueOnce(new DOMException('Desktop owner changed', 'AbortError')).mockResolvedValueOnce({ sessionId: 's-4' });
    const api = mount();
    act(() => api().newSession('claude'));
    const tab = () => api().sessions.find(s => s.kind === 'claude')!;
    vi.useFakeTimers();
    try {
      act(() => { void api().startAgent(tab()); });
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(driver.agents.start).toHaveBeenCalledTimes(2);
      expect(tab().agent).toMatchObject({ status: 'idle', problem: null });
    } finally { vi.useRealTimers(); }
  });

  it('a turn that ends with no reply leaves a no-reply problem with the agent\'s own reason', async () => {
    driver.aiTabs.read.mockResolvedValue({ activeId: null, tabs: [] });
    driver.agents.start.mockResolvedValue({ sessionId: 's-3' });
    driver.agents.prompt.mockResolvedValue({ stopReason: 'end_turn', noReply: true, detail: 'model not supported' });
    const api = mount();
    act(() => api().newSession('codex'));
    const tab = () => api().sessions.find(s => s.kind === 'codex')!;
    await act(() => api().startAgent(tab()));
    await act(() => api().sendAgentPrompt(tab(), 'hi', []));
    expect(tab().agent).toMatchObject({ status: 'idle', problem: { code: 'no-reply', detail: 'model not supported' } });
  });

  it('closing an agent tab stops its agent and its terminal', async () => {
    driver.aiTabs.read.mockResolvedValue({ activeId: 'c1', tabs: [{ id: 'c1', kind: 'claude' }, { id: 'b1', kind: 'builtin' }] });
    const api = mount();
    await waitFor(() => expect(api().sessions).toHaveLength(2));
    act(() => api().closeTab(api().sessions[0]));
    expect(driver.agents.stop).toHaveBeenCalledWith('p', 'c1');
    expect(driver.terminal.close).toHaveBeenCalledWith('p', 'c1');
    expect(api().sessions.map(s => s.id)).toEqual(['b1']);
  });
});
