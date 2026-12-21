import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BudgetError, IMAGE_MODEL, IMAGE_TOKENS, normalize, runAgent, userPrompt } from './agent';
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
  const seen: any[] = []; const images: any[] = [];
  let i = 0;
  return {
    seen, images,
    run: async (model: string, input: any) => {
      if (model === IMAGE_MODEL) { images.push(input); return { image: btoa('\xff\xd8\xff') }; } // a JPEG's first bytes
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
      [['edit_file', { path: 'src/pages/index.astro', old: 'Old title', new: 'New title' }]], [['done', { summary: 'Title changed.' }]]]);
    const r = await runAgent({ ai, model: 'm', repo, rules: '# Map', requests: ['Change the title'], photos: [], spend: spendOk });
    expect(r).toEqual({ summary: 'Title changed.', tokens: 400 });
    expect(new TextDecoder().decode((await repo.read('src/pages/index.astro'))!)).toBe('<h1>New title</h1>\n');
    const last = ai.seen.at(-1);
    expect(last[0].content).toContain('# Map');
    expect(last[0].content).toMatch(/"the title".*big visible heading.*browser-tab <title> only/); // owner 2026-11-30: it changed the tab title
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

  const text = async (p: string) => new TextDecoder().decode((await repo.read(p))!);
  const results = (ai: ReturnType<typeof scripted>) => ai.seen.at(-1).filter((m: any) => m.role === 'tool').map((m: any) => m.content);

  it('edit_file replaces one exact snippet; everything else stays byte for byte (icon-font glyphs too)', async () => {
    await repo.write('src/x.astro', '<i>\uf502</i>\n<input value="Comment" />\n');
    const ai = scripted([[['edit_file', { path: 'src/x.astro', old: 'value="Comment"', new: 'value="Send"' }]], [['done', { summary: 'ok' }]]]);
    await runAgent({ ai, model: 'm', repo, rules: null, requests: ['x'], photos: [], spend: spendOk });
    expect(await text('src/x.astro')).toBe('<i>\uf502</i>\n<input value="Send" />\n');
  });

  it('edit_file refuses a snippet that is missing or not unique; write_file only creates new files', async () => {
    await repo.write('src/x.astro', '<p>a</p><p>b</p>\n');
    const ai = scripted([[['edit_file', { path: 'src/x.astro', old: 'zzz', new: 'y' }], ['edit_file', { path: 'src/x.astro', old: '<p>', new: '<div>' }],
      ['write_file', { path: 'src/x.astro', content: 'whole new file' }], ['write_file', { path: 'src/new.md', content: 'hi' }]], [['done', { summary: 'ok' }]]]);
    await runAgent({ ai, model: 'm', repo, rules: null, requests: ['x'], photos: [], spend: spendOk });
    expect(results(ai)).toEqual(['Refused: that text is not in src/x.astro. Copy it exactly from read_file.',
      'Refused: that text is in src/x.astro 2 times. Include more around it so it is unique.',
      'Refused: src/x.astro already exists. Change it with edit_file.', 'Wrote src/new.md.']);
    expect(await text('src/x.astro')).toBe('<p>a</p><p>b</p>\n');
    expect(await text('src/new.md')).toBe('hi');
  });

  it('read_file shows a big file in parts, whole lines, and says how to read on', async () => {
    const lines = Array.from({ length: 300 }, (_, i) => `line ${i + 1} ${'x'.repeat(100)}`);
    await repo.write('src/big.astro', lines.join('\n'));
    const ai = scripted([[['read_file', { path: 'src/big.astro' }]], [['read_file', { path: 'src/big.astro', start_line: 190 }]], [['done', { summary: 'ok' }]]]);
    await runAgent({ ai, model: 'm', repo, rules: null, requests: ['x'], photos: [], spend: spendOk });
    const [first, second] = results(ai);
    expect(first.startsWith('line 1 x')).toBe(true);
    expect(first).toMatch(/\[Lines 1–\d+ of 300\. Read on with start_line: (\d+)\.\]$/);
    expect(first.length).toBeLessThanOrEqual(20_000);
    expect(second.startsWith('line 190 x')).toBe(true);
    expect(second.endsWith(`${lines[299]}\n[Lines 190–300 of 300.]`)).toBe(true);
  });

  it('an empty reply is never reported as done: the model is asked to go on', async () => {
    const ai = scripted(['', [['done', { summary: ' ' }]], [['done', { summary: 'Title changed.' }]]]);
    const r = await runAgent({ ai, model: 'm', repo, rules: null, requests: ['x'], photos: [], spend: spendOk });
    expect(r.summary).toBe('Title changed.');
    expect(ai.seen[1].at(-1)).toMatchObject({ role: 'user', content: expect.stringContaining('call done') });
    expect(ai.seen[2].at(-1)).toMatchObject({ role: 'tool', content: expect.stringContaining('call done') }); // an empty done summary too
  });

  it('a plain-text answer ends the loop (a question for the client)', async () => {
    const r = await runAgent({ ai: scripted(['Which page?']), model: 'm', repo, rules: null, requests: ['change it'], photos: [], spend: spendOk });
    expect(r.summary).toBe('Which page?');
  });

  it('sees the earlier messages of the chat between the rules and the new request (owner 2026-12-01: "where is zalupa?")', async () => {
    const ai = scripted([[['done', { summary: 'ok' }]]]);
    const history = [{ role: 'user' as const, content: 'write zalupa in the title' }, { role: 'assistant' as const, content: "The preview didn't build." }];
    await runAgent({ ai, model: 'm', repo, rules: null, history, requests: ["where's zalupa"], photos: [], spend: spendOk });
    expect(ai.seen[0].slice(1)).toEqual([...history, { role: 'user', content: "where's zalupa" }]);
  });

  it('generate_image makes a picture with the image model, saves it in the site and counts against the budget', async () => {
    const ai = scripted([[['generate_image', { prompt: 'A cosy bakery storefront at dawn', name: 'Bakery front!' }],
      ['generate_image', { prompt: 'Another one', name: 'Bakery front' }], ['generate_image', { prompt: ' ', name: 'x' }]], [['done', { summary: 'ok' }]]]);
    const spent: number[] = [];
    await runAgent({ ai, model: 'm', repo, rules: null, requests: ['add a picture of our shop'], photos: [], spend: async n => { spent.push(n); return true; } });
    expect(ai.images).toEqual([{ prompt: 'A cosy bakery storefront at dawn', steps: 8 }, { prompt: 'Another one', steps: 8 }]);
    expect(results(ai)).toEqual(['Saved public/uploads/bakery-front.jpg. Use it as /uploads/bakery-front.jpg.',
      'Saved public/uploads/bakery-front-2.jpg. Use it as /uploads/bakery-front-2.jpg.', 'Refused: describe the picture in prompt.']);
    expect(await repo.read('public/uploads/bakery-front.jpg')).toEqual(new Uint8Array([0xff, 0xd8, 0xff]));
    expect(spent.filter(n => n === IMAGE_TOKENS)).toHaveLength(2);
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
  it('lists photos with their public URL', () => {
    expect(userPrompt(['Add'], ['public/uploads/a.jpg'])).toContain('public/uploads/a.jpg (use as /uploads/a.jpg)');
  });
  it('a follow-up on a draft is only the new message: the earlier asks are in the chat above, in the order they came (owner 2026-12-01: "What did I just ask you?" got the draft\'s last change)', () => {
    const p = userPrompt(['Zalupa', 'Zalupa HD', 'What did I just ask you?'], []);
    expect(p).toMatch(/What did I just ask you\?$/);
    expect(p).toContain('draft');
    expect(p).not.toContain('Zalupa');
  });
});

it('checks full proposed Astro before repo.write, including old unsupported regions', async () => {
  const source = '<div class={runtime()}><p>Old</p><img src={lookup()} /></div>';
  await repo.write('src/bad.astro', source);
  const { vi } = await import('vitest');
  const write = vi.spyOn(repo, 'write');
  const ai = scripted([[['edit_file', { path: 'src/bad.astro', old: 'Old', new: 'New' }],
    ['write_file', { path: 'src/new.astro', content: source }]], [['done', { summary: 'refused' }]]]);
  await runAgent({ ai, model: 'm', repo, rules: null, requests: ['edit'], photos: [], spend: spendOk });
  expect(write).not.toHaveBeenCalled();
  expect(new TextDecoder().decode((await repo.read('src/bad.astro'))!)).toBe(source);
  const results = ai.seen.at(-1).filter((m: any) => m.role === 'tool').map((m: any) => m.content);
  expect(results).toHaveLength(2);
  for (const result of results) { expect(result).toMatch(/:1:\d+ dynamic-expression/); expect(result.split('\n').length).toBeGreaterThan(1); }
});
