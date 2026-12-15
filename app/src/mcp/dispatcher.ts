// Transport-free tool dispatch shared by the relay session (session.ts) and the
// WebMCP layer (webMcp.ts). Every call: serialized → readiness gate → fresh
// catalogue (fresh ctx + batch guard = ONE undo step per call) → validate →
// execute → flush() after a mutating call so files are true before the result
// returns. One dispatcher per editor = one queue, whichever transport the call
// came on.
import type { McpErrorCode } from './protocol';
import type { Catalogue } from './catalogue';

export interface DispatcherOptions {
  /** Built per call so selection/breakpoint are fresh and each call gets its own batch guard. */
  getCatalogue: () => Catalogue;
  /** Persist files after a mutating call. */
  flush: () => Promise<void>;
  /** Readiness probe (project instance running). Absent = always ready. A call made
   *  while not ready waits for it (polled) — never refused — up to readyWaitMs from its arrival. */
  isReady?: () => Promise<{ ready: boolean; reason?: string }>;
  readyWaitMs?: number;
}

export interface RunOptions {
  /** True = the link this call came on closed while it waited: drop it unrun. */
  isCancelled?: () => boolean;
}

export interface CallOutcome { result: unknown; mutating: boolean }

export interface Dispatcher {
  /** Resolves null when the call was cancelled before it ran. Throws DispatchError. */
  run(name: string, args: Record<string, unknown>, opts?: RunOptions): Promise<CallOutcome | null>;
}

// Under the relay's 60 s per-call timeout (mcp/src/server.ts callTimeoutFor): the agent
// always gets THIS answer, and a call the relay already gave up on never runs late.
export const READY_WAIT_MS = 55_000;
const READY_POLL_MS = 250;

export class DispatchError extends Error {
  constructor(public code: McpErrorCode, message: string) { super(message); this.name = 'DispatchError'; }
}

export function createDispatcher(opts: DispatcherOptions): Dispatcher {
  let queue: Promise<unknown> = Promise.resolve();

  async function waitReady(deadline: number, isCancelled?: () => boolean): Promise<boolean> {
    if (!opts.isReady) return true;
    for (;;) {
      const r = await opts.isReady();
      if (r.ready) return true;
      if (Date.now() >= deadline) throw new DispatchError('NOT_CONNECTED', `The project did not start in time${r.reason ? ` (last state: ${r.reason})` : ''}.`);
      await new Promise(res => setTimeout(res, READY_POLL_MS));
      if (isCancelled?.()) return false;
    }
  }

  async function call(name: string, args: Record<string, unknown>): Promise<CallOutcome> {
    // A fresh catalogue per call = a fresh batch guard = one undo step per
    // call (the chat batches a whole run; MCP has no run boundary).
    const callable = opts.getCatalogue().callables.get(name);
    if (!callable) throw new DispatchError('TOOL_FAILED', `Unknown tool: ${name}`);
    const v = await callable.validate(args);
    if (!v.ok) throw new DispatchError('INVALID_ARGS', v.message);
    let result: unknown;
    try { result = await callable.execute(v.value); }
    catch (e) { throw new DispatchError('TOOL_FAILED', errMessage(e)); }
    if (isRecord(result) && result.success === false) {
      const message = typeof result.message === 'string' ? result.message : 'Tool failed';
      throw new DispatchError(result.needsConfirmation === true ? 'NEEDS_CONFIRMATION' : 'TOOL_FAILED', message);
    }
    // Files are truth: persist before the result returns so a read after a write sees it.
    if (callable.mutating) await opts.flush();
    return { result, mutating: callable.mutating };
  }

  return {
    run(name, args, runOpts = {}) {
      const deadline = Date.now() + (opts.readyWaitMs ?? READY_WAIT_MS); // from arrival: the caller's clock
      // Serialize: one call at a time, in arrival order, across transports.
      const p = queue.then(async () => {
        if (!(await waitReady(deadline, runOpts.isCancelled))) return null;
        return call(name, args);
      });
      queue = p.catch(() => {});
      return p;
    },
  };
}

export function isRecord(v: unknown): v is Record<string, unknown> { return typeof v === 'object' && v !== null; }
export function errMessage(e: unknown): string { return e instanceof Error ? e.message : String(e); }
