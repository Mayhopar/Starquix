// A custom endpoint: any OpenAI-compatible server (DeepSeek, a model server on this computer) at an address the user
// gives. Real `ai` SDK and provider — only the network is stubbed, so each request below is what leaves the app.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { generate, generateWithTools, resolveStepCap } from '../AIService';
import { AIRequestError } from '../failure';
import { customBaseURL, hasChatKey, type AIConfig } from '../types';

const custom = (over: Partial<AIConfig> = {}): AIConfig =>
  ({ provider: 'custom', apiKey: 'sk-x', model: 'my-model', baseURL: 'https://llm.example.com/v1', ...over });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('custom endpoint address', () => {
  it.each([
    ['https://api.deepseek.com', 'https://api.deepseek.com'],
    ['  https://api.deepseek.com/v1/ ', 'https://api.deepseek.com/v1'],
    ['https://api.deepseek.com/chat/completions', 'https://api.deepseek.com'], // pasted from provider docs
    ['http://localhost:1234/v1', 'http://localhost:1234/v1'],
    ['http://127.0.0.1:11434/v1', 'http://127.0.0.1:11434/v1'],
    ['http://[::1]:8080/v1', 'http://[::1]:8080/v1'],
  ])('accepts %j as %s', (raw, base) => expect(customBaseURL(raw)).toBe(base));

  it.each([
    '', 'api.deepseek.com', 'http://api.deepseek.com', 'http://192.168.1.5:1234/v1',
    'https://llm.example.com/v1?key=1', 'ftp://llm.example.com', 'javascript:alert(1)',
  ])('refuses %j: a key never travels in plain text off this computer', raw => expect(customBaseURL(raw)).toBeNull());
});

describe('can the chat run on a custom endpoint', () => {
  it('needs an accepted address and a model name; the key is optional', () => {
    expect(hasChatKey(custom())).toBe(true);
    expect(hasChatKey(custom({ apiKey: '', baseURL: 'http://localhost:1234/v1' }))).toBe(true);
    expect(hasChatKey(custom({ model: ' ' }))).toBe(false);
    expect(hasChatKey(custom({ baseURL: 'http://llm.example.com/v1' }))).toBe(false);
    expect(hasChatKey(custom({ baseURL: undefined }))).toBe(false);
  });

  it('the built-in providers still need only a key', () => {
    expect(hasChatKey({ provider: 'anthropic', apiKey: 'sk-ant-x' })).toBe(true);
    expect(hasChatKey({ provider: 'openrouter', apiKey: ' ' })).toBe(false);
  });
});

// --- an OpenAI-style answer stream: the least the SDK's chat parser accepts ---
const sse = (events: unknown[]) => events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n';
const chatReply = (delta: object, finish: string) => sse([
  { id: 'c1', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] },
  { id: 'c1', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: finish }] },
]);
const chatText = chatReply({ content: 'ok' }, 'stop');
const chatToolCall = chatReply({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'ping', arguments: '{}' } }] }, 'tool_calls');

type Sent = { url: string; headers: Headers; body: Record<string, unknown> };
/** Answer each request with the next reply; returns the requests as sent. */
function stubNetwork(replies: string[]): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: RequestInit) => {
    sent.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(init!.body as string) });
    return new Response(replies[sent.length - 1], { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }));
  return sent;
}

/** One agent run, wired like the chat: both observers on, so every fetch wrapper is in the chain. */
async function run(config: AIConfig, tools: ToolSet = {}): Promise<Error[]> {
  const errors: Error[] = [];
  await generateWithTools(config, [{ role: 'user', content: 'Hi' }], tools, {
    onText: () => {}, onToolCall: () => {}, onToolResult: () => {}, onComplete: () => {},
    onError: e => errors.push(e), onReasoning: () => {}, onRateLimit: () => {},
  });
  return errors;
}

const ping: ToolSet = { ping: tool({ description: 'Ping', inputSchema: z.object({}), execute: async () => ({ success: true }) }) };

describe('a chat run on a custom endpoint', () => {
  it('goes to <base>/chat/completions with the model name and the key', async () => {
    const sent = stubNetwork([chatText]);
    expect(await run(custom())).toEqual([]);
    expect(sent[0].url).toBe('https://llm.example.com/v1/chat/completions');
    expect(sent[0].headers.get('authorization')).toBe('Bearer sk-x');
    expect(sent[0].body.model).toBe('my-model');
    expect(sent[0].body).not.toHaveProperty('thinking');
  });

  it('runs tool steps in the chat completions format', async () => {
    const sent = stubNetwork([chatToolCall, chatText]);
    expect(await run(custom(), ping)).toEqual([]);
    expect(sent.map(s => s.url)).toEqual(Array(2).fill('https://llm.example.com/v1/chat/completions'));
  });

  // DeepSeek's thinking mode (on by default) answers 400 when a request with tools lacks the reasoning_content of
  // earlier assistant turns, and @ai-sdk/openai never sends it back (api-docs.deepseek.com/guides/thinking_mode, 2026-12-12).
  it('DeepSeek: every request asks for thinking off', async () => {
    const sent = stubNetwork([chatToolCall, chatText]);
    expect(await run(custom({ baseURL: 'https://api.deepseek.com', model: 'deepseek-flash' }), ping)).toEqual([]);
    expect(sent.map(s => s.url)).toEqual(Array(2).fill('https://api.deepseek.com/chat/completions'));
    expect(sent.map(s => s.body.thinking)).toEqual([{ type: 'disabled' }, { type: 'disabled' }]);
  });

  it('an address it may not use sends nothing, not even to OpenAI\'s default address', async () => {
    const sent = stubNetwork([chatText]);
    const errors = await run(custom({ baseURL: 'http://llm.example.com/v1' }));
    expect(sent).toEqual([]);
    expect(errors).toHaveLength(1);
    expect((errors[0] as AIRequestError).failure).toBe('configuration'); // "Add a provider connection in AI settings"
  });

  // generate() retries a failed SDK call with plain fetch; that retry must not pick OpenAI's address for a Custom key.
  it.each([['an address it may not use', 'http://llm.example.com/v1'], ['no address', undefined]])(
    'generate() with %s never sends the key to api.openai.com', async (_, baseURL) => {
      const sent = stubNetwork([chatText, chatText]);
      const errors: Error[] = [];
      await generate(custom({ baseURL }), [{ role: 'user', content: 'Hi' }], { onChunk: () => {}, onComplete: () => {}, onError: e => errors.push(e) });
      expect(sent.map(s => s.url)).toEqual([]);
      expect((errors[0] as AIRequestError).failure).toBe('configuration');
    });

  it('gets the full step budget: the user named the model on purpose', () => {
    expect(resolveStepCap(custom())).toBe(40);
  });
});
