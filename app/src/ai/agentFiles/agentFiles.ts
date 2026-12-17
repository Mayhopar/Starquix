// AGENTS.md and CLAUDE.md in a Starquix project (design: docs/plans/2026-12-16-agent-context-skills-codemode-design.md
// part 1). The Starquix part sits between the markers and is the app's: rewritten on every open. Everything outside
// them is the user's; only save_site_about (the agent, on the user's word) changes its About this site section.
// CLAUDE.md gets one line, `@AGENTS.md`: Claude Code reads CLAUDE.md, Codex and OpenCode read AGENTS.md.
import { commandRegistry, type CommandCategory } from '@/ai/tools/commandRegistry';
import { NOT_FOR_CLI_AGENTS } from '@/ai/tools/agentVisibility';
import { EDITABLE_COMPONENTS_RULE } from '@/ai/prompts/userPrompts';

export const STARQUIX_BEGIN = '<!-- starquix:begin -->';
export const STARQUIX_END = '<!-- starquix:end -->';
export const ABOUT_HEADING = '## About this site';
export const ABOUT_PLACEHOLDER = 'Not written yet. When a request needs facts about the business, ask the user, then save the answers here.';
const CLAUDE_LINE = '@AGENTS.md';

export const ASKING_RULE = `## When to ask
- A precise request has everything it needs in the request, on the page or in this file ("make this heading red",
  "link the footer to /contact"). Do it. Do not ask, even when About this site is empty.
- An ambiguous request leaves open a choice that would change the result, and nothing answers it ("make a landing
  page" with no word on who it is for). Ask ONE question, the one that changes the result most, shaped by the request,
  and say the user can skip it. After an answer, ask at most two sharper follow-ups.
- Answers about the business (who it is for, what visitors should do, tone, facts) go into About this site. Show the
  user the lines you saved. Answers about one task only are not saved.
- If the user skips, do the work with your best reading and write in About this site:
  "Skipped: the user chose not to describe the site." Then do not ask business questions again.
- When a request needs facts about the business, About this site is empty, and the site already has pages with real
  text, draft About this site from those pages and ask the user to confirm or fix it.`;

const GROUP_LABELS: Record<CommandCategory, string> = {
  element: 'Edit elements', structure: 'Page structure', page: 'Pages and files', layout: 'Layouts',
  instance: 'Components', project: 'Project', link: 'Links', image: 'Images', seo: 'SEO', history: 'Undo and redo',
  read: 'Read', variable: 'Design variables', blog: 'Content and posts',
};

/** Every registry tool a CLI agent can call, once, under its category's label, in registry order. */
export function toolGroups(): string {
  const groups = new Map<string, string[]>();
  for (const [name, entry] of Object.entries(commandRegistry)) {
    if (NOT_FOR_CLI_AGENTS.has(name)) continue;
    const category = (entry as { category?: CommandCategory }).category;
    const label = (category && GROUP_LABELS[category]) || 'Other';
    groups.set(label, [...(groups.get(label) ?? []), name]);
  }
  return [...groups].map(([label, names]) => `- ${label}: ${names.map(n => `\`${n}\``).join(', ')}`).join('\n');
}

export function starquixPart(): string {
  return `${STARQUIX_BEGIN}
# Working in this Starquix project

Starquix is a desktop editor for Astro + Tailwind websites. The user sees this site live on a canvas next to you; every
change to these files shows there and is saved. Starquix wrote this part and keeps it up to date; write your own notes
outside it.

- Before your first change, call the \`starquix\` MCP tool \`get_project\`: the open page, the selected element, the width
  and the design rules.
- Prefer Starquix's tools to your own file edits: they keep the canvas in sync and ⌘Z undoes them.
- Read "About this site" below before writing any text for the site. Never invent facts (prices, addresses, dates,
  names, links).

${ASKING_RULE}

## Starquix tools, by group
${toolGroups()}

${EDITABLE_COMPONENTS_RULE}
${STARQUIX_END}`;
}

/** Span of the Starquix part, markers included, or null. */
function partSpan(text: string): { start: number; end: number } | null {
  const start = text.indexOf(STARQUIX_BEGIN);
  const endAt = start < 0 ? -1 : text.indexOf(STARQUIX_END, start);
  return endAt < 0 ? null : { start, end: endAt + STARQUIX_END.length };
}

export function mergeAgentsMd(existing: string | null, part: string): string {
  if (existing === null) return `${part}\n\n${ABOUT_HEADING}\n\n${ABOUT_PLACEHOLDER}\n`;
  const span = partSpan(existing);
  if (span) return existing.slice(0, span.start) + part + existing.slice(span.end);
  return `${part}\n\n${existing}`;
}

export function mergeClaudeMd(existing: string | null): string {
  if (existing === null) return `${CLAUDE_LINE}\n`;
  // A CLAUDE.md that is AGENTS.md (a symlink or a copy) already carries the part: appending would write into AGENTS.md.
  if (existing.includes(STARQUIX_BEGIN) || new RegExp(`^${CLAUDE_LINE}\\s*$`, 'm').test(existing)) return existing;
  return `${existing.replace(/\n*$/, '\n')}\n${CLAUDE_LINE}\n`;
}

/** The user's part: everything outside the markers, trimmed. */
export function siteAbout(agentsMd: string | null): string {
  if (agentsMd === null) return '';
  const span = partSpan(agentsMd);
  return (span ? agentsMd.slice(0, span.start) + agentsMd.slice(span.end) : agentsMd).trim();
}

/** Replace the About this site section (up to the next # or ## heading); add it after the Starquix part if missing. */
export function replaceAbout(agentsMd: string, about: string): string {
  const section = `${ABOUT_HEADING}\n\n${about.trim()}\n`;
  const join = (head: string, rest: string) => (rest ? `${head}${section}\n${rest}` : `${head}${section}`);
  const at = agentsMd.search(new RegExp(`^${ABOUT_HEADING}[ \\t]*$`, 'm'));
  if (at >= 0) {
    const afterHeading = agentsMd.indexOf('\n', at);
    const body = afterHeading < 0 ? '' : agentsMd.slice(afterHeading + 1);
    const next = body.search(/^#{1,2} /m);
    return join(agentsMd.slice(0, at), next < 0 ? '' : body.slice(next));
  }
  const span = partSpan(agentsMd);
  if (span) return join(`${agentsMd.slice(0, span.end)}\n\n`, agentsMd.slice(span.end).replace(/^\n+/, ''));
  return join(agentsMd ? `${agentsMd.replace(/\n*$/, '\n')}\n` : '', '');
}
