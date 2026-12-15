// Web demo, AI Settings: tells every visitor that an agent in the browser can edit the project through WebMCP
// (document.modelContext). Three states: on (with the agent's live activity and its last call), working (the dot pulses
// while an agent edits), and not in this browser (how to get it). Shown in the demo only (AISettings).
import React from 'react';
import { cx } from '@/components/ui';
import { useMcpOptional } from '@/mcp/McpContext';
import { useAgentActivity } from '@/services/agentPresence';

export function BrowserAgentsLine(): React.ReactElement {
  const mcp = useMcpOptional();
  const agent = useAgentActivity();
  const on = mcp?.webMcp === true;
  const last = on && mcp?.lastCall?.id.startsWith('webmcp-') ? mcp.lastCall : null;
  const working = on && agent !== null && last !== null;
  return (
    <div data-testid="browser-agents" data-state={working ? 'working' : on ? 'on' : 'unsupported'}
      className="flex flex-col gap-1 py-3 border-b border-stroke">
      <div className="flex items-center gap-2">
        <span aria-hidden className={cx('w-2 h-2 rounded-full shrink-0',
          working ? 'bg-overlay-ai animate-pulse' : on ? 'bg-success' : 'bg-text-muted')} />
        <p className="text-sm-medium text-text">
          {working ? 'Browser agent: working' : on ? 'Browser agents: available' : 'Browser agents: not in this browser yet'}
        </p>
      </div>
      {on ? (
        <p className="text-xs text-text-muted">
          An agent in this browser, such as an extension or the browser's own assistant, can edit this project through
          WebMCP. Ask it to change the page; its edits show on the canvas and undo like yours.
        </p>
      ) : (
        <p className="text-xs text-text-muted">
          Agents in the browser can edit this project through WebMCP. It's coming to Chrome; to try it now, turn on
          WebMCP in <span className="text-text">chrome://flags</span> and reload this page.
        </p>
      )}
      {last && (
        <p data-testid="browser-agents-last" className="text-xs text-text-muted">
          Last call: <span className="text-text">{last.name}</span>{last.ok ? '' : ' (failed)'}
        </p>
      )}
    </div>
  );
}
