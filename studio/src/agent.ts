// The edit loop: Workers AI with tool calling over the in-memory repo (plan task 3). It only edits files; committing,
// pushing and publishing belong to the Site state machine.
import { checkEditableFiles } from '#editable-checker';
import { isBinary, safePath, type Repo } from './repo';

export interface Ai { run(model: string, input: unknown): Promise<any> }
export interface AgentResult { summary: string; tokens: number }
/** Earlier messages of the chat: what was asked and what Agent answered or reported. */
export type Turn = { role: 'user' | 'assistant'; content: string };
export class BudgetError extends Error { code = 'budget'; }

const MAX_RESULT = 20_000;
export const IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell'; // { prompt, steps ≤ 8 } → { image: base64 JPEG }
// shortcut: an image is billed in neurons, not tokens; counting each as 10k tokens keeps the daily cap; measure if images get heavy use
export const IMAGE_TOKENS = 10_000;
const PART = MAX_RESULT - 100; // a part of a big file, leaving room for the "[Lines …]" line
const EMPTY = 'Your reply was empty. Use a tool, or call done with a short summary of what you changed or why not.';
const str = (description: string) => ({ type: 'string', description });
const fn = (name: string, description: string, properties: Record<string, unknown> = {}, optional: string[] = []) =>
  ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required: Object.keys(properties).filter(k => !optional.includes(k)) } } });

export const TOOLS = [
  fn('list_files', 'List every file path in the site.'),
  fn('read_file', 'Read one text file. A big file comes in parts: read on with start_line.',
    { path: str('Repo-relative path, e.g. src/pages/index.astro'), start_line: { type: 'integer', description: 'First line to show (default 1)' } }, ['start_line']),
  fn('edit_file', 'Change a file: replace one exact piece of its text (copied from read_file) with new text.',
    { path: str('Repo-relative path'), old: str('The exact text to replace; it must appear once in the file'), new: str('The text to put there') }),
  fn('write_file', 'Create a new text file. Existing files are changed with edit_file.', { path: str('Repo-relative path'), content: str('The file content') }),
  fn('delete_file', 'Delete one file.', { path: str('Repo-relative path') }),
  fn('search', 'Find lines containing some text (case-insensitive) across all text files.', { query: str('Text to find') }),
  fn('generate_image', 'Make a new picture from a description and save it in the site (a JPEG in public/uploads). Then put it on the page.',
    { prompt: str('What the picture shows, in English, in detail: subject, setting, style, light'), name: str('Short file name, e.g. bakery-storefront') }),
  fn('done', 'Finish. If you could not do the request or need to ask the client something, make no changes and put the question here.',
    { summary: str('One short sentence for the client, in the language they wrote in') }),
];

export function systemPrompt(rules: string | null) {
  return [
    "You edit a small business website (an Astro project) for its owner, who writes to you in Telegram. They are not technical.",
    'Do exactly what they ask, nothing more. Keep the site\'s existing style, structure and wording elsewhere.',
    'Read a file before you change it, then change it with edit_file: replace one exact piece of text. Never rewrite an existing file.',
    'Never invent facts (prices, addresses, dates, links, names): leave what you do not know out.',
    'When they ask for a new picture (image, photo, illustration, background), make it with generate_image, then show it on the page: an <img> with alt text, or replace the image they mean.',
    'Earlier messages of this chat come before the new request: use them to understand it. They may mention drafts that were dropped or never built; the files are the truth about what the site has now.',
    'Words mean what a visitor sees: "the title" or "the headline" is the big visible heading on the page (its <h1>, often in a component the page imports). Change the browser-tab <title> only when they say tab, browser or SEO title.',
    'When finished, call done. Your summary is sent to the owner together with a preview link.',
    'Your edits are a draft: never say the site is updated, live or deployed. The owner publishes with a button after checking the preview.',
    'If they only want to see the site or ask a question, change nothing and call done with a short answer: the site link is added for you. Never write URLs yourself.',
    rules ? `\nThe site's map (AGENTS.md) — follow it:\n\n${rules}` : '\nThe site has no AGENTS.md: look around with list_files and search first.',
  ].join('\n');
}

/** Only the new message: the draft's earlier asks are in the chat history, in order with any questions between them —
 *  listing them here made "What did I just ask?" answer the draft's last change (owner 2026-12-01). */
export function userPrompt(requests: string[], photos: string[]) {
  const pics = photos.length ? `\n\nThe owner attached ${photos.length} photo(s), already saved in the site: ${photos.map(p => `${p} (use as /${p.replace(/^public\//, '')})`).join(', ')}` : '';
  return `${requests.length > 1 ? '(An open draft already has the changes asked earlier in this chat.)\n\n' : ''}${requests.at(-1)}${pics}`;
}

interface Call { id: string; name: string; arguments: unknown }
/** Both Workers AI shapes: OpenAI-style `choices[0].message.tool_calls` (GLM-5.3) and the legacy flat `tool_calls`. */
export function normalize(out: any): { message: any; calls: Call[] } {
  if (out?.choices?.[0]?.message) {
    const m = out.choices[0].message;
    return { message: m, calls: (m.tool_calls ?? []).map((t: any) => ({ id: t.id, name: t.function?.name, arguments: t.function?.arguments })) };
  }
  const calls = (out?.tool_calls ?? []).map((t: any, i: number) => ({ id: t.id ?? `call_${i}`, name: t.name, arguments: t.arguments }));
  const message = { role: 'assistant', content: out?.response ?? '',
    ...(calls.length ? { tool_calls: calls.map((c: Call) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments ?? {}) } })) } : {}) };
  return { message, calls };
}
const args = (a: unknown): Record<string, unknown> => {
  if (a && typeof a === 'object') return a as Record<string, unknown>;
  try { return JSON.parse(String(a ?? '{}')) ?? {}; } catch { return {}; }
};
const clip = (s: string, n = MAX_RESULT) => (s.length > n ? `${s.slice(0, n)}\n…[truncated]` : s);

/** Whole lines from `from` (1-based) up to one part's size, then where to read on. */
function part(text: string, from: number) {
  const lines = text.split('\n'); let out = ''; let i = from - 1;
  while (i < lines.length && out.length + lines[i].length + 1 <= PART) out += `${lines[i++]}\n`;
  if (i === from - 1 && i < lines.length) out += `${lines[i++].slice(0, PART)}…\n`; // one line longer than a part
  return `${out}[Lines ${from}–${i} of ${lines.length}.${i < lines.length ? ` Read on with start_line: ${i + 1}.` : ''}]`;
}

async function validateSource(file: string, source: string) {
  if (!file.endsWith('.astro')) return;
  const diagnostics = await checkEditableFiles([{ file, source }]);
  if (diagnostics.length) throw new Error(diagnostics.map(d => `${d.file}:${d.line}:${d.column} ${d.code}: ${d.reason}`).join('\n'));
}

type ToolCtx = { ai: Ai; repo: Repo; spend: (tokens: number) => Promise<boolean> };
async function tool({ ai, repo, spend }: ToolCtx, name: string, a: Record<string, unknown>): Promise<string> {
  const raw = String(a.path ?? '');
  const path = safePath(raw);
  switch (name) {
    case 'list_files': return (await repo.list()).join('\n');
    case 'search': return (await repo.search(String(a.query ?? ''))).join('\n') || 'No matches.';
    case 'read_file': {
      if (raw.split('/').includes('..')) return `Refused: ${raw} is outside the site.`;
      const b = raw && await repo.read(raw.replace(/^\/+/, '')); // reading protected files is fine; writing is not
      if (!b) return `No such file: ${raw}`;
      if (isBinary(b)) return `[binary file, ${b.length} bytes]`;
      const all = new TextDecoder().decode(b);
      if (all.length <= PART && a.start_line == null) return all;
      return part(all, Math.max(1, Math.floor(Number(a.start_line) || 1)));
    }
    case 'edit_file': {
      if (!path) return `Refused: ${raw} is protected or outside the site.`;
      const b = await repo.read(path);
      if (!b) return `No such file: ${raw}`;
      if (isBinary(b)) return `Refused: ${path} is not a text file.`;
      const old = String(a.old ?? ''); const parts = old ? new TextDecoder().decode(b).split(old) : [];
      if (parts.length < 2) return `Refused: that text is not in ${path}. Copy it exactly from read_file.`;
      if (parts.length > 2) return `Refused: that text is in ${path} ${parts.length - 1} times. Include more around it so it is unique.`;
      const proposed = parts.join(String(a.new ?? ''));
      await validateSource(path, proposed);
      await repo.write(path, proposed);
      return `Edited ${path}.`;
    }
    case 'write_file':
      if (!path) return `Refused: ${raw} is protected or outside the site.`;
      if (typeof a.content !== 'string') return 'Refused: content must be text.';
      // Whole-file rewrites through the model drop what it can't reproduce (icon-font glyphs: spike J-S1).
      if (await repo.read(path)) return `Refused: ${path} already exists. Change it with edit_file.`;
      await validateSource(path, a.content);
      await repo.write(path, a.content);
      return `Wrote ${path}.`;
    case 'generate_image': {
      const prompt = String(a.prompt ?? '').trim().slice(0, 2048);
      if (!prompt) return 'Refused: describe the picture in prompt.';
      if (!(await spend(IMAGE_TOKENS))) return "Refused: today's AI budget is used up.";
      const out = await ai.run(IMAGE_MODEL, { prompt, steps: 8 });
      if (typeof out?.image !== 'string' || !out.image) return 'The picture could not be made. Try another description.';
      const base = `public/uploads/${String(a.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image'}`;
      let file = `${base}.jpg`;
      for (let i = 2; await repo.read(file); i++) file = `${base}-${i}.jpg`;
      await repo.write(file, Uint8Array.from(atob(out.image), ch => ch.charCodeAt(0)));
      return `Saved ${file}. Use it as /${file.replace(/^public\//, '')}.`;
    }
    case 'delete_file':
      if (!path) return `Refused: ${raw} is protected or outside the site.`;
      return (await repo.remove(path)) ? `Deleted ${path}.` : `No such file: ${raw}`;
    default: return `Unknown tool: ${name}`;
  }
}

/** Runs until `done`, a plain-text answer, or `maxSteps`. `spend(tokens)` returns false once the day's budget is gone. */
export async function runAgent(o: { ai: Ai; model: string; repo: Repo; rules: string | null; history?: Turn[]; requests: string[]; photos: string[];
  spend: (tokens: number) => Promise<boolean>; maxSteps?: number }): Promise<AgentResult> {
  const messages: any[] = [{ role: 'system', content: systemPrompt(o.rules) }, ...(o.history ?? []), { role: 'user', content: userPrompt(o.requests, o.photos) }];
  let tokens = 0;
  for (let step = 0; step < (o.maxSteps ?? 30); step++) {
    const out = await o.ai.run(o.model, { messages, tools: TOOLS, max_tokens: 8192 });
    const used = Number(out?.usage?.total_tokens ?? 0); tokens += used;
    if (!(await o.spend(used))) throw new BudgetError('Daily AI budget used up');
    const { message, calls } = normalize(out);
    messages.push(message);
    if (!calls.length) {
      const text = String(message.content ?? '').trim();
      if (text) return { summary: text, tokens };
      // An empty reply is not "done" (spike J-S1: the owner was told "Done." while nothing changed): ask to go on.
      messages.push({ role: 'user', content: EMPTY });
      continue;
    }
    for (const c of calls) {
      const a = args(c.arguments);
      const summary = String(a.summary ?? '').trim();
      if (c.name === 'done' && summary) return { summary, tokens };
      if (c.name === 'done') { messages.push({ role: 'tool', tool_call_id: c.id, content: EMPTY }); continue; } // never an empty "Done.
      const result = await tool(o, c.name, a).catch((e: Error) => `Error: ${e.message}`);
      messages.push({ role: 'tool', tool_call_id: c.id, content: clip(result) });
    }
  }
  throw Object.assign(new Error('The edit took too many steps'), { code: 'steps' });
}
