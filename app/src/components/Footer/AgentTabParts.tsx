// An agent tab's status at the end of its transcript: starting, the agent's approval request, or why it isn't running. Sign-in always happens in
// the vendor's own CLI (ban-safety, agent tabs design): Starquix only says where.
import React from 'react';
import { Button, OperationNotice } from '@/components/ui';
import { SparklesIcon, TerminalIcon } from '@/assets/icons';
import { AGENT_KINDS, AGENT_NAMES, type AgentKind, type AgentState } from '@/ai/agentSessions';
import { AgentMark } from './AgentMark';

// Each link opened the vendor's install page on 2026-12-13 (plan Task 21).
const INSTALL: Record<AgentKind, string> = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://learn.chatgpt.com/docs/codex/cli',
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
    // Paradev's approval card: the warning tint, the decline first, allow-once the one filled button.
    const options = [...agent.permission.options].sort((a, b) => Number(a.kind.startsWith('allow')) - Number(b.kind.startsWith('allow')));
    return (
      <div data-testid="agent-permission">
        <OperationNotice tone="warning" title={agent.permission.title} detail={`${name} asks before it does this`}
          choices={options.map(o => ({ label: o.name, onClick: () => onAnswer(o.optionId), strong: o.kind === 'allow_once' }))} />
      </div>
    );
  }
  const p = agent.problem;
  // Starting is a status, not a problem: the same live line as "Working for Ns" (Paradev), no box, no spinner.
  if (!p) return agent.status === 'starting' ? <p className="w-fit px-1 text-xs sq-text-shimmer">Starting {name}…</p> : null;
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

/** A blank chat's launcher (Paradev's agent row): each button turns the tab into that agent's chat, or a terminal. The agent
 *  runs as the user's own installed CLI with its own login; Starquix never signs anyone in. `onConnect`: the built-in
 *  Starquix AI has no key yet, so its button opens the AI settings where the key goes. */
export function AgentLauncher({ onPick, onConnect }: {
  onPick: (kind: AgentKind | 'terminal') => void; onConnect?: () => void;
}): React.ReactElement {
  return (
    <div role="group" aria-label="Start with" className="flex flex-wrap items-center gap-1">
      {AGENT_KINDS.map(k => (
        <Button key={k} variant="ghost" size="sm" icon={<AgentMark kind={k} />} label={AGENT_NAMES[k]} onClick={() => onPick(k)} />
      ))}
      {onConnect && <Button variant="ghost" size="sm" icon={<SparklesIcon className="w-4 h-4" />} label="Starquix AI" onClick={onConnect} />}
      <Button variant="ghost" size="sm" icon={<TerminalIcon className="w-4 h-4" />} label="Terminal" onClick={() => onPick('terminal')} />
    </div>
  );
}

/** Which agent a chat talks to, in its composer (Paradev puts the agent's mark in the model pill). */
export function AgentLabel({ kind }: { kind: AgentKind }): React.ReactElement {
  return <span className="flex items-center gap-1 px-1 text-xs text-text-secondary"><AgentMark kind={kind} />{AGENT_NAMES[kind]}</span>;
}
