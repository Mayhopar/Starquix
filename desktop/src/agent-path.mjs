// Where the user's agent programs live. An app opened from the Dock inherits launchd's PATH (/usr/bin:/bin:…), so main
// asks the user's login shell for theirs, once per launch.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const MARK = '__SQ_PATH__'; // rc files may print banners: only the text between two marks is the PATH

/** The login shell's PATH; the inherited one when the shell fails. Windows GUI apps already get the user's PATH. */
export async function loginPath({ env = process.env, platform = process.platform, run = runText } = {}) {
  const inherited = env.PATH ?? env.Path ?? '';
  if (platform === 'win32') return inherited;
  const shell = env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
  try { return (await run(shell, ['-ilc', `printf '${MARK}%s${MARK}' "$PATH"`])).split(MARK)[1] || inherited; }
  catch { return inherited; }
}

/** The first `name` on `pathList` outside `skipDirs`: Starquix's own shims add MCP flags an adapter must not get. */
export function findProgram(name, pathList, { skipDirs = [], platform = process.platform, isFile = isExecutable } = {}) {
  const win = platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const exts = win ? ['.exe', '.cmd', '.bat'] : [''];
  const skip = new Set(skipDirs.map(d => p.resolve(d)));
  for (const dir of pathList.split(p.delimiter)) {
    if (!dir || skip.has(p.resolve(dir))) continue;
    for (const ext of exts) {
      const file = p.join(dir, name + ext);
      if (isFile(file)) return file;
    }
  }
  return null;
}

function isExecutable(file) {
  try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; }
}
const exec = promisify(execFile);
const runText = async (file, args) => (await exec(file, args, { timeout: 10_000 })).stdout;
