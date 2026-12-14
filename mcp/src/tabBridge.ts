// Loopback WebSocket server the editor tabs dial. Holds one paired tab per project (desktop project tabs, owner
// 2026-12-13): token check on hello, request/response by id, per-call timeout, DISCONNECTED for in-flight calls when
// their tab drops. A call names its project (the agent's folder, cli.ts) or goes to the tab that paired last. Holds no
// editor logic.
import { WebSocketServer, type WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import { CLOSE_REPLACED, PROTOCOL_VERSION, type McpErrorCode, type RelayRequest, type TabResponse, type ToolDescriptor } from './protocol.js';

export class BridgeError extends Error {
  constructor(public code: McpErrorCode, message: string) { super(message); this.name = 'BridgeError'; }
}

/** Where to get Starquix. The tag counts site visits that came from an agent. */
const GET_STARQUIX = 'https://starquix.app/?utm_source=starquix-mcp&utm_medium=agent&utm_campaign=agent-plugin';
export const PAIR_INSTRUCTIONS = `Open the Starquix app and a project in it — it pairs by itself (AI Settings → MCP shows the light). Not the desktop app? Open AI Settings → MCP and run the command it shows (\`starquix-mcp pair --code …\`). No Starquix yet? It is free and open source: ${GET_STARQUIX}`;

const notConnected = () => new BridgeError('NOT_CONNECTED', `No Starquix editor tab is paired. ${PAIR_INSTRUCTIONS}`);
/** The agent works in a project folder whose project has no tab: never another project's tab. */
const notOpen = (name: string | undefined) => new BridgeError('NOT_CONNECTED',
  `${name ? `"${name}"` : 'The project in this folder'} isn't open in Starquix. Open it in the app to continue.`);

/** Omit distributes over the RelayRequest union (a plain Omit collapses it to shared keys). */
type RelayRequestBody = RelayRequest extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never;

type Pending = { resolve: (r: TabResponse) => void; reject: (e: BridgeError) => void; timer: NodeJS.Timeout; ws: WebSocket };
export type PairedProject = { projectId: string; projectName: string };

export interface TabBridgeOptions {
  token: string;
  /** Loopback port; default 0 = ephemeral. Dev-only pin so a restart keeps the same connect code. */
  port?: number;
  /** Default per-call timeout (ms). callTool() may override per call. */
  callTimeoutMs?: number;
  onLog?: (line: string) => void;
}

export class TabBridge {
  private wss: WebSocketServer | null = null;
  /** By project id; Map order = pairing order, so the last entry paired last. */
  private tabs = new Map<string, WebSocket>();
  /** Every project that paired once, also after its tab closed (the "isn't open" message names it). */
  private names = new Map<string, string>();
  private pending = new Map<string, Pending>();
  private pairListeners: Array<(paired: boolean) => void> = [];

  constructor(private opts: TabBridgeOptions) {}

  /** Fires with `true` when a tab pairs and `false` when it drops. */
  onPairChange(cb: (paired: boolean) => void) { this.pairListeners.push(cb); }
  private emitPair(paired: boolean) { for (const cb of this.pairListeners) cb(paired); }

  listen(): Promise<number> {
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({ host: '127.0.0.1', port: this.opts.port ?? 0 });
      this.wss = wss;
      wss.once('error', reject);
      wss.once('listening', () => resolve(this.address().port));
      wss.on('connection', ws => this.onConnection(ws));
    });
  }

  address(): { address: string; port: number } {
    return this.wss!.address() as { address: string; port: number };
  }
  /** `project` given: that project's id if its tab is paired. Omitted: the project that paired last. */
  private paired(project?: string) { return project ? (this.tabs.has(project) ? project : undefined) : [...this.tabs.keys()].at(-1); }
  private describe = (projectId: string): PairedProject => ({ projectId, projectName: this.names.get(projectId) ?? '' });
  pairedProject(project?: string): PairedProject | null { const id = this.paired(project); return id === undefined ? null : this.describe(id); }
  pairedProjects(): PairedProject[] { return [...this.tabs.keys()].map(this.describe); }
  isPaired(project?: string) { return this.paired(project) !== undefined; }

  private onConnection(ws: WebSocket) {
    const onHello = (raw: Buffer | string) => {
      let msg: { type?: string; token?: string; projectId?: unknown; projectName?: unknown };
      try { msg = JSON.parse(String(raw)); } catch { ws.close(); return; }
      if (msg?.type !== 'hello' || msg.token !== this.opts.token) { ws.close(); return; }
      const projectId = String(msg.projectId ?? ''); const projectName = String(msg.projectName ?? '');
      // A second tab of the SAME project with the RIGHT token takes over (the user opened the project again, or `pair`
      // opened it with ?mcp=): the old tab is dropped and its in-flight calls fail DISCONNECTED. Other projects' tabs
      // stay. A wrong token is still refused.
      const old = this.tabs.get(projectId);
      if (old) { this.opts.onLog?.('tab replaced by a new pairing'); this.onTabClosed(projectId, old); old.close(CLOSE_REPLACED, 'replaced by another tab'); }
      ws.off('message', onHello);
      this.tabs.delete(projectId); this.tabs.set(projectId, ws); // last in Map order: paired last
      this.names.set(projectId, projectName);
      this.opts.onLog?.(`paired: ${projectName} (${projectId})`);
      ws.send(JSON.stringify({ type: 'hello-ok', v: PROTOCOL_VERSION }));
      ws.on('message', m => this.onResponse(m as Buffer | string));
      ws.once('close', () => this.onTabClosed(projectId, ws));
      this.emitPair(true);
    };
    ws.on('message', onHello);
    ws.once('close', () => { ws.off('message', onHello); });
  }

  private onResponse(raw: Buffer | string) {
    let msg: TabResponse;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    const p = this.pending.get(msg.id);
    if (!p) return; // late reply after timeout: discard
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    p.resolve(msg);
  }

  private onTabClosed(projectId: string, ws: WebSocket) {
    if (this.tabs.get(projectId) !== ws) return; // already replaced or gone
    this.tabs.delete(projectId);
    this.opts.onLog?.('tab disconnected');
    for (const [id, p] of this.pending) {
      if (p.ws !== ws) continue;
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.reject(new BridgeError('DISCONNECTED', 'The editor tab disconnected mid-call. Reconnect and retry.'));
    }
    this.emitPair(this.tabs.size > 0);
  }

  private send(req: RelayRequestBody, timeoutMs: number, project?: string): Promise<TabResponse> {
    const paired = this.paired(project); const tab = paired === undefined ? undefined : this.tabs.get(paired);
    if (!tab) return Promise.reject(project ? notOpen(this.names.get(project)) : notConnected());
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BridgeError('TIMEOUT', `The editor tab did not answer within ${timeoutMs} ms.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, ws: tab });
      tab.send(JSON.stringify({ id, ...req }));
    });
  }

  async listTools(project?: string): Promise<ToolDescriptor[]> {
    const r = await this.send({ type: 'tools/list' }, this.opts.callTimeoutMs ?? 10_000, project);
    if ('error' in r) throw new BridgeError(r.error.code, r.error.message);
    if (!('tools' in r)) throw new BridgeError('TOOL_FAILED', 'Malformed tools/list reply');
    return r.tools;
  }

  async callTool(name: string, args: Record<string, unknown>, timeoutMs = this.opts.callTimeoutMs ?? 60_000, project?: string): Promise<unknown> {
    this.opts.onLog?.(`call ${name} ${JSON.stringify(args)}`);
    const r = await this.send({ type: 'tools/call', name, args }, timeoutMs, project);
    if ('error' in r) throw new BridgeError(r.error.code, r.error.message);
    if (!('result' in r)) throw new BridgeError('TOOL_FAILED', 'Malformed tools/call reply');
    return r.result;
  }

  close(): Promise<void> {
    return new Promise(resolve => {
      for (const c of this.wss?.clients ?? []) c.terminate();
      if (this.wss) this.wss.close(() => resolve()); else resolve();
    });
  }
}
