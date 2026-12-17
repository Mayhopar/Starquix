// Builds Starquix AI's system prompt. The stable part (base, rules, style) comes first and is measured
// for the provider's prompt cache; About this site and the per-request blocks follow it.
import { ABOUT_HEADING, ABOUT_PLACEHOLDER, siteAbout } from '@/ai/agentFiles/agentFiles';
import { readLocalFileOrNull } from '@/utils/localElementSource';
import { isLocalProjectId } from '@/utils/localMode';
import { isDesktop } from '@/services/desktopDriver';

const NOT_WRITTEN = `${ABOUT_HEADING}\n\n${ABOUT_PLACEHOLDER}`;

/** The About this site text for the prompt, or the "not written yet" form. */
export function aboutSection(agentsMd: string | null): string {
  const text = agentsMd === null ? '' : siteAbout(agentsMd);
  return text ? text : NOT_WRITTEN;
}

/** About this site from the project's AGENTS.md: desktop files-truth projects only ('' elsewhere). Read-only, so a
 *  read error just reads as "not written". */
export async function readSiteAbout(projectId: string | null | undefined): Promise<string> {
  if (!projectId || !isDesktop() || !isLocalProjectId(projectId)) return '';
  return aboutSection(await readLocalFileOrNull('AGENTS.md').catch(() => null));
}

export function composeSystemPrompt(p: { base: string; rules: string[]; style: string | null; about: string; changing: string[] }): { prompt: string; stableChars: number } {
  const stable = [p.base, ...p.rules, p.style].filter((s): s is string => Boolean(s)).join('\n\n');
  const rest = [p.about, ...p.changing].filter(Boolean);
  return { prompt: [stable, ...rest].join('\n\n'), stableChars: stable.length };
}
