import { checkEditableFiles } from './shared/sq-editable-capabilities.js';
export const usage = 'Usage: starquix check [--json] <files>';
export async function runCheck(args: readonly string[], io: {
  read(file: string): Promise<string>; out(text: string): void; error(text: string): void;
}): Promise<number> {
  const json = args.includes('--json');
  const files = args.filter(arg => arg !== '--json');
  if (!files.length || files.some(file => file.startsWith('-'))) { io.error(usage); return 2; }
  let status = 0;
  const sources: { file: string; source: string }[] = [];
  for (const file of files) {
    try { sources.push({ file, source: await io.read(file) }); }
    catch (error) { status = 2; io.error(`${file}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  const diagnostics = await checkEditableFiles(sources);
  if (json) io.out(JSON.stringify(diagnostics));
  else for (const d of diagnostics) io.out(`${d.file}:${d.line}:${d.column} ${d.code}: ${d.reason}`);
  return Math.max(status, diagnostics.length ? 1 : 0);
}
