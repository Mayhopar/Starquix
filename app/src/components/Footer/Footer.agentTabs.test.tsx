// The AI tab's agent tabs: Stop, the Terminal pill, the approval card and the + menu reach the agent's own calls.
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { Footer } from './Footer';
import { OFF, type AgentState } from '@/ai/agentSessions';

const ai = vi.hoisted(() => ({
  cancelAgent: vi.fn(), cancelGeneration: vi.fn(), setAgentView: vi.fn(), answerAgentPermission: vi.fn(),
  startAgent: vi.fn(), newSession: vi.fn(), sendAgentPrompt: vi.fn(), closeTab: vi.fn(), desktop: false,
}));
let tab: { id: string; kind?: string; sessionId?: string; view?: string; agent?: AgentState; messages: [] };

vi.mock('@/assets/icons', () => {
  const Stub = (props: Record<string, unknown>) => React.createElement('span', props);
  return new Proxy({}, {
    get: (_t, prop) => (prop === 'then' ? undefined : Stub),
    has: () => true,
  });
});
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/hooks', () => ({ useTheme: () => ({ isDark: false, setTheme: vi.fn() }) }));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ undo: vi.fn(), redo: vi.fn() }) }));
vi.mock('@/context', () => ({
  useTool: () => ({ activeTool: 'ai', setActiveTool: vi.fn(), isPreview: false, setPreview: vi.fn() }),
}));
vi.mock('@/hooks/useCoverCapture', () => ({ useCoverCapture: () => ({ captureScreenshot: vi.fn() }) }));
vi.mock('@/ai/AIContext', () => ({
  useAI: () => ({
    isGenerating: false,
    error: null,
    contextElements: [],
    config: { apiKey: '' },
    messages: [],
    sessions: [tab],
    activeSessionId: tab.id,
    removeContextElement: vi.fn(),
    clearContextElements: vi.fn(),
    switchSession: vi.fn(),
    ...ai,
  }),
}));
vi.mock('@/ai/hooks/useAIAgent', () => ({
  useAIAgent: () => ({ submitAgentPrompt: vi.fn(), cancelGeneration: ai.cancelGeneration }),
}));
vi.mock('@/services/desktopDriver', async orig => ({ ...(await orig<object>()), isDesktop: () => ai.desktop }));
vi.mock('@/utils/serverMode', () => ({
  getDevPreviewMode: () => 'wc',
  cycleDevPreviewMode: vi.fn(),
}));
vi.mock('./AISettings', () => ({ AISettings: ({ isOpen, initialTab }: { isOpen: boolean; initialTab: string }) =>
  (isOpen ? <div data-testid="ai-settings">{initialTab}</div> : null) }));
vi.mock('./AISettingsButton', () => ({ AISettingsButton: () => null }));
vi.mock('@/components/Terminal/TerminalView', () => ({ TerminalView: () => <div data-testid="terminal-view" /> }));

const renderFooter = () => render(<Footer projectId="browser_test" onOpenModal={vi.fn()} onExport={vi.fn()} onDeploy={vi.fn()} />);

beforeEach(() => {
  vi.clearAllMocks();
  ai.desktop = false;
  Element.prototype.scrollIntoView = vi.fn();
  tab = { id: 'c1', kind: 'claude', sessionId: 's', view: 'chat', agent: { ...OFF, status: 'working' }, messages: [] };
});

it('a tab shows its agent working, or a dot when it waits on the user, where its close button goes', () => {
  const view = renderFooter();
  expect(screen.getByTestId('tab-busy')).toBeInTheDocument();
  tab = { ...tab, agent: { ...OFF, status: 'working', permission: { id: 'p1', title: 'Run ls?', options: [] } } };
  view.rerender(<Footer projectId="browser_test" onOpenModal={vi.fn()} onExport={vi.fn()} onDeploy={vi.fn()} />);
  expect(screen.getByTestId('tab-ask')).toBeInTheDocument();
  tab = { ...tab, agent: { ...OFF, status: 'idle' } };
  view.rerender(<Footer projectId="browser_test" onOpenModal={vi.fn()} onExport={vi.fn()} onDeploy={vi.fn()} />);
  expect(screen.queryByTestId('tab-busy')).toBeNull();
  expect(screen.queryByTestId('tab-ask')).toBeNull();
});

it('Stop cancels the agent turn, not the built-in run', () => {
  renderFooter();
  expect(screen.getByTestId('chat-working')).toHaveTextContent('Working for 0s'); // Paradev's live line, no box
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(ai.cancelAgent).toHaveBeenCalledWith(tab);
  expect(ai.cancelGeneration).not.toHaveBeenCalled();
});

it('the Terminal pill waits for the turn, then opens the same session in a terminal', () => {
  const { unmount } = renderFooter();
  expect(screen.getByRole('button', { name: 'Terminal' })).toBeDisabled();
  unmount();
  tab.agent = { ...OFF, status: 'idle' };
  renderFooter();
  fireEvent.click(screen.getByRole('button', { name: 'Terminal' }));
  expect(ai.setAgentView).toHaveBeenCalledWith(tab, 'terminal');
});

it('an approval option answers the agent', () => {
  tab.agent = { ...OFF, status: 'working', permission: { id: 'p1', title: 'Run ls?', options: [{ optionId: 'ok', name: 'Allow', kind: 'allow_once' }] } };
  renderFooter();
  fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
  expect(ai.answerAgentPermission).toHaveBeenCalledWith(tab, 'ok');
});

it('a prompt typed while the agent starts waits, then goes out once it is ready', () => {
  tab.agent = { ...OFF, status: 'starting' };
  const view = renderFooter();
  const box = screen.getByRole('textbox', { name: 'Message' });
  fireEvent.change(box, { target: { value: 'hello' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(ai.sendAgentPrompt).not.toHaveBeenCalled();
  expect(screen.getByTestId('chat-queued')).toHaveTextContent('hello');
  // "Starting…" is the transcript's last item, under the queued prompt: it scrolls with the chat, never over it.
  const list = screen.getByTestId('chat-messages');
  expect(list.lastElementChild).toHaveTextContent(/^Starting .+…$/);
  tab = { ...tab, agent: { ...OFF, status: 'idle' } };
  view.rerender(<Footer projectId="browser_test" onOpenModal={vi.fn()} onExport={vi.fn()} onDeploy={vi.fn()} />);
  expect(ai.sendAgentPrompt).toHaveBeenCalledWith(tab, 'hello', []);
});

it('on desktop a blank chat offers the agents; a pick opens that tab in its place', () => {
  ai.desktop = true;
  tab = { id: 'b1', messages: [] };
  renderFooter();
  const launcher = screen.getByRole('group', { name: 'Start with' });
  expect([...launcher.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Claude', 'Codex', 'OpenCode', 'Starquix AI', 'Terminal']);
  expect(screen.queryByText('Connect an AI provider to continue.')).toBeNull(); // no banner: the buttons are the way in
  fireEvent.click(screen.getByRole('button', { name: 'Starquix AI' })); // no key yet: its settings, where the key goes
  expect(screen.getByTestId('ai-settings')).toHaveTextContent('api');
  fireEvent.click(screen.getByRole('button', { name: 'Codex' }));
  expect(ai.newSession).toHaveBeenCalledWith('codex');
  expect(ai.closeTab).toHaveBeenCalledWith(tab);
  fireEvent.click(screen.getAllByRole('button', { name: 'New chat' }).at(-1)!);
  expect(ai.newSession).toHaveBeenLastCalledWith(); // + opens a blank tab: its launcher picks the agent
});

it('on the web the + adds a Starquix AI chat, and a blank chat has no launcher', () => {
  tab = { id: 'b1', messages: [] };
  renderFooter();
  expect(screen.queryByRole('group', { name: 'Start with' })).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: 'New chat' }).at(-1)!);
  expect(ai.newSession).toHaveBeenCalledWith();
  expect(screen.queryByRole('menuitem')).toBeNull();
});
