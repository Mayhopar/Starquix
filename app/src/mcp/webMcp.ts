// WebMCP (document.modelContext): registers the editor's tools on the page so
// an agent in the browser (the browser's own agent, an extension, a DevTools
// bridge) can call them with nothing installed. A thin layer over the same
// dispatcher the relay session uses: same tools, same validation, one undo step
// per call, flush before the result returns. Web demo only (see McpContext):
// any agent the browser admits can call these, with no pairing token.
//
// Shape per Chrome's WebMCP docs (developer.chrome.com/docs/ai/webmcp): the API
// lives on document (navigator.modelContext was removed in Chrome 152; still
// read as a fallback for older builds and polyfills), registerTool(tool,
// { signal }) may return a Promise, aborting the signal unregisters, and
// execute(input, { signal }) returns a plain JSON-serializable value. A failure
// is RETURNED as { error, message }, not thrown: Chrome hands an agent only
// "Tool execution failed." for a throw (seen in Chrome 158), and the agent needs
// the reason (INVALID_ARGS: …) to fix its call. A returned { unregister() }
// (older polyfills) is honoured too.
import type { McpErrorCode, ToolDescriptor } from './protocol';
import { DispatchError, errMessage, type Dispatcher } from './dispatcher';
import type { McpCallReport } from './session';

export interface WebMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
  execute: (input: Record<string, unknown>, opts?: { signal?: AbortSignal }) => Promise<unknown>;
}

export interface ModelContextLike {
  registerTool: (tool: WebMcpTool, opts?: { signal?: AbortSignal }) => unknown;
}

/** A failed call as the agent sees it: the relay's typed code and message. */
export interface WebMcpError { error: McpErrorCode; message: string }

let seq = 0; // module-wide: report ids stay unique across re-registrations

/** Tools a browser agent never gets in the demo. */
export const WEBMCP_EXCLUDED = new Set(['deploy_project']);

type WithModelContext = { modelContext?: Partial<ModelContextLike> } | undefined;

export function getModelContext(): ModelContextLike | null {
  const mc = (globalThis.document as unknown as WithModelContext)?.modelContext
    ?? (globalThis.navigator as unknown as WithModelContext)?.modelContext;
  return mc && typeof mc.registerTool === 'function' ? (mc as ModelContextLike) : null;
}

export interface RegisterWebMcpOptions {
  modelContext: ModelContextLike;
  dispatcher: Dispatcher;
  descriptors: ToolDescriptor[];
  /** Names of tools that only read (annotated readOnlyHint). */
  readOnly?: ReadonlySet<string>;
  onCall?: (r: McpCallReport) => void;
  /** A tool the browser refused (default: console.warn, so a refusal is never silent). */
  onRefused?: (name: string, error: unknown) => void;
}

/** Registers every descriptor (minus WEBMCP_EXCLUDED). Returns the unregister. */
export function registerWebMcpTools(o: RegisterWebMcpOptions): () => void {
  const abort = new AbortController();
  const undos: Array<() => void> = [];
  const refused = (name: string, e: unknown) => {
    if (abort.signal.aborted) return; // torn down meanwhile: not a refusal
    if (o.onRefused) o.onRefused(name, e);
    else console.warn(`[webmcp] the browser refused tool "${name}":`, e);
  };
  for (const d of o.descriptors) {
    if (WEBMCP_EXCLUDED.has(d.name)) continue;
    const tool: WebMcpTool = {
      name: d.name,
      description: d.description,
      inputSchema: d.inputSchema,
      ...(o.readOnly?.has(d.name) ? { annotations: { readOnlyHint: true } } : {}),
      execute: async input => {
        const id = `webmcp-${Date.now().toString(36)}-${++seq}`;
        const args = input ?? {};
        const at = Date.now();
        let outcome;
        try {
          outcome = await o.dispatcher.run(d.name, args, { isCancelled: () => abort.signal.aborted });
        } catch (e) {
          const code: McpErrorCode = e instanceof DispatchError ? e.code : 'TOOL_FAILED';
          const message = errMessage(e);
          o.onCall?.({ id, name: d.name, args, ok: false, error: `${code}: ${message}`, at });
          return { error: code, message } satisfies WebMcpError;
        }
        if (!outcome) return { error: 'DISCONNECTED', message: 'The editor closed this project while the call waited.' } satisfies WebMcpError;
        o.onCall?.({ id, name: d.name, args, ok: true, result: outcome.result, at, mutating: outcome.mutating });
        return outcome.result ?? null;
      },
    };
    // A refused tool (bad schema, duplicate…) is skipped; the rest still register.
    try {
      const reg = o.modelContext.registerTool(tool, { signal: abort.signal });
      if (isThenable(reg)) reg.then(undefined, e => refused(d.name, e));
      else if (reg && typeof (reg as { unregister?: unknown }).unregister === 'function') {
        const handle = reg as { unregister: () => void };
        undos.push(() => handle.unregister());
      }
    } catch (e) { refused(d.name, e); }
  }
  return () => {
    abort.abort();
    for (const u of undos) { try { u(); } catch { /* already gone */ } }
  };
}

function isThenable(v: unknown): v is PromiseLike<unknown> {
  return typeof v === 'object' && v !== null && typeof (v as { then?: unknown }).then === 'function';
}
