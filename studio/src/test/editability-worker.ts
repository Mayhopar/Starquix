import { runAgent } from '../agent';
import type { Repo } from '../repo';

export default { async fetch() {
  const files = new Map([['src/old.astro', '<div class={unknown()} /><p>Old</p>']]);
  const writes: string[] = [], results: string[] = [];
  const repo = {
    read: async (file: string) => files.has(file) ? new TextEncoder().encode(files.get(file)) : null,
    write: async (file: string, content: string) => { writes.push(file); files.set(file, content); },
  } as unknown as Repo;
  let step = 0;
  const ai = { run: async (_model: string, input: any) => {
    results.push(...input.messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content));
    const calls = [
      ['write_file', { path: 'src/good.astro', content: '<p>Hello</p>' }],
      ['edit_file', { path: 'src/old.astro', old: 'Old', new: 'New' }],
      ['write_file', { path: 'src/bad.astro', content: '<img src={lookup()} />' }],
      ['write_file', { path: 'src/branch.astro', content: '<p>{show ? <span>Hi</span> : runtime()}</p>' }],
      ['done', { summary: 'Finished' }],
    ];
    const [name, args] = calls[step++];
    return { tool_calls: [{ name, arguments: args }] };
  } };
  await runAgent({ ai, repo, model: 'test', rules: null, requests: ['test'], photos: [], spend: async () => true });
  return Response.json({ writes, files: Object.fromEntries(files), results });
} };
