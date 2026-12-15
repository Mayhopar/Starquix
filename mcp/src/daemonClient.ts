// Talks to a running daemon over its loopback control API. Implements the
// BridgeLike surface so the stdio MCP server can forward to the SAME pairing
// the CLI uses. onPairChange is a 2 s status poll (the daemon has no push).
import type { DaemonStatus } from './daemon.js';
import { BridgeError } from './tabBridge.js';
import type { ToolDescriptor, McpErrorCode } from './protocol.js';
import { loadIdentity, type DaemonIdentity } from './identity.js';
import fs from 'node:fs';
import path from 'node:path';

/** The Starquix project an agent works in: the nearest folder at or above `cwd` holding `.sq/seed-complete.json` (every
 *  desktop project has it; its folder is named by the project id, desktop/src/projects.mjs). None: undefined. */
export function projectFromCwd(cwd: string): string | undefined {
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.sq', 'seed-complete.json'))) return path.basename(dir);
    if (path.dirname(dir) === dir) return undefined;
  }
}

export class DaemonClient {
  private lastPaired: boolean | null = null;
  private listeners: Array<(paired: boolean) => void> = [];
  private poll: ReturnType<typeof setInterval> | null = null;
  private snapshot: DaemonStatus | null = null;

  /** `project`: the Starquix project the caller works in. Its calls and status reach that project's tab only. */
  constructor(private id: Pick<DaemonIdentity, 'token' | 'controlPort'>, private project?: string) {}

  /** Scoped to the project folder the process runs in (an agent started in the app's terminal), if any. */
  static fromDisk(project = projectFromCwd(process.cwd())): DaemonClient { return new DaemonClient(loadIdentity(), project); }
  private get query() { return this.project ? `?project=${encodeURIComponent(this.project)}` : ''; }

  private async request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const res = await fetch(`http://127.0.0.1:${this.id.controlPort}${path}`, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${this.id.token}`, 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const body = (await res.json()) as T & { error?: { code: McpErrorCode; message: string } };
    if (body.error) throw new BridgeError(body.error.code, body.error.message);
    return body;
  }

  /** The daemon's status, or null when no daemon answers on the recorded port. */
  async alive(): Promise<DaemonStatus | null> {
    try { return await this.status(); } catch { return null; }
  }
  async status(): Promise<DaemonStatus> { this.snapshot = await this.request<DaemonStatus>(`/status${this.query}`); return this.snapshot; }
  /** `browser: ''` clears the configured browser. */
  async configure(patch: { editorUrl?: string; browser?: string }): Promise<DaemonStatus> { return this.request<DaemonStatus>('/config', { method: 'POST', body: patch }); }
  async setEditorUrl(editorUrl: string): Promise<DaemonStatus> { return this.configure({ editorUrl }); }
  async shutdown(): Promise<void> { await this.request('/shutdown', { method: 'POST', body: {} }).catch(() => {}); }

  // BridgeLike — the stdio MCP server reads these.
  isPaired(): boolean { return this.snapshot?.paired ?? false; }
  pairedProject() { return this.snapshot?.project ?? null; }
  async listTools(): Promise<ToolDescriptor[]> { return (await this.request<{ tools: ToolDescriptor[] }>(`/tools${this.query}`)).tools; }
  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> { return (await this.request<{ result: unknown }>(`/call${this.query}`, { method: 'POST', body: { name, args } })).result; }
  onPairChange(cb: (paired: boolean) => void): void {
    this.listeners.push(cb);
    if (this.poll) return;
    this.poll = setInterval(() => {
      void this.status().then(s => {
        if (this.lastPaired !== null && s.paired !== this.lastPaired) for (const l of this.listeners) l(s.paired);
        this.lastPaired = s.paired;
      }).catch(() => {});
    }, 2000);
    this.poll.unref?.();
  }
  stop(): void { if (this.poll) clearInterval(this.poll); this.poll = null; }
}
