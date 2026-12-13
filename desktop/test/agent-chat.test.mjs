import { expect, it } from 'vitest';
import { agentSpec, resumeCommand } from '../src/agent-chat.mjs';

const opts = { programs: { claude: '/u/bin/claude', codex: '/u/bin/codex', opencode: '/u/bin/opencode' },
  adapters: { claude: '/app/claude-acp.js', codex: '/app/codex-acp.js' }, execPath: '/app/Starquix', path: '/u/bin:/usr/bin',
  env: { HOME: '/u', PATH: '/usr/bin', CLAUDECODE: '1', CLAUDE_CODE_OAUTH_TOKEN: 'secret', ELECTRON_RUN_AS_NODE: '1' } };

it('claude runs its adapter on the app runtime, pointed at the installed claude, with the login PATH', () => {
  expect(agentSpec('claude', opts)).toEqual({ command: '/app/Starquix', args: ['/app/claude-acp.js'],
    env: { HOME: '/u', PATH: '/u/bin:/usr/bin', ELECTRON_RUN_AS_NODE: '1', CLAUDE_CODE_EXECUTABLE: '/u/bin/claude' } });
});

it('codex gets CODEX_PATH; opencode runs its own acp command; none inherits CLAUDE* or ELECTRON_RUN_AS_NODE', () => {
  expect(agentSpec('codex', opts)).toEqual({ command: '/app/Starquix', args: ['/app/codex-acp.js'],
    env: { HOME: '/u', PATH: '/u/bin:/usr/bin', ELECTRON_RUN_AS_NODE: '1', CODEX_PATH: '/u/bin/codex' } });
  expect(agentSpec('opencode', opts)).toEqual({ command: '/u/bin/opencode', args: ['acp'], env: { HOME: '/u', PATH: '/u/bin:/usr/bin' } });
});

it('an agent that is not installed has no spec; Windows keeps its one Path key', () => {
  expect(agentSpec('codex', { ...opts, programs: { codex: null } })).toBeNull();
  expect(Object.keys(agentSpec('opencode', { ...opts, env: { Path: 'C:\\Windows' }, path: 'C:\\x' }).env)).toEqual(['Path']);
});

it("resumeCommand builds each CLI's resume and refuses ids that could carry shell syntax", () => {
  expect(resumeCommand('claude', 'b2f1-9c')).toBe('claude --resume b2f1-9c');
  expect(resumeCommand('codex', 'abc')).toBe('codex resume abc');
  expect(resumeCommand('opencode', 'ses_1')).toBe('opencode -s ses_1');
  expect(resumeCommand('claude', 'x; rm -rf ~')).toBeNull();
  expect(resumeCommand('gemini', 'abc')).toBeNull();
});
