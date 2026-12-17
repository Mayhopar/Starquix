import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { agentSpec, createAgentChats, resumeCommand } from '../src/agent-chat.mjs';

const opts = { programs: { claude: '/u/bin/claude', codex: '/u/bin/codex', opencode: '/u/bin/opencode' },
  adapters: { claude: '/app/claude-acp.js', codex: '/app/codex-acp.js' }, execPath: '/app/Starquix', path: '/u/bin:/usr/bin',
  env: { HOME: '/u', PATH: '/usr/bin', CLAUDECODE: '1', CLAUDE_CODE_OAUTH_TOKEN: 'secret', ELECTRON_RUN_AS_NODE: '1' } };

it('claude runs its adapter on the app runtime, pointed at the installed claude, with the login PATH', () => {
  expect(agentSpec('claude', opts)).toEqual({ command: '/app/Starquix', args: ['/app/claude-acp.js'],
    env: { HOME: '/u', PATH: '/u/bin:/usr/bin', ELECTRON_RUN_AS_NODE: '1', CLAUDE_CODE_EXECUTABLE: '/u/bin/claude' } });
});

it('claude always uses the subscription login: an API key or auth token in the environment never reaches it', () => {
  const env = { ...opts.env, ANTHROPIC_API_KEY: 'sk-ant-x', ANTHROPIC_AUTH_TOKEN: 'tok' };
  expect(agentSpec('claude', { ...opts, env }).env).toEqual(
    { HOME: '/u', PATH: '/u/bin:/usr/bin', ELECTRON_RUN_AS_NODE: '1', CLAUDE_CODE_EXECUTABLE: '/u/bin/claude' });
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

const FAKE = path.resolve(import.meta.dirname, 'fixtures/fake-acp-agent.mjs');
const live = [];
afterEach(() => { live.splice(0).forEach(c => c.closeAll()); });
const cwd = os.tmpdir();

function rig({ mode = 'ok', installed = true, graceMs } = {}) {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'acp-')), 'sent.jsonl');
  const events = [];
  const chats = createAgentChats({
    spawn: (spec, dir) => spawn(spec.command, spec.args, { cwd: dir, env: spec.env, stdio: 'pipe' }),
    specFor: async () => (installed ? { command: process.execPath, args: [FAKE], env: { ...process.env, FAKE_ACP_MODE: mode, FAKE_ACP_LOG: log } } : null),
    emit: (...e) => events.push(e),
    mcpServers: [{ name: 'starquix', command: '/relay', args: [], env: [] }],
    clientInfo: { name: 'starquix', version: 'test' }, graceMs });
  live.push(chats);
  const sent = () => fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  return { chats, events, sent };
}
const until = async check => {
  const end = Date.now() + 4000;
  while (!check()) { if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 20)); }
};

it('start opens a session with the Starquix relay and no sign-in capability; a prompt streams its reply', async () => {
  const { chats, events, sent } = rig();
  await expect(chats.start('p', 't1', 'claude', cwd)).resolves.toEqual({ sessionId: 'fake-1' });
  const [init, created] = sent();
  expect(init.params.clientCapabilities).toEqual({ fs: { readTextFile: false, writeTextFile: false }, terminal: false });
  expect(created).toMatchObject({ method: 'session/new', params: { cwd, mcpServers: [{ name: 'starquix', command: '/relay', args: [], env: [] }] } });
  await expect(chats.prompt('p', 't1', 'hi')).resolves.toEqual({ stopReason: 'end_turn' });
  expect(events).toContainEqual(['agent-update', 'p', 't1', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'echo: hi' } }]);
});

it('a saved session reloads, and its history replays as updates', async () => {
  const { chats, events, sent } = rig();
  await expect(chats.start('p', 't1', 'codex', cwd, 'fake-1')).resolves.toEqual({ sessionId: 'fake-1' });
  expect(sent()[1]).toMatchObject({ method: 'session/load', params: { sessionId: 'fake-1', cwd } });
  expect(events.map(e => e[3].sessionUpdate)).toEqual(['user_message_chunk', 'agent_message_chunk']);
});

it('a saved session the agent cannot find (never prompted) starts a new one instead of failing', async () => {
  const { chats, sent } = rig();
  await expect(chats.start('p', 't1', 'claude', cwd, 'gone')).resolves.toEqual({ sessionId: 'fake-1' });
  expect(sent().slice(1).map(m => m.method)).toEqual(['session/load', 'session/new']);
  expect(sent()[2]).toMatchObject({ params: { cwd, mcpServers: [{ name: 'starquix', command: '/relay', args: [], env: [] }] } });
});

it('any other session/load failure still fails the start', async () => {
  await expect(rig().chats.start('p', 't1', 'claude', cwd, 'broken')).resolves.toMatchObject({ error: 'failed', detail: 'Internal error' });
});

it('not installed, signed out and bad input come back as plain codes', async () => {
  await expect(rig({ installed: false }).chats.start('p', 't1', 'claude', cwd)).resolves.toEqual({ error: 'not-installed' });
  await expect(rig({ mode: 'auth' }).chats.start('p', 't1', 'claude', cwd)).resolves.toMatchObject({ error: 'signed-out' });
  await expect(rig().chats.start('p', 't 1', 'claude', cwd)).resolves.toMatchObject({ error: 'failed' });
  await expect(rig().chats.start('p', 't1', 'gemini', cwd)).resolves.toMatchObject({ error: 'failed' });
});

it("a permission request reaches the renderer, and the user's pick goes back to the agent", async () => {
  const { chats, events } = rig({ mode: 'ask' });
  await chats.start('p', 't1', 'claude', cwd);
  const reply = chats.prompt('p', 't1', 'write');
  await until(() => events.some(e => e[0] === 'agent-permission'));
  const ask = events.find(e => e[0] === 'agent-permission')[3];
  expect(ask).toMatchObject({ id: '1', toolCall: { title: 'Write hello.txt' }, options: [{ optionId: 'yes' }, { optionId: 'no' }] });
  chats.answer('p', 't1', ask.id, 'no');
  await expect(reply).resolves.toEqual({ stopReason: 'end_turn' });
  expect(events.at(-1)[3].content.text).toBe('echo: write | {"outcome":"selected","optionId":"no"}');
});

it('cancel answers an open permission request with cancelled and tells the agent', async () => {
  const { chats, events, sent } = rig({ mode: 'ask' });
  await chats.start('p', 't1', 'claude', cwd);
  const reply = chats.prompt('p', 't1', 'write');
  await until(() => events.some(e => e[0] === 'agent-permission'));
  chats.cancel('p', 't1');
  await expect(reply).resolves.toEqual({ stopReason: 'end_turn' });
  await until(() => sent().some(m => m.method === 'session/cancel'));
  expect(events.at(-1)[3].content.text).toBe('echo: write | {"outcome":"cancelled"}');
});

it('a crash ends the prompt and tells the renderer, with the last stderr lines', async () => {
  const { chats, events } = rig({ mode: 'crash' });
  await chats.start('p', 't1', 'claude', cwd);
  await expect(chats.prompt('p', 't1', 'boom')).resolves.toMatchObject({ error: 'exited' });
  await until(() => events.some(e => e[0] === 'agent-exit'));
  expect(events.find(e => e[0] === 'agent-exit')[3]).toEqual({ code: 3, detail: 'fake agent crashed' });
});

it('a turn that ends with no reply says so, with the stderr tail (codex with a model not on the plan)', async () => {
  const { chats } = rig({ mode: 'silent' });
  await chats.start('p', 't1', 'codex', cwd);
  await expect(chats.prompt('p', 't1', 'hi')).resolves.toEqual({ stopReason: 'end_turn', noReply: true, detail: 'model not supported' });
});

it('keep stops no other project (project tabs), release stops after the grace, and a stop is silent', async () => {
  const { chats, events } = rig({ graceMs: 30 });
  await chats.start('a', 't1', 'claude', cwd); await chats.start('b', 't1', 'claude', cwd);
  chats.keep('b');
  await expect(chats.prompt('a', 't1', 'x')).resolves.toEqual({ stopReason: 'end_turn' });
  await expect(chats.prompt('b', 't1', 'x')).resolves.toEqual({ stopReason: 'end_turn' });
  chats.release('b'); await new Promise(r => setTimeout(r, 100));
  await expect(chats.prompt('b', 't1', 'x')).resolves.toEqual({ error: 'exited' });
  expect(events.filter(e => e[0] === 'agent-exit')).toEqual([]);
});
