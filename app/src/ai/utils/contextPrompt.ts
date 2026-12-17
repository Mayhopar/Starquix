// The canvas selection as text ahead of a prompt: the built-in agent and the agent tabs send the same block.
// update_element_by_key is a Starquix tool both reach (the built-in tool set; the MCP relay for agents).
import type { AIContextElement } from '../types';

export interface WhereYouAre {
  page: { name: string; href: string | null } | null;
  breakpoint: string;
  width: number;
}

export function withWhere(prompt: string, w: WhereYouAre): string {
  const page = w.page ? `, page ${w.page.name}${w.page.href ? ` (${w.page.href})` : ''}` : '';
  return `## Where you are\nStarquix${page}, canvas width ${w.breakpoint} (${w.width}px).\n\n${prompt}`;
}

export function withContextElements(prompt: string, elements: AIContextElement[]): string {
  const valid = elements.filter(el => el.key);
  if (!valid.length) return prompt;
  const refs = valid.map(el => {
    const lines = [`- sourceKey: "${el.key}" | tag: <${el.tagName}>`];
    if (el.classes) lines.push(`  classes: "${el.classes}"`);
    if (el.html) lines.push(`  html:\n${el.html}`);
    return lines.join('\n');
  }).join('\n');
  return `## Context Elements\nUse the sourceKey value below when calling update_element_by_key.\n${refs}\n\n${prompt}`;
}
