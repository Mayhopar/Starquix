// The mark of the coding agent a tab runs (from Paradev, MIT: src/assets/agents/*.svg). Brand marks are not system icons,
// so they live outside assets/icons and its 16px drawing grid. Claude keeps its orange; Codex and OpenCode take the text color.
import React from 'react';
import claude from '@/assets/agents/claude.svg?raw';
import codex from '@/assets/agents/codex.svg?raw';
import opencode from '@/assets/agents/opencode.svg?raw';
import type { AgentKind } from '@/ai/agentSessions';

const MARKS: Record<AgentKind, string> = { claude: claude.trim(), codex: codex.trim(), opencode: opencode.trim() };

export function AgentMark({ kind }: { kind: AgentKind }): React.ReactElement {
  return <span aria-hidden="true" data-agent-mark={kind} className="inline-flex shrink-0 w-4 h-4 [&>svg]:size-full"
    dangerouslySetInnerHTML={{ __html: MARKS[kind] }} />;
}
