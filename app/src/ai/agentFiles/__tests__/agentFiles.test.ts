// AGENTS.md and CLAUDE.md for Starquix projects: the Starquix part (between markers, the app's), About this site (the
// user's), and the one CLAUDE.md line. Design: docs/plans/2026-12-16-agent-context-skills-codemode-design.md part 1.
import { describe, it, expect } from 'vitest';
import { commandRegistry } from '@/ai/tools/commandRegistry';
import { NOT_FOR_CLI_AGENTS } from '@/ai/tools/agentVisibility';
import {
  ABOUT_HEADING, ABOUT_PLACEHOLDER, ASKING_RULE, STARQUIX_BEGIN, STARQUIX_END,
  mergeAgentsMd, mergeClaudeMd, replaceAbout, siteAbout, starquixPart, toolGroups,
} from '../agentFiles';

describe('mergeAgentsMd', () => {
  it('creates the Starquix part then an About this site placeholder', () => {
    const out = mergeAgentsMd(null, starquixPart());
    expect(out.startsWith(STARQUIX_BEGIN)).toBe(true);
    expect(out).toContain(`${STARQUIX_END}\n\n${ABOUT_HEADING}\n\n${ABOUT_PLACEHOLDER}\n`);
  });
  it('replaces only between the markers', () => {
    const old = `${STARQUIX_BEGIN}\nold\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery in Lyon.\n`;
    const out = mergeAgentsMd(old, `${STARQUIX_BEGIN}\nnew\n${STARQUIX_END}`);
    expect(out).toBe(`${STARQUIX_BEGIN}\nnew\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery in Lyon.\n`);
  });
  it('keeps a user AGENTS.md word for word', () => {
    const mine = '# My rules\n\nUse British spelling.\n';
    const out = mergeAgentsMd(mine, starquixPart());
    expect(out.endsWith(mine)).toBe(true);
    expect(out.startsWith(STARQUIX_BEGIN)).toBe(true);
    expect(out).not.toContain(ABOUT_PLACEHOLDER); // the user's file has no About heading: we add none
  });
  it('is stable: merging twice gives the same text', () => {
    const once = mergeAgentsMd(null, starquixPart());
    expect(mergeAgentsMd(once, starquixPart())).toBe(once);
  });
});

describe('mergeClaudeMd', () => {
  it('creates a one-line file', () => expect(mergeClaudeMd(null)).toBe('@AGENTS.md\n'));
  it('appends the line to a user file', () => expect(mergeClaudeMd('# Mine\n')).toBe('# Mine\n\n@AGENTS.md\n'));
  it('leaves a file that already imports AGENTS.md', () => expect(mergeClaudeMd('x\n@AGENTS.md\n')).toBe('x\n@AGENTS.md\n'));
  it('leaves a CLAUDE.md that already carries the Starquix part', () => {
    const same = mergeAgentsMd(null, starquixPart());
    expect(mergeClaudeMd(same)).toBe(same);
  });
});

describe('siteAbout / replaceAbout', () => {
  const file = `${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery.\n\n## Notes\n\nMine.\n`;
  it('reads everything outside the markers', () => expect(siteAbout(file)).toBe(`${ABOUT_HEADING}\n\nA bakery.\n\n## Notes\n\nMine.`));
  it('is empty without a file or with only the Starquix part', () => {
    expect(siteAbout(null)).toBe('');
    expect(siteAbout(`${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n`)).toBe('');
  });
  it('replaces only the About section, up to the next ## heading', () => {
    expect(replaceAbout(file, 'A bakery in Lyon for office workers.'))
      .toBe(`${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery in Lyon for office workers.\n\n## Notes\n\nMine.\n`);
  });
  it('adds the section after the Starquix part when missing', () => {
    expect(replaceAbout(`${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n# Mine\n`, 'A bakery.'))
      .toBe(`${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery.\n\n# Mine\n`);
  });
});

describe('ASKING_RULE', () => {
  it('drafts About this site only when a request needs business facts', () => {
    expect(ASKING_RULE).not.toContain('If About this site is empty and the site already has pages with real text');
    expect(ASKING_RULE).toContain('When a request needs facts about the business');
  });
});

describe('starquixPart', () => {
  it('orients the agent and lists every tool CLI agents can call once, by group', () => {
    const p = starquixPart();
    expect(p).toContain('Starquix is a desktop editor for Astro + Tailwind websites');
    expect(p).toContain(ASKING_RULE);
    expect(p).toContain(toolGroups());
    const groups = toolGroups();
    for (const name of Object.keys(commandRegistry)) {
      expect(groups.split(`\`${name}\``).length - 1, name).toBe(NOT_FOR_CLI_AGENTS.has(name) ? 0 : 1);
    }
    expect(NOT_FOR_CLI_AGENTS.has('ask_user')).toBe(true);
  });
});
