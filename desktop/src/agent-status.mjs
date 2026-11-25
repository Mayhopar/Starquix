// Which coding agents the user is signed in to (the import report's "Send to Claude Code / Codex"). Each CLI is asked
// itself — `claude auth status`, `codex login status` — through the user's own shell with their profile, so it is
// found on the same PATH as in the Terminal. Their credentials are never read: only the answer is searched.
import { execFile } from 'node:child_process';

const ASK = {
  claude: { line: 'claude auth status', yes: out => /"loggedIn"\s*:\s*true/.test(out) },
  codex: { line: 'codex login status', yes: out => /logged in/i.test(out) && !/not logged in/i.test(out) },
};
const TIMEOUT_MS = 10_000; // a shell profile that waits for input, or an agent that hangs, counts as not signed in

/** How to run a command line in the user's shell, with their profile (PATH). */
export function shellLine(env, platform = process.platform) {
  if (platform === 'win32') return line => ['powershell.exe', ['-NoLogo', '-NoProfile', '-Command', line]];
  return line => [env.SHELL || '/bin/zsh', ['-lic', line]];
}

// Both streams: codex says it on stderr.
const run = (file, args, env) => new Promise(resolve => execFile(file, args, { env, timeout: TIMEOUT_MS, windowsHide: true },
  (error, stdout, stderr) => resolve({ ok: !error, out: `${stdout ?? ''}\n${stderr ?? ''}` })));

/** { claude, codex }: signed in. Not installed, not answering in time or answering no: false. */
export async function agentsSignedIn({ env = process.env, platform = process.platform, exec = run } = {}) {
  const shell = shellLine(env, platform);
  const ask = async ({ line, yes }) => { const [file, args] = shell(line); const r = await exec(file, args, env); return r.ok && yes(r.out); };
  const [claude, codex] = await Promise.all([ask(ASK.claude), ask(ASK.codex)]);
  return { claude, codex };
}
