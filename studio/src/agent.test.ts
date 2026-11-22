import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BudgetError, normalize, runAgent, userPrompt } from './agent';
import { Repo } from './repo';
import { gitServer } from './test/git-server';

let srv: Awaited<ReturnType<typeof gitServer>>;
let repo: Repo;
beforeEach(async () => {
  srv = await gitServer({ 'src/pages/index.astro': '<h1>Old title</h1>\n', 'AGENTS.md': '# Map\n' });
  repo = await Repo.clone({ url: srv.url, token: 't' }, 'main');
});
afterEach(() => srv.close());

/** A fake Workers AI that answers with the scripted turns in order (OpenAI shape), recording what it was sent. */
function scripted(turns: Array<Array<[string, Record<string, unknown>]> | string>) {
  const seen: any[] = [];
  let i = 0;
  return {
    seen,
    run: async (_model: string, input: any) => {
      seen.push(structuredClone(input.messages));
      const t = turns[Math.min(i++, turns.length - 1)];
      const message = typeof t === 'string' ? { role: 'assistant', content: t }
        : { role: 'assistant', content: null, tool_calls: t.map(([name, a], k) => ({ id: `c${i}_${k}`, type: 'function', function: { name, arguments: JSON.stringify(a) } })) };
      return { choices: [{ message }], usage: { total_tokens: 100 } };
    },
  };
}
const spendOk = async () => true;

describe('runAgent', () => {
  it('reads, writes, finishes with done; tool results carry tool_call_id', async () => {
    const ai = scripted([[['search', { query: 'old title' }]], [['read_file', { path: 'src/pages/index.astro' }]],
      [['write_file', { path: 'src/pages/index.astro', content: '<h1>New title</h1>\n' }]], [['done', { summary: 'Title changed.' }]]]);
    const r = await runAgent({ ai, model: 'm', repo, rules: '# Map', requests: ['Change the title'], photos: [], spend: spendOk });
    expect(r).toEqual({ summary: 'Title changed.', tokens: 400 });
    expect(new TextDecoder().decode((await repo.read('src/pages/index.astro'))!)).toBe('<h1>New title</h1>\n');
    const last = ai.seen.at(-1);
    expect(last[0].content).toContain('# Map');
    expect(last.find((m: any) => m.role === 'tool' && m.content === '<h1>Old title</h1>\n')).toMatchObject({ tool_call_id: 'c2_0' });
  });

  it('refuses protected and escaping paths; the file stays', async () => {
    const ai = scripted([[['write_file', { path: 'AGENTS.md', content: 'hacked' }], ['read_file', { path: '../x' }], ['delete_file', { path: '.git/config' }]],
      [['done', { summary: 'ok' }]]]);
    await runAgent({ ai, model: 'm', repo, rules: null, requests: ['x'], photos: [], spend: spendOk });
    const results = ai.seen.at(-1).filter((m: any) => m.role === 'tool').map((m: any) => m.content);
    expect(results).toEqual(['Refused: AGENTS.md is protected or outside the site.', 'Refused: ../x is outside the site.', 'Refused: .git/config is protected or outside the site.']);
    expect(new TextDecoder().decode((await repo.read('AGENTS.md'))!)).toBe('# Map\n');
  });

  it('a plain-text answer ends the loop (a question for the client)', async () => {
    const r = await runAgent({ ai: scripted(['Which page?']), model: 'm', repo, rules: null, requests: ['change it'], photos: [], spend: spendOk });
    expect(r.summary).toBe('Which page?');
  });

  it('stops when the budget is gone', async () => {
    await expect(runAgent({ ai: scripted([[['list_files', {}]]]), model: 'm', repo, rules: null, requests: ['x'], photos: [], spend: async () => false }))
      .rejects.toBeInstanceOf(BudgetError);
  });

  it('stops after maxSteps', async () => {
    await expect(runAgent({ ai: scripted([[['list_files', {}]]]), model: 'm', repo, rules: null, requests: ['x'], photos: [], spend: spendOk, maxSteps: 3 }))
      .rejects.toMatchObject({ code: 'steps' });
  });
});

describe('normalize', () => {
  it('reads the legacy flat shape (object arguments) and rebuilds an OpenAI assistant turn', () => {
    const { message, calls } = normalize({ response: '', tool_calls: [{ name: 'read_file', arguments: { path: 'a' } }] });
    expect(calls).toEqual([{ id: 'call_0', name: 'read_file', arguments: { path: 'a' } }]);
    expect(message.tool_calls[0]).toEqual({ id: 'call_0', type: 'function', function: { name: 'read_file', arguments: '{"path":"a"}' } });
  });
});

describe('userPrompt', () => {
  it('numbers follow-ups and lists photos with their public URL', () => {
    expect(userPrompt(['Add a post', 'Make it shorter'], ['public/uploads/a.jpg'])).toContain('2. Make it shorter');
    expect(userPrompt(['Add'], ['public/uploads/a.jpg'])).toContain('public/uploads/a.jpg (use as /uploads/a.jpg)');
  });
});
