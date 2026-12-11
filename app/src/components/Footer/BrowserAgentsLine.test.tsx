import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import React from 'react';
import { BrowserAgentsLine } from './BrowserAgentsLine';
import { BrowserAgentPill } from './BrowserAgentPill';
import { McpTestProvider, type McpContextValue } from '@/mcp/__tests__/mcpTestProvider';
import { noteAgentActivity, AGENT_ACTIVE_MS } from '@/services/agentPresence';

const value = (webMcp: boolean, lastCall: McpContextValue['lastCall'] = null): McpContextValue =>
  ({ status: { state: 'off' }, lastCall, code: null, newCode: () => {}, webMcp });
const call = (id: string, ok = true) => ({ id, name: 'add_page', args: {}, ok, at: 0 });
const renderWith = (v: McpContextValue, node: React.ReactElement = <BrowserAgentsLine />) =>
  render(<McpTestProvider value={v}>{node}</McpTestProvider>);

// Let any agent activity from a test expire before the next one.
afterEach(async () => { await act(() => new Promise(r => setTimeout(r, AGENT_ACTIVE_MS + 50))); }, AGENT_ACTIVE_MS + 2000);

describe('BrowserAgentsLine', () => {
  it('WebMCP on: says browser agents can edit the project', () => {
    renderWith(value(true));
    expect(screen.getByTestId('browser-agents').dataset.state).toBe('on');
    expect(screen.getByText('Browser agents: available')).toBeTruthy();
    expect(screen.getByTestId('browser-agents').textContent).toContain('WebMCP');
    expect(screen.queryByTestId('browser-agents-last')).toBeNull();
  });

  it('not in this browser: says so and how to get it', () => {
    renderWith(value(false));
    expect(screen.getByTestId('browser-agents').dataset.state).toBe('unsupported');
    expect(screen.getByText('Browser agents: not in this browser yet')).toBeTruthy();
    expect(screen.getByTestId('browser-agents').textContent).toContain('chrome://flags');
  });

  it("shows the last WebMCP call, not the relay's, and marks a failure", () => {
    const { unmount } = renderWith(value(true, call('webmcp-x-1')));
    expect(screen.getByTestId('browser-agents-last').textContent).toBe('Last call: add_page');
    unmount();
    const r = renderWith(value(true, call('relay-1')));
    expect(screen.queryByTestId('browser-agents-last')).toBeNull();
    r.unmount();
    renderWith(value(true, call('webmcp-x-2', false)));
    expect(screen.getByTestId('browser-agents-last').textContent).toBe('Last call: add_page (failed)');
  });

  it('working while a browser agent edits', () => {
    renderWith(value(true, call('webmcp-x-3')));
    act(() => noteAgentActivity({ projectId: 'p', action: 'add_page' }));
    expect(screen.getByTestId('browser-agents').dataset.state).toBe('working');
    expect(screen.getByText('Browser agent: working')).toBeTruthy();
  });
});

describe('BrowserAgentPill', () => {
  it('hidden unless WebMCP is on', () => {
    renderWith(value(false), <BrowserAgentPill onClick={() => {}} />);
    expect(screen.queryByTestId('browser-agent-pill')).toBeNull();
  });

  it('says "Browser agent", then what the agent is editing', () => {
    renderWith(value(true, call('webmcp-x-4')), <BrowserAgentPill onClick={() => {}} />);
    expect(screen.getByTestId('browser-agent-pill').textContent).toContain('Browser agent');
    act(() => noteAgentActivity({ projectId: 'p', action: 'add_page', file: 'src/pages/pricing.astro' }));
    expect(screen.getByTestId('browser-agent-pill').textContent).toContain('Agent · pricing.astro');
  });
});
