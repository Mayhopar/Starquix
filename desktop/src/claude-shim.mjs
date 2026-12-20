#!/usr/bin/env node
// Terminal-scoped claude shim: finds the real claude further down PATH, folds
// the Starquix hook settings into any user --settings (Claude Code's --settings
// is last-wins), and execs the real claude. Never writes global config.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeClaudeSettings } from './agents.mjs';

const selfShim = process.env.SQ_CLAUDE_SHIM;
const mcpArg = process.env.SQ_CLAUDE_MCP_CONFIG;
const hookSettingsPath = process.env.SQ_CLAUDE_HOOK_SETTINGS;

const load = value => {
  try { if (value && existsSync(value)) return JSON.parse(readFileSync(value, 'utf8')); } catch {}
  try { return JSON.parse(value); } catch { return {}; }
};

const real = (process.env.PATH ?? '').split(':').map(d => d && join(d, 'claude')).find(candidate => {
  try { return candidate && existsSync(candidate) && realpathSync(candidate) !== realpathSync(selfShim); } catch { return false; }
});
if (!real) { console.error('claude: not found on PATH'); process.exit(127); }

const args = process.argv.slice(2);
const user = [];
let mergedPath = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--settings' && i + 1 < args.length) {
    const ours = load(hookSettingsPath);
    const theirs = load(args[i + 1]);
    const merged = mergeClaudeSettings(ours, theirs);
    const dir = mkdtempSync(join(tmpdir(), 'sq-claude-settings-'));
    mergedPath = join(dir, 'settings.json');
    writeFileSync(mergedPath, JSON.stringify(merged));
    i++;
  } else user.push(args[i]);
}
const child = spawn(real, [mcpArg, '--settings', mergedPath ?? hookSettingsPath, ...user], { stdio: 'inherit' });
child.on('error', error => { console.error(`claude: ${error.message}`); process.exit(127); });
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
