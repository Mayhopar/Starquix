// Ban-safety rules (docs/plans/2026-12-13-agent-tabs-design.md): Starquix never touches an agent's login.
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { agentSpec } from '../src/agent-chat.mjs';

const SRC = path.resolve(import.meta.dirname, '../src');
const FORBIDDEN = [
  /\.credentials\.json/, // Claude Code's login file
  /Claude Code-credentials/, // its keychain item
  /find-generic-password/, // reading any keychain item
  /CLAUDE_CODE_OAUTH_TOKEN/,
  /\.codex[\\/]+auth\.json/, // Codex's login file
  /auth\s*:\s*\{\s*terminal/, /terminal-auth/, // turning on the Claude adapter's sign-in methods
];

it('no desktop source reads an agent login or turns on adapter sign-in', () => {
  const files = fs.readdirSync(SRC, { recursive: true }).filter(f => /\.(m?js|cjs)$/.test(f));
  const hits = files.flatMap(f => {
    const text = fs.readFileSync(path.join(SRC, f), 'utf8');
    return FORBIDDEN.filter(r => r.test(text)).map(r => `${f}: ${r}`);
  });
  expect(hits).toEqual([]);
});

it('agent processes inherit no Claude session or token variables', () => {
  const env = { PATH: '/bin', HOME: '/h', CLAUDE_CODE_OAUTH_TOKEN: 'x', CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1' };
  for (const agent of ['claude', 'codex', 'opencode']) {
    const spec = agentSpec(agent, { programs: { claude: '/c', codex: '/x', opencode: '/o' }, adapters: { claude: '/a', codex: '/b' },
      execPath: '/e', env, path: '/bin' });
    expect(Object.keys(spec.env).filter(k => k.startsWith('CLAUDE') && k !== 'CLAUDE_CODE_EXECUTABLE')).toEqual([]);
  }
});
