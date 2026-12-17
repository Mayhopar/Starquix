import { describe, it, expect } from 'vitest';
import { ASKING_RULE, STARQUIX_BEGIN, STARQUIX_END, ABOUT_HEADING, ABOUT_PLACEHOLDER } from '@/ai/agentFiles/agentFiles';
import { aboutSection, composeSystemPrompt } from '../composeSystemPrompt';
import { DEFAULT_SYSTEM_PROMPT } from '../userPrompts';

describe('composeSystemPrompt', () => {
  it('asking rule names precise prompts as do-not-ask', () => {
    expect(ASKING_RULE).toMatch(/precise request[^]*Do not ask, even when About this site is empty/);
  });
  it('aboutSection returns the user part, or says it is not written', () => {
    expect(aboutSection(`${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery.\n`)).toBe(`${ABOUT_HEADING}\n\nA bakery.`);
    expect(aboutSection(null)).toBe(`${ABOUT_HEADING}\n\n${ABOUT_PLACEHOLDER}`);
    expect(aboutSection(`${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n`)).toBe(`${ABOUT_HEADING}\n\n${ABOUT_PLACEHOLDER}`);
  });
  it('keeps the stable part first and About this site after it', () => {
    const { prompt, stableChars } = composeSystemPrompt({ base: 'B', rules: ['R1', ASKING_RULE], style: null, about: 'A', changing: ['C'] });
    expect(prompt.slice(0, stableChars)).toBe(`B\n\nR1\n\n${ASKING_RULE}`);
    expect(prompt.slice(stableChars)).toBe('\n\nA\n\nC');
  });
  it('drops empty parts', () => {
    const { prompt, stableChars } = composeSystemPrompt({ base: 'B', rules: [], style: 'S', about: '', changing: ['', 'C'] });
    expect(prompt).toBe('B\n\nS\n\nC');
    expect(prompt.slice(0, stableChars)).toBe('B\n\nS');
  });
  it('the default prompt says Starquix edits Astro + Tailwind sites', () => {
    expect(DEFAULT_SYSTEM_PROMPT.split('\n')[0]).toBe('You are the AI agent inside Starquix, a desktop editor for Astro + Tailwind websites. The user sees the site live on a canvas next to this chat.');
  });
});
