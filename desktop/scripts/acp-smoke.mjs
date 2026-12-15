// Manual check of a REAL agent over ACP (plan Tasks 3 and 21). It uses your own signed-in agent: two short prompts in a
// fresh temp folder. Run: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/acp-smoke.mjs claude|codex|opencode
// SIGNED_OUT=1 (claude only): an empty CLAUDE_CONFIG_DIR, to see how a signed-out agent fails.
// MODEL=<id>: session/set_model first, for when the agent's own default model fails on your plan.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRpc } from '../src/acp-rpc.mjs';
import { findProgram, loginPath } from '../src/agent-path.mjs';

const agent = process.argv[2];
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-smoke-'));
const require = createRequire(import.meta.url);
const adapter = pkg => {
  const file = require.resolve(`${pkg}/package.json`); // open question 5
  const { bin } = JSON.parse(fs.readFileSync(file, 'utf8'));
  return path.join(path.dirname(file), typeof bin === 'string' ? bin : Object.values(bin)[0]);
};
const PATH = await loginPath();
const relayHome = process.env.STARQUIX_MCP_HOME || path.join(os.homedir(), '.starquix-mcp');
const program = findProgram(agent, PATH, { skipDirs: [path.join(relayHome, 'shims')] });
if (!program) { console.log(`${agent} is not on your login PATH`); process.exit(1); }
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE') && k !== 'ELECTRON_RUN_AS_NODE')), PATH,
  ...(process.env.SIGNED_OUT ? { CLAUDE_CONFIG_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'acp-empty-')) } : {}) };
const spec = agent === 'opencode' ? { command: program, args: ['acp'], env }
  : { command: process.execPath, env: { ...env, ELECTRON_RUN_AS_NODE: '1', ...(agent === 'claude' ? { CLAUDE_CODE_EXECUTABLE: program } : { CODEX_PATH: program }) },
      args: [adapter(agent === 'claude' ? '@agentclientprotocol/claude-agent-acp' : '@agentclientprotocol/codex-acp')] };
console.log('program:', program, '\nspawn:', spec.command, spec.args.join(' '), '\ncwd:', cwd);

const child = spawn(spec.command, spec.args, { cwd, env: spec.env, stdio: ['pipe', 'pipe', 'inherit'] });
const rpc = createRpc({
  write: l => child.stdin.write(l),
  onRequest: async (method, params) => {
    console.log('\n[asks]', method, params?.toolCall?.title, params?.options?.map(o => o.kind).join(','));
    return { outcome: { outcome: 'selected', optionId: params.options.find(o => o.kind.startsWith('reject'))?.optionId } };
  },
  onNotification: (method, p) => {
    const u = p?.update;
    if (!u) console.log(`\n[${method}]`, JSON.stringify(p)?.slice(0, 200)); // adapters send their own extensions too
    else if (u.sessionUpdate === 'agent_message_chunk') process.stdout.write(u.content?.text ?? '');
    else console.log(`\n[${u.sessionUpdate}]`, u.title ?? '');
  },
});
child.stdout.setEncoding('utf8'); child.stdout.on('data', rpc.feed);
child.on('close', code => { console.log('\nagent exited', code); rpc.close(new Error('exited')); });

try {
  const init = await rpc.request('initialize', { protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'starquix-smoke', version: '0' } });
  console.log('agent:', init.agentInfo, 'loadSession:', init.agentCapabilities?.loadSession, 'authMethods:', init.authMethods);
  const launcher = path.join(relayHome, 'bin', 'starquix-mcp');
  const { sessionId } = await rpc.request('session/new', { cwd, mcpServers: [{ name: 'starquix', command: launcher, args: [], env: [] }] });
  console.log('session:', sessionId);
  if (process.env.MODEL) await rpc.request('session/set_model', { sessionId, modelId: process.env.MODEL });
  for (const text of ['Reply with one word: ok. Then name the MCP servers you can use.', 'Create a file hello.txt containing hi.']) {
    console.log('\n[stop]', (await rpc.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })).stopReason);
  }
  console.log(`\nResume check, in ${cwd}:`, { claude: `claude --resume ${sessionId}`, codex: `codex resume ${sessionId}`, opencode: `opencode -s ${sessionId}` }[agent]);
} catch (error) { console.log('\nFAILED:', error.code, error.message); }
child.kill();
