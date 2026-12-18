import { expect, it, vi } from 'vitest';
import { runPostWriteCheck, runChecker } from '../src/editability-hook.mjs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const payload = file => ({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: file } });
it('reports already-written fields with exact paths', async () => {
  const file = "/tmp/it's a file.astro";
  const run = vi.fn(async () => ({ code: 1, diagnostics: [{ file, line: 1, column: 2, field: 'classes', code: 'dynamic-expression', reason: 'Dynamic class' }] }));
  const result = await runPostWriteCheck(payload(file), run);
  expect(run).toHaveBeenCalledWith([file]);
  expect(result.message).toContain('Already written; Starquix cannot edit these fields. Fix them in this turn.');
  expect(result.message).toContain(file);
});
it.each([null, {}, { tool_input: { file_path: '$(touch bad)' } }, payload(['bad']), payload('relative.astro')])('rejects malformed payload without running a command', async input => {
  const run = vi.fn(); expect(await runPostWriteCheck(input, run)).toMatchObject({ code: 2, message: expect.stringContaining('hook error') }); expect(run).not.toHaveBeenCalled();
});
it('ignores non Astro writes and reports checker failures', async () => {
  const run = vi.fn(); expect(await runPostWriteCheck(payload('/tmp/a.md'), run)).toEqual({ code: 0, message: '' }); expect(run).not.toHaveBeenCalled();
  expect(await runPostWriteCheck(payload('/tmp/a.astro'), async () => { throw Error('missing checker'); })).toMatchObject({ code: 2, message: expect.stringContaining('missing checker') });
});
it('passes spaces, apostrophes, and shell metacharacters as literal argv', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sq-hook-'));
  try {
    const script = path.join(dir, "check's file.mjs");
    await writeFile(script, 'console.log(JSON.stringify(process.argv.slice(2)))');
    const files = ["/tmp/it's a $(no-shell).astro"];
    expect((await runChecker(process.execPath, script, files)).diagnostics).toEqual(['check', '--json', ...files]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
