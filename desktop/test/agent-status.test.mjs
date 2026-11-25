import { describe, it, expect } from 'vitest';
import { agentsSignedIn, shellLine } from '../src/agent-status.mjs';

const answers = map => async (file, args) => map[args.at(-1)] ?? { ok: false, out: '' };

describe('agentsSignedIn', () => {
  it('asks each CLI itself, in the user’s shell with their profile', async () => {
    const asked = [];
    await agentsSignedIn({ env: { SHELL: '/bin/bash' }, platform: 'darwin', exec: async (file, args) => { asked.push([file, ...args]); return { ok: false, out: '' }; } });
    expect(asked).toEqual([['/bin/bash', '-lic', 'claude auth status'], ['/bin/bash', '-lic', 'codex login status']]);
    expect(shellLine({}, 'win32')('codex login status')).toEqual(['powershell.exe', ['-NoLogo', '-NoProfile', '-Command', 'codex login status']]);
  });

  it('signed in only when the CLI answers so; not installed, failing or signed out is false', async () => {
    expect(await agentsSignedIn({ env: {}, platform: 'darwin', exec: answers({
      'claude auth status': { ok: true, out: 'profile noise\n{\n  "loggedIn": true,\n  "authMethod": "claude.ai"\n}' },
      'codex login status': { ok: true, out: 'Logged in using ChatGPT' },
    }) })).toEqual({ claude: true, codex: true });
    expect(await agentsSignedIn({ env: {}, platform: 'darwin', exec: answers({
      'claude auth status': { ok: true, out: '{"loggedIn": false}' },
      'codex login status': { ok: false, out: 'Not logged in' },
    }) })).toEqual({ claude: false, codex: false });
  });
});
