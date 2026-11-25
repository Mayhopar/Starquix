/** A task handed to the agent from elsewhere (the import report's "Fix with AI", `sq:ai-prompt`): the AI panel opens
 *  with the task in the composer — after any draft, never over it — and nothing is sent. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { Footer } from './Footer';

const { setActiveTool } = vi.hoisted(() => ({ setActiveTool: vi.fn() }));
let toolState = { activeTool: 'select', isPreview: false };
let aiState = { isGenerating: false };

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
  useTool: () => ({ ...toolState, setActiveTool, setPreview: vi.fn() }),
}));
vi.mock('@/hooks/useCoverCapture', () => ({ useCoverCapture: () => ({ captureScreenshot: vi.fn() }) }));
vi.mock('@/ai/AIContext', () => ({
  useAI: () => ({
    ...aiState,
    error: null,
    contextElements: [],
    config: { apiKey: '' },
    messages: [],
    sessions: [{ id: 'chat-1', messages: [] }],
    activeSessionId: 'chat-1',
    removeContextElement: vi.fn(),
    clearContextElements: vi.fn(),
    newSession: vi.fn(),
    switchSession: vi.fn(),
    closeSession: vi.fn(),
  }),
}));
const { submitAgentPrompt } = vi.hoisted(() => ({ submitAgentPrompt: vi.fn() }));
vi.mock('@/ai/hooks/useAIAgent', () => ({
  useAIAgent: () => ({ submitAgentPrompt, cancelGeneration: vi.fn() }),
}));
vi.mock('@/utils/serverMode', () => ({
  getDevPreviewMode: () => 'wc',
  cycleDevPreviewMode: vi.fn(),
}));
vi.mock('./AISettings', () => ({ AISettings: () => null }));
vi.mock('./AISettingsButton', () => ({ AISettingsButton: () => null }));
vi.mock('@/components/Terminal/TerminalView', () => ({ TerminalView: () => <div data-testid="terminal-view" /> }));

const send = (prompt: unknown) => act(() => { window.dispatchEvent(new CustomEvent('sq:ai-prompt', { detail: { prompt } })); });
const composer = () => screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;

beforeEach(() => { setActiveTool.mockClear(); submitAgentPrompt.mockClear(); toolState = { activeTool: 'select', isPreview: false }; aiState = { isGenerating: false }; });
afterEach(() => { vi.unstubAllGlobals(); });

describe('Footer: a task handed to the agent', () => {
  it('opens the AI panel with the task in the composer; nothing is sent', async () => {
    render(<Footer projectId="browser_test" onOpenModal={vi.fn()} onExport={vi.fn()} onDeploy={vi.fn()} onHome={vi.fn()} />);
    send('Rebuild the menu');
    expect(setActiveTool).toHaveBeenCalledWith('ai');
    await waitFor(() => expect(composer().value).toBe('Rebuild the menu'));
    expect(submitAgentPrompt).not.toHaveBeenCalled();
  });

  it('a draft stays: the task comes after it', async () => {
    render(<Footer projectId="browser_test" onOpenModal={vi.fn()} onExport={vi.fn()} onDeploy={vi.fn()} onHome={vi.fn()} />);
    send('Rebuild the menu');
    await waitFor(() => expect(composer().value).toBe('Rebuild the menu'));
    fireEvent.change(composer(), { target: { value: 'My own note' } });
    send('Rebuild the slider');
    await waitFor(() => expect(composer().value).toBe('My own note\n\nRebuild the slider'));
  });

  it('ignores an event without a task', () => {
    render(<Footer projectId="browser_test" onOpenModal={vi.fn()} onExport={vi.fn()} onDeploy={vi.fn()} onHome={vi.fn()} />);
    send(42);
    send('  ');
    expect(setActiveTool).not.toHaveBeenCalled();
  });

  it('a task sent to a coding agent opens the Terminal', async () => {
    render(<Footer projectId="browser_test" onOpenModal={vi.fn()} onExport={vi.fn()} onDeploy={vi.fn()} onHome={vi.fn()} />);
    act(() => { window.dispatchEvent(new CustomEvent('sq:open-terminal')); });
    await waitFor(() => expect(screen.getByTestId('terminal-view')).toBeTruthy());
  });
});
