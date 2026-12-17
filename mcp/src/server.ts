// MCP server (stdio side). Forwards tools/list + tools/call to the paired tab
// through the TabBridge; adds ONE relay-owned tool, starquix_status, so an
// agent can always learn why the catalogue is empty.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { BridgeError, PAIR_INSTRUCTIONS, type TabBridge } from './tabBridge.js';
import { noCatalogueCache, type CatalogueCache } from './catalogueCache.js';

const STATUS_TOOL = {
  name: 'starquix_status',
  description: 'Report whether a Starquix editor tab is paired and which project it has open. Call this first if other tools are missing. When Starquix is not running, the answer says how to start it and where to get it.',
  inputSchema: { type: 'object' as const, properties: {}, additionalProperties: false },
};

/** Sent once at connect; clients such as Claude Code put it in the agent's system prompt,
 *  so files the agent writes with its own tools follow the same formats the editor reads. */
export const SERVER_INSTRUCTIONS = `You are working in a Starquix project. Starquix is a desktop editor for Astro + Tailwind websites; the user sees the site live on a canvas. Read AGENTS.md in the project folder (About this site, When to ask). The user keeps editing everything you write in it, so only formats it reads work.
- Call get_project first. Its designGuide holds the editor's rules (Tailwind classes only, no style="" or <style>/<script>, the component shapes its canvas can edit, the project's design variables, the user's active style). Follow it for every file you write, also with your own file tools.
- Prefer these tools over your own file edits: they check the format, keep the open editor in sync, and ⌘Z undoes them.
- Blog posts: create_post / update_post. A post is one .mdx file in src/content/<collection>/. Frontmatter values are strings, using the collection's fields (read_collections). The body is Markdown that must also parse as MDX: self-close void tags (<br />, <img />, <hr />), write comments as {/* */} and never <!-- -->, escape a literal { or } as \\{ \\}. Images are Markdown: ![alt text](url). Column or colored layouts use <Stack> exactly as the create_post body field describes. Add no imports and no other components.`;

export type BridgeLike = Pick<TabBridge, 'isPaired' | 'listTools' | 'callTool' | 'pairedProject' | 'onPairChange'>;

/** generate_image is the only long-running tool (provider round-trip). */
export function callTimeoutFor(name: string): number {
  return name === 'generate_image' ? 180_000 : 60_000;
}

function errorResult(e: unknown) {
  const code = e instanceof BridgeError ? e.code : 'TOOL_FAILED';
  const message = e instanceof Error ? e.message : String(e);
  return { isError: true, content: [{ type: 'text' as const, text: `${code}: ${message}` }] };
}

export function createMcpServer(bridge: BridgeLike, cache: CatalogueCache = noCatalogueCache) {
  const server = new Server({ name: 'starquix', version: '0.1.0' }, { capabilities: { tools: { listChanged: true } }, instructions: SERVER_INSTRUCTIONS });

  // The client (Claude Code) lists tools at startup, BEFORE the tab re-pairs
  // (the editor dials back a few seconds after the relay restarts). Without
  // this notification its catalogue stays frozen at starquix_status only.
  bridge.onPairChange(() => { void server.sendToolListChanged().catch(() => {}); });

  // Unpaired: serve the last catalogue a tab gave us (calls then answer
  // NOT_CONNECTED with the pairing steps) so a client that lists only once
  // still sees every tool. Paired: the live catalogue, and refresh the cache.
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    if (!bridge.isPaired()) return { tools: [STATUS_TOOL, ...cache.load()] };
    try {
      const tools = await bridge.listTools();
      cache.save(tools);
      return { tools: [STATUS_TOOL, ...tools] };
    } catch { return { tools: [STATUS_TOOL, ...cache.load()] }; }
  });

  server.setRequestHandler(CallToolRequestSchema, async req => {
    const { name, arguments: args = {} } = req.params;
    if (name === 'starquix_status') {
      const text = bridge.isPaired()
        ? `CONNECTED: ${JSON.stringify(bridge.pairedProject() ?? {})}`
        : `NOT_CONNECTED: ${PAIR_INSTRUCTIONS}`;
      return { content: [{ type: 'text', text }] };
    }
    try {
      const result = await bridge.callTool(name, args as Record<string, unknown>, callTimeoutFor(name));
      const failed = typeof result === 'object' && result !== null && (result as { success?: unknown }).success === false;
      return { isError: failed || undefined, content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (e) { return errorResult(e); }
  });

  return server;
}
