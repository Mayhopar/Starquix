import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { AISettings } from './AISettings';
import { McpTestProvider, type McpContextValue } from '@/mcp/__tests__/mcpTestProvider';

const ai = vi.hoisted(() => ({ config: null as null | Record<string, unknown>, setConfig: vi.fn() }));
vi.mock('@/ai/AIContext', () => ({ useAI: () => ai }));
vi.mock('@/ai/AIService', () => ({ testConnection: vi.fn(async () => true) }));

function mcp(over: Partial<McpContextValue> = {}): McpContextValue {
  return { status: { state: 'waiting' }, lastCall: null, code: 'W6J.' + 'a'.repeat(24), newCode: vi.fn(), ...over };
}
const renderSettings = (m = mcp()) => render(<McpTestProvider value={m}><AISettings isOpen onClose={() => {}} /></McpTestProvider>);

describe('AISettings: the model form, the MCP prompt, then Images + the system prompt', () => {
  beforeEach(() => { ai.config = null; ai.setConfig.mockClear(); });
  afterEach(() => vi.unstubAllGlobals());

  it('one body: the provider/model/key form (no Ollama) AND the MCP prompt — no Mode switch', () => {
    renderSettings();
    expect(screen.getByLabelText('API key')).toBeInTheDocument();
    for (const p of ['Anthropic', 'OpenAI', 'OpenRouter', 'Custom']) expect(screen.getByRole('button', { name: p })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ollama' })).toBeNull();
    expect(screen.getByTestId('mcp-prompt')).toBeInTheDocument();
    expect(screen.queryByText('Mode')).toBeNull();
    expect(screen.queryByRole('button', { name: 'MCP' })).toBeNull();
  });

  it('Images (Pexels, image generation) save on their own', () => {
    renderSettings();
    const pexels = screen.getByLabelText('Pexels API key');
    fireEvent.change(pexels, { target: { value: 'px-123' } });
    fireEvent.blur(pexels);
    expect(ai.setConfig).toHaveBeenCalledWith(expect.objectContaining({ pexelsApiKey: 'px-123' }));
    ai.setConfig.mockClear();
  });

  it('the Prompt entry opens the system prompt (an MCP agent gets it via designGuide)', () => {
    render(<McpTestProvider value={mcp()}><AISettings isOpen onClose={() => {}} initialTab="prompts" /></McpTestProvider>);
    expect(screen.getByLabelText('System prompt')).toBeInTheDocument();
  });

  it('API Save keeps the Images keys (same config)', () => {
    ai.config = { provider: 'anthropic', apiKey: 'sk-ant-x', model: 'claude-sonnet-4-6', pexelsApiKey: 'px-1' };
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(ai.setConfig).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'sk-ant-x', pexelsApiKey: 'px-1' }));
  });

  // An OpenAI-compatible endpoint the user names (DeepSeek, a model server on this computer).
  it('Custom: base URL, typed model name and key; Save stores the cleaned address', () => {
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://api.deepseek.com/chat/completions' } });
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'deepseek-flash' } });
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'sk-x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(ai.setConfig).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'custom', baseURL: 'https://api.deepseek.com', model: 'deepseek-flash', apiKey: 'sk-x',
    }));
  });

  it('Custom: plain http off this computer cannot be saved and says why; on this computer no key is needed', () => {
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'local-model' } });
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'http://api.example.com/v1' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeDisabled();
    expect(screen.getByText(/https, or http on this computer/)).toHaveClass('text-error');
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'http://localhost:1234/v1' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeEnabled();
  });

  it('Custom never inherits another provider\'s key: it would go to the address typed here', () => {
    ai.config = { provider: 'anthropic', apiKey: 'sk-ant-x', model: 'claude-sonnet-4-6' };
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getByLabelText('API key')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://llm.example.com/v1' } });
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: ' my-model ' } }); // pasted with spaces
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(ai.setConfig).toHaveBeenCalledWith(expect.objectContaining({ provider: 'custom', apiKey: '', model: 'my-model' }));
  });

  it('a Custom key never leaves Custom: OpenRouter opens with an empty key and its model list fetch carries none', async () => {
    localStorage.clear(); // no cached OpenRouter models, so switching fetches them
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ data: [] })));
    vi.stubGlobal('fetch', fetchSpy);
    ai.config = { provider: 'custom', apiKey: 'sk-c', model: 'my-model', baseURL: 'https://llm.example.com/v1' };
    renderSettings();
    expect(screen.getByLabelText('API key')).toHaveValue('sk-c');
    fireEvent.click(screen.getByRole('button', { name: 'OpenRouter' }));
    expect(screen.getByLabelText('API key')).toHaveValue('');
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(JSON.stringify(fetchSpy.mock.calls)).not.toContain('sk-c');
    fireEvent.click(screen.getByRole('button', { name: 'OpenAI' }));
    expect(screen.getByLabelText('API key')).toHaveValue('');
  });

  it('a saved custom endpoint opens with its fields filled', () => {
    ai.config = { provider: 'custom', apiKey: '', model: 'local-model', baseURL: 'http://localhost:1234/v1' };
    renderSettings();
    expect(screen.getByLabelText('Base URL')).toHaveValue('http://localhost:1234/v1');
    expect(screen.getByLabelText('Model')).toHaveValue('local-model');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  const imageOptions = () => Array.from((screen.getByLabelText('Image generation') as HTMLSelectElement).options).map(o => o.text);

  // Owner 2026-11-08: an OpenRouter chat key + an "OpenRouter" image option that asked for a key read as "two keys".
  it('an OpenRouter chat key covers images: no second OpenRouter key on offer', () => {
    ai.config = { provider: 'openrouter', apiKey: 'sk-or-x' };
    renderSettings();
    expect(imageOptions()).toEqual(['Use my OpenRouter key', 'OpenAI (gpt-image-1)']);
  });

  it('a separate image key never makes an Anthropic chat key "cover" images', () => {
    ai.config = { provider: 'anthropic', apiKey: 'sk-ant-x', imageProvider: 'openai', imageApiKey: 'sk-img' };
    renderSettings();
    expect(imageOptions()[0]).toBe('None');
  });

  it('a saved separate key for the chat provider stays selectable', () => {
    ai.config = { provider: 'openrouter', apiKey: 'sk-or-x', imageProvider: 'openrouter', imageApiKey: 'sk-or-img' };
    renderSettings();
    expect(imageOptions()).toContain('OpenRouter (Gemini 2.5 Flash Image)');
  });
});
