// Claude PostToolUse schema: https://code.claude.com/docs/en/hooks#posttooluse-input
// An observer of completed writes. Never writes project files or rolls anything back.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
export async function runPostWriteCheck(input, run) {
  try {
    if (!input || input.hook_event_name !== 'PostToolUse' || !['Write', 'Edit'].includes(input.tool_name)) throw new Error('Expected a Write or Edit PostToolUse payload');
    const file = input.tool_input?.file_path;
    if (typeof file !== 'string' || !file || file.includes('\0') || !path.isAbsolute(file)) throw new Error('tool_input.file_path must be an absolute file path');
    if (!file.endsWith('.astro')) return { message: '', code: 0 };
    const result = await run([file]);
    if (!Array.isArray(result.diagnostics)) throw new Error('Invalid checker result');
    return { code: result.code, message: result.diagnostics.length
      ? 'Already written; Starquix cannot edit these fields. Fix them in this turn.\n' + result.diagnostics.map(d => `${d.file}:${d.line}:${d.column} ${d.field} ${d.code}: ${d.reason}`).join('\n')
      : result.code ? 'Starquix post-write check failed; run starquix check on the affected file.' : '' };
  } catch (error) { return { code: 2, message: `Starquix hook error: ${error.message}` }; }
}
export async function runChecker(execPath, checkScript, files) {
  try {
    const { stdout } = await promisify(execFile)(execPath, [checkScript, 'check', '--json', ...files], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    return { code: 0, diagnostics: JSON.parse(stdout) };
  } catch (error) {
    if (error.code === 1) return { code: 1, diagnostics: JSON.parse(error.stdout) };
    throw new Error(error.stderr || error.message);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let result;
  try {
    let input = ''; for await (const chunk of process.stdin) input += chunk;
    result = await runPostWriteCheck(JSON.parse(input), files => runChecker(process.execPath, process.argv[2], files));
  } catch (error) { result = { code: 2, message: `Starquix hook error: ${error.message}` }; }
  // additionalContext delivers the diagnostic without pretending the completed write was blocked.
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: result.message } }));
}
