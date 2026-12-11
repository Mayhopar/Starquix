import { describe, it, expect, vi } from 'vitest';
import { createDispatcher } from '../dispatcher';
import { registerWebMcpTools, getModelContext, type ModelContextLike, type WebMcpTool } from '../webMcp';
import type { Callable, Catalogue } from '../catalogue';

function catalogue(tools: Record<string, Partial<Callable>>): Catalogue {
  const callables = new Map<string, Callable>();
  for (const [name, c] of Object.entries(tools)) {
    callables.set(name, {
      mutating: false,
      validate: async a => ({ ok: true, value: (a ?? {}) as Record<string, unknown> }),
      execute: async () => ({ success: true }),
      ...c,
    });
  }
  return { callables, descriptors: () => [...callables.keys()].map(name => ({ name, description: `${name} tool`, inputSchema: { type: 'object' } })) };
}

/** 'signal' = Chrome today (Promise return, AbortSignal unregisters); 'handle' = older polyfills. */
function fakeModelContext(shape: 'signal' | 'handle' = 'signal') {
  const tools = new Map<string, WebMcpTool>();
  const mc: ModelContextLike = {
    registerTool: vi.fn((tool: WebMcpTool, opts?: { signal?: AbortSignal }) => {
      tools.set(tool.name, tool);
      if (shape === 'handle') return { unregister: () => tools.delete(tool.name) };
      opts?.signal?.addEventListener('abort', () => tools.delete(tool.name));
      return Promise.resolve();
    }),
  };
  return { mc, tools };
}

function setup(cat: Catalogue, flush = vi.fn(async () => {})) {
  const dispatcher = createDispatcher({ getCatalogue: () => cat, flush });
  const { mc, tools } = fakeModelContext();
  const onCall = vi.fn();
  const off = registerWebMcpTools({ modelContext: mc, dispatcher, descriptors: cat.descriptors(), readOnly: new Set(['read_file']), onCall });
  return { tools, onCall, off, flush, dispatcher };
}

describe('WebMCP layer', () => {
  it('registers every tool but deploy_project, read-only ones annotated', () => {
    const { tools } = setup(catalogue({ read_file: {}, add_page: { mutating: true }, deploy_project: {} }));
    expect([...tools.keys()].sort()).toEqual(['add_page', 'read_file']);
    expect(tools.get('read_file')!.annotations).toEqual({ readOnlyHint: true });
    expect(tools.get('add_page')!.annotations).toBeUndefined();
    expect(tools.get('add_page')!.description).toBe('add_page tool');
  });

  it('runs a call through the dispatcher: the plain result, flush after a mutating call, reported', async () => {
    const execute = vi.fn(async () => ({ success: true, path: 'src/pages/a.astro' }));
    const { tools, onCall, flush } = setup(catalogue({ add_page: { mutating: true, execute } }));
    const r = await tools.get('add_page')!.execute({ title: 'A' });
    expect(execute).toHaveBeenCalledWith({ title: 'A' });
    expect(r).toEqual({ success: true, path: 'src/pages/a.astro' });
    expect(flush).toHaveBeenCalledTimes(1);
    expect(onCall).toHaveBeenCalledWith(expect.objectContaining({ name: 'add_page', ok: true, mutating: true, id: expect.stringMatching(/^webmcp-/) }));
  });

  it('returns failures as { error, message } (a throw reaches the agent as a bare "Tool execution failed.")', async () => {
    const { tools, onCall } = setup(catalogue({
      bad_args: { validate: async () => ({ ok: false, message: 'title: required' }) },
      refused: { execute: async () => ({ success: false, message: 'nope' }) },
      throws: { execute: async () => { throw new Error('boom'); } },
    }));
    expect(await tools.get('bad_args')!.execute({})).toEqual({ error: 'INVALID_ARGS', message: 'title: required' });
    expect(await tools.get('refused')!.execute({})).toEqual({ error: 'TOOL_FAILED', message: 'nope' });
    expect(await tools.get('throws')!.execute({})).toEqual({ error: 'TOOL_FAILED', message: 'boom' });
    expect(onCall).toHaveBeenCalledWith(expect.objectContaining({ ok: false, error: 'INVALID_ARGS: title: required' }));
  });

  it('shares one queue with the other transport: calls never overlap', async () => {
    const order: string[] = [];
    let release!: () => void;
    const slow = new Promise<void>(r => { release = r; });
    const cat = catalogue({
      slow: { execute: async () => { order.push('slow:start'); await slow; order.push('slow:end'); return {}; } },
      fast: { execute: async () => { order.push('fast'); return {}; } },
    });
    const { tools, dispatcher } = setup(cat);
    const relayCall = dispatcher.run('slow', {});       // as the relay session would
    const webCall = tools.get('fast')!.execute({});     // a WebMCP call arriving meanwhile
    await new Promise(r => setTimeout(r, 0));
    expect(order).toEqual(['slow:start']);
    release();
    await Promise.all([relayCall, webCall]);
    expect(order).toEqual(['slow:start', 'slow:end', 'fast']);
  });

  it('unregisters on teardown, whatever shape the API takes', () => {
    for (const shape of ['signal', 'handle'] as const) {
      const { mc, tools } = fakeModelContext(shape);
      const cat = catalogue({ a: {}, b: {} });
      const off = registerWebMcpTools({ modelContext: mc, dispatcher: createDispatcher({ getCatalogue: () => cat, flush: async () => {} }), descriptors: cat.descriptors() });
      expect(tools.size).toBe(2);
      off();
      expect(tools.size, shape).toBe(0);
    }
  });

  it('a refused registration (thrown or rejected) skips that tool, keeps the rest, and says so', async () => {
    const cat = catalogue({ a: {}, b: {}, c: {} });
    const registered: string[] = [];
    const mc: ModelContextLike = { registerTool: t => {
      if (t.name === 'a') throw new Error('dup');
      if (t.name === 'b') return Promise.reject(new TypeError('bad schema'));
      registered.push(t.name); return Promise.resolve();
    } };
    const onRefused = vi.fn();
    registerWebMcpTools({ modelContext: mc, dispatcher: createDispatcher({ getCatalogue: () => cat, flush: async () => {} }), descriptors: cat.descriptors(), onRefused });
    await new Promise(r => setTimeout(r, 0));
    expect(registered).toEqual(['c']);
    expect(onRefused.mock.calls.map(c => c[0])).toEqual(['a', 'b']);
  });

  it('a call still waiting for the project after teardown is dropped unrun', async () => {
    const execute = vi.fn(async () => ({}));
    const cat = catalogue({ a: { execute } });
    let ready = false;
    const dispatcher = createDispatcher({ getCatalogue: () => cat, flush: async () => {}, isReady: async () => ({ ready }) });
    const { mc, tools } = fakeModelContext('handle');
    const off = registerWebMcpTools({ modelContext: mc, dispatcher, descriptors: cat.descriptors() });
    const pending = tools.get('a')!.execute({});
    await new Promise(r => setTimeout(r, 0)); // the first readiness check has said no
    off();
    ready = true;
    expect(await pending).toMatchObject({ error: 'DISCONNECTED' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('getModelContext finds document.modelContext (Chrome 150+), else the old navigator.modelContext', () => {
    const set = (o: object, v: unknown) => Object.defineProperty(o, 'modelContext', { value: v, configurable: true });
    const unset = (o: object) => { delete (o as { modelContext?: unknown }).modelContext; };
    expect(getModelContext()).toBeNull();
    const onDoc = { registerTool: () => Promise.resolve() };
    const onNav = { registerTool: () => undefined };
    try {
      set(navigator, onNav);
      expect(getModelContext()).toBe(onNav);
      set(document, onDoc);
      expect(getModelContext()).toBe(onDoc);
      set(document, {}); set(navigator, {});
      expect(getModelContext()).toBeNull(); // no registerTool: not WebMCP
    } finally { unset(document); unset(navigator); }
  });
});
