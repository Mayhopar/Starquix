// Web demo, chat pills: a "Browser agent" pill, shown only while WebMCP is on (McpContext.webMcp), so visitors notice an
// agent in their browser can edit the project. Pulses while that agent works; opens AI Settings.
import React from 'react';
import { Button, cx } from '@/components/ui';
import { useMcpOptional } from '@/mcp/McpContext';
import { useAgentActivity } from '@/services/agentPresence';

export function BrowserAgentPill({ onClick }: { onClick: () => void }): React.ReactElement | null {
  const mcp = useMcpOptional();
  const agent = useAgentActivity();
  if (mcp?.webMcp !== true) return null;
  const working = agent !== null && mcp.lastCall?.id.startsWith('webmcp-') === true;
  const at = working ? agent.file?.split('/').pop() ?? agent.action ?? null : null;
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={onClick}
      data-testid="browser-agent-pill"
      title="An agent in this browser can edit this project (WebMCP)"
      icon={<span aria-hidden className={cx('w-2 h-2 rounded-full shrink-0', working ? 'bg-overlay-ai animate-pulse' : 'bg-success')} />}
      label={working ? (at ? `Agent · ${at}` : 'Agent') : 'Browser agent'}
      className="px-3 gap-1.5"
    />
  );
}
