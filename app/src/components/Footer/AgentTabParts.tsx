// Agent tab chrome above the composer: the agent's approval request, or why it isn't running. Sign-in always happens in
// the vendor's own CLI (ban-safety, agent tabs design): Starquix only says where.
import React from 'react';
import { Button, OperationNotice, Row } from '@/components/ui';
import { AGENT_NAMES, type AgentKind, type AgentState } from '@/ai/agentSessions';

// Check each link opens the vendor's install page before shipping (plan Task 21).
const INSTALL: Record<AgentKind, string> = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli',
  opencode: 'https://opencode.ai/docs',
};
const SIGN_IN: Record<AgentKind, string> = { claude: 'run claude, then type /login', codex: 'run codex login', opencode: 'run opencode auth login' };
const MAX_DETAIL = 240;

/** An agent's stderr tail as one plain line: the message inside a JSON error line (codex prints those), else the last line. */
export function plainDetail(detail: string | undefined): string | undefined {
  const lines = detail?.split('\n').map(l => l.trim()).filter(Boolean) ?? [];
  if (!lines.length) return undefined;
  for (const line of [...lines].reverse()) {
    try {
      const j = JSON.parse(line) as { message?: unknown; error?: { message?: unknown } };
      const message = j?.error?.message ?? j?.message;
      if (typeof message === 'string' && message) return message.slice(0, MAX_DETAIL);
    } catch { /* not JSON */ }
  }
  return lines[lines.length - 1].slice(0, MAX_DETAIL);
}

export function AgentTabNotices({ kind, agent, onAnswer, onRetry }: {
  kind: AgentKind; agent: AgentState; onAnswer: (optionId: string | null) => void; onRetry: () => void;
}): React.ReactElement | null {
  const name = AGENT_NAMES[kind];
  if (agent.permission) {
    // OperationNotice's own row, with the agent's options as its buttons (a notice holds one action).
    return (
      <div data-testid="agent-permission" role="status" aria-live="polite">
        <Row hover={false} size="sm" className="h-auto min-h-8 py-2 px-2 border border-stroke rounded-inner"
          title={<div className="whitespace-normal break-words font-normal">{agent.permission.title}</div>}
          right={[{ type: 'custom', unboxed: true, node: <div className="flex items-center gap-2">
            {agent.permission.options.map(o => (
              <Button key={o.optionId} variant={o.kind.startsWith('allow') ? 'secondary' : 'ghost'} size="sm" label={o.name}
                onClick={() => onAnswer(o.optionId)} />
            ))}
          </div> }]} />
      </div>
    );
  }
  const p = agent.problem;
  if (!p) return agent.status === 'starting' ? <OperationNotice title={`Starting ${name}…`} /> : null;
  const detail = plainDetail(p.detail);
  if (p.code === 'not-installed') {
    return <OperationNotice title={`${name} isn't installed`} detail="Install it, then try again."
      links={[{ label: 'How to install', href: INSTALL[kind] }]} action={{ label: 'Try again', onClick: onRetry }} />;
  }
  if (p.code === 'signed-out') {
    return <OperationNotice title={`${name} isn't signed in`} detail={`Open a Terminal tab with +, ${SIGN_IN[kind]}, and sign in. Then try again.`}
      action={{ label: 'Try again', onClick: onRetry }} />;
  }
  if (p.code === 'no-reply') {
    return <OperationNotice title={`${name} sent no reply`} detail={detail ?? 'Open this session in the Terminal to see why.'} />;
  }
  if (p.code === 'exited') return <OperationNotice title={`${name} stopped`} detail={detail} action={{ label: 'Restart', onClick: onRetry }} />;
  return <OperationNotice title={`${name} couldn't start`} detail={detail} action={{ label: 'Try again', onClick: onRetry }} />;
}
