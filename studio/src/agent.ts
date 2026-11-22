// The edit loop: Workers AI with tool calling over the in-memory repo (plan task 3). It only edits files; committing,
// pushing and publishing belong to the Site state machine.
import { safePath, type Repo } from './repo';

export interface Ai { run(model: string, input: unknown): Promise<any> }
export interface AgentResult { summary: string; tokens: number }
export class BudgetError extends Error { code = 'budget'; }

const MAX_READ = 100_000;
const MAX_RESULT = 20_000;
const str = (description: string) => ({ type: 'string', description });
const fn = (name: string, description: string, properties: Record<string, unknown> = {}) =>
  ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required: Object.keys(properties) } } });

export const TOOLS = [
  fn('list_files', 'List every file path in the site.'),
  fn('read_file', 'Read one text file.', { path: str('Repo-relative path, e.g. src/pages/index.astro') }),
  fn('write_file', 'Create or replace a whole text file.', { path: str('Repo-relative path'), content: str('The complete new file content') }),
  fn('delete_file', 'Delete one file.', { path: str('Repo-relative path') }),
  fn('search', 'Find lines containing some text (case-insensitive) across all text files.', { query: str('Text to find') }),
  fn('done', 'Finish. If you could not do the request or need to ask the client something, make no changes and put the question here.',
    { summary: str('One short sentence for the client, in the language they wrote in') }),
];

export function systemPrompt(rules: string | null) {
  return [
    "You edit a small business website (an Astro project) for its owner, who writes to you in Telegram. They are not technical.",
    'Do exactly what they ask, nothing more. Keep the site\'s existing style, structure and wording elsewhere.',
    'Always read a file before you change it, and write the whole file back. Never invent facts (prices, addresses, dates).',
    'When finished, call done. Your summary is sent to the owner together with a preview link.',
    'Your edits are a draft: never say the site is updated, live or deployed. The owner publishes with a button after checking the preview.',
    'If they only want to see the site or ask a question, change nothing and call done with a short answer: the site link is added for you. Never write URLs yourself.',
    rules ? `\nThe site's map (AGENTS.md) — follow it:\n\n${rules}` : '\nThe site has no AGENTS.md: look around with list_files and search first.',
  ].join('\n');
}

export function userPrompt(requests: string[], photos: string[]) {
  const asks = requests.length === 1 ? requests[0] : requests.map((r, i) => `${i + 1}. ${r}`).join('\n');
  const pics = photos.length ? `\n\nThe owner attached ${photos.length} photo(s), already saved in the site: ${photos.map(p => `${p} (use as /${p.replace(/^public\//, '')})`).join(', ')}` : '';
  return `${requests.length > 1 ? 'Requests so far (the last one is new; earlier ones are already done on this draft):\n' : ''}${asks}${pics}`;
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

async function tool(repo: Repo, name: string, a: Record<string, unknown>): Promise<string> {
  const raw = String(a.path ?? '');
  const path = safePath(raw);
  switch (name) {
    case 'list_files': return (await repo.list()).join('\n');
    case 'search': return (await repo.search(String(a.query ?? ''))).join('\n') || 'No matches.';
    case 'read_file': {
      if (raw.split('/').includes('..')) return `Refused: ${raw} is outside the site.`;
      const b = raw && await repo.read(raw.replace(/^\/+/, '')); // reading protected files is fine; writing is not
      if (!b) return `No such file: ${raw}`;
      if (b.subarray(0, 8000).includes(0)) return `[binary file, ${b.length} bytes]`;
      return clip(new TextDecoder().decode(b), MAX_READ);
    }
    case 'write_file':
      if (!path) return `Refused: ${raw} is protected or outside the site.`;
      if (typeof a.content !== 'string') return 'Refused: content must be text.';
      await repo.write(path, a.content);
      return `Wrote ${path}.`;
    case 'delete_file':
      if (!path) return `Refused: ${raw} is protected or outside the site.`;
      return (await repo.remove(path)) ? `Deleted ${path}.` : `No such file: ${raw}`;
    default: return `Unknown tool: ${name}`;
  }
}

/** Runs until `done`, a plain-text answer, or `maxSteps`. `spend(tokens)` returns false once the day's budget is gone. */
export async function runAgent(o: { ai: Ai; model: string; repo: Repo; rules: string | null; requests: string[]; photos: string[];
  spend: (tokens: number) => Promise<boolean>; maxSteps?: number }): Promise<AgentResult> {
  const messages: any[] = [{ role: 'system', content: systemPrompt(o.rules) }, { role: 'user', content: userPrompt(o.requests, o.photos) }];
  let tokens = 0;
  for (let step = 0; step < (o.maxSteps ?? 30); step++) {
    const out = await o.ai.run(o.model, { messages, tools: TOOLS, max_tokens: 8192 });
    const used = Number(out?.usage?.total_tokens ?? 0); tokens += used;
    if (!(await o.spend(used))) throw new BudgetError('Daily AI budget used up');
    const { message, calls } = normalize(out);
    messages.push(message);
    if (!calls.length) return { summary: String(message.content ?? '').trim() || 'Done.', tokens };
    for (const c of calls) {
      const a = args(c.arguments);
      if (c.name === 'done') return { summary: String(a.summary ?? '').trim() || 'Done.', tokens };
      const result = await tool(o.repo, c.name, a).catch((e: Error) => `Error: ${e.message}`);
      messages.push({ role: 'tool', tool_call_id: c.id, content: clip(result) });
    }
  }
  throw Object.assign(new Error('The edit took too many steps'), { code: 'steps' });
}
