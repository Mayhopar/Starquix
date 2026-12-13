# Agent tabs Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** The Footer's AI tab holds many session tabs: Claude, Codex and OpenCode chats (each with a Chat/Terminal
toggle on the same session), plain terminals, and the built-in Starquix AI, without ever touching a user's agent login.

**Architecture:** Electron main runs one ACP agent process per agent tab (`desktop/src/agent-chat.mjs`), talking
JSON-RPC over the agent's stdio through a 60-line client (`acp-rpc.mjs`). Claude and Codex run through their ACP
adapters on the app's own Node runtime, pointed at the user's installed `claude` / `codex`; OpenCode runs `opencode acp`.
The renderer keeps every tab in `AIContext`'s session list, folds ACP updates into the existing `AIMessage` shape, and
draws them with the existing `AIChat` / `ReplyFeed`. `terminal.mjs` grows from one shell per project to one per tab.

**Tech Stack:** Electron 44 main (ESM .mjs, vitest), React + TS renderer (vitest + jsdom), node-pty + xterm,
`@agentclientprotocol/claude-agent-acp` 0.117.1, `@agentclientprotocol/codex-acp` 2.14.1. No ACP SDK (design D6).

**Design:** `docs/plans/2026-12-13-agent-tabs-design.md`. Read its ban-safety table before Task 1. Every task keeps it.

---

## Ground rules

- Work in `/Users/olegmayhopar/Projects/starquix/app/.worktrees/agent-tabs` (branch `feat/agent-tabs`, from `main` 002fc93).
- Commits: get the owner's yes once before the first commit on this branch. Then one commit per task. Never push.
- Ban-safety, every task: no code reads `~/.claude`, the keychain or `~/.codex/auth.json`; no Starquix sign-in UI for
  any agent; no token in any env Starquix builds. Task 10's test enforces it from then on.
- Desktop tests: `cd desktop && npx vitest run test/<file>`. Renderer tests: `cd app && npx vitest run <path>`.
- After each task, run the full gate (Task 0's commands) and report the delta against the baseline.

## Facts this plan relies on (checked 2026-12-13)

| Fact | Evidence |
|---|---|
| `opencode acp` answers `initialize` over stdio, `loadSession: true`, auth method "Run `opencode auth login`" | probe on the owner's Mac, opencode 1.1.53 |
| `claude-agent-acp` answers a hand-written JSON-RPC `initialize`, `loadSession: true`, `authMethods: []` | probe, adapter 0.110.0 with `CLAUDE_CODE_EXECUTABLE` |
| The Claude adapter reads `CLAUDE_CODE_EXECUTABLE` before any bundled binary | `claude-agent-acp/dist/claude-cli.js:20` |
| The Claude adapter offers sign-in methods only when the client sends `clientCapabilities.auth.terminal` | `dist/v1/acp-agent.js:532` |
| `codex-acp` starts OpenAI's App Server; `CODEX_PATH` overrides its bundled `@openai/codex` | codex-acp README |
| "Not signed in" is JSON-RPC error `-32000` | `@agentclientprotocol/sdk` `core/jsonrpc.js:1040` |
| Resume commands: `claude --resume <id>`, `codex resume <id>`, `opencode -s <id>` | `--help` of the installed CLIs |
| main inherits launchd's PATH; there is no login-shell PATH code yet | desktop map, `main.mjs` |
| `terminal.mjs` keeps one shell per project; `keepOnly` kills other projects' shells | `terminal.mjs:75-126` |
| Built-in chats are plain `useState`, never persisted | `AIContext.tsx:145-147` |
| `AIProvider` has no `projectId` prop; Editor mounts it at `Editor.tsx:1088` under `EditorProvider key={projectId}` | renderer map |
| Six Footer tests mock `useAI` with `sessions: [{ id: 'chat-1', messages: [] }]` (no `kind`) | renderer map |
| `Footer.failure.test.tsx:119` clicks the Terminal segment button | grep |

## Open questions the spike (Task 3) settles before product code

1. Do both adapters run under Electron's Node (`ELECTRON_RUN_AS_NODE=1`)?
2. Do all three agents accept the stdio `mcpServers` entry and list the Starquix tools?
3. Does each resume command open the SAME session ACP created, and does a turn typed in the terminal show after a
   `session/load` (no fork)?
4. Where does a signed-out Claude fail: `session/new` or `session/prompt`, and with `-32000`?
5. Does `require.resolve('<adapter>/package.json')` work for both adapters?

If 1, 2 or 3 fails for an agent, stop and bring the result to the owner before Task 4.

---

### Task 0: Baseline

**Files:** none.

**Step 1: Install**

Run: `cd /Users/olegmayhopar/Projects/starquix/app/.worktrees/agent-tabs && npm ci && npm ci --prefix desktop`

**Step 2: Record the gate**

Run each, save the last lines in this plan's log (bottom):
- `npm test --prefix desktop 2>&1 | tail -6` (pass/fail counts, names of failing tests)
- `cd app && npx vitest run 2>&1 | tail -6`
- `cd app && npx tsc --noEmit -p . 2>&1 | tail -3`
- `git -C . rev-parse HEAD` (expect `002fc93…`)

Expected: numbers recorded. "No regressions" later means: same counts, same failing names.

---

### Task 1: ACP JSON-RPC client

**Files:**
- Create: `desktop/src/acp-rpc.mjs`
- Test: `desktop/test/acp-rpc.test.mjs`

**Step 1: Write the failing test**

```js
import { expect, it } from 'vitest';
import { createRpc } from '../src/acp-rpc.mjs';

function rig(onRequest = () => ({})) {
  const sent = []; const notes = [];
  const rpc = createRpc({ write: line => sent.push(JSON.parse(line)), onRequest,
    onNotification: (method, params) => notes.push([method, params]) });
  return { rpc, sent, notes };
}
const line = m => `${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`;

it('a request resolves with the response carrying its id, across split chunks', async () => {
  const { rpc, sent } = rig();
  const a = rpc.request('initialize', { protocolVersion: 1 }); const b = rpc.request('session/new', { cwd: '/p' });
  expect(sent.map(m => [m.jsonrpc, m.id, m.method])).toEqual([['2.0', 1, 'initialize'], ['2.0', 2, 'session/new']]);
  const two = line({ id: 2, result: { sessionId: 's' } });
  rpc.feed(two.slice(0, 9)); rpc.feed(two.slice(9) + line({ id: 1, result: { protocolVersion: 1 } }));
  await expect(b).resolves.toEqual({ sessionId: 's' });
  await expect(a).resolves.toEqual({ protocolVersion: 1 });
});

it('an error response rejects with its JSON-RPC code', async () => {
  const { rpc } = rig(); const p = rpc.request('session/new', {});
  rpc.feed(line({ id: 1, error: { code: -32000, message: 'Authentication required' } }));
  await expect(p).rejects.toMatchObject({ code: -32000, message: 'Authentication required' });
});

it("the agent's requests get the handler's result, or its error", async () => {
  const { rpc, sent } = rig(async method => {
    if (method === 'x') throw Object.assign(new Error('nope'), { code: -32601 });
    return { outcome: { outcome: 'cancelled' } };
  });
  rpc.feed(line({ id: 'p1', method: 'session/request_permission', params: {} }) + line({ id: 'p2', method: 'x' }));
  await new Promise(r => setTimeout(r, 0));
  expect(sent).toHaveLength(2);
  expect(sent).toEqual(expect.arrayContaining([
    { jsonrpc: '2.0', id: 'p1', result: { outcome: { outcome: 'cancelled' } } },
    { jsonrpc: '2.0', id: 'p2', error: { code: -32601, message: 'nope' } }]));
});

it('notifications reach the handler; junk and blank lines are skipped', () => {
  const { rpc, notes } = rig();
  rpc.feed(`not json\n\n${line({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'plan' } } })}`);
  expect(notes).toEqual([['session/update', { sessionId: 's', update: { sessionUpdate: 'plan' } }]]);
});

it('notify sends no id; close fails every waiting request', async () => {
  const { rpc, sent } = rig();
  rpc.notify('session/cancel', { sessionId: 's' });
  expect(sent).toEqual([{ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 's' } }]);
  const p = rpc.request('session/prompt', {}); rpc.close(new Error('gone'));
  await expect(p).rejects.toThrow('gone');
});
```

**Step 2: Run it to see it fail**

Run: `cd desktop && npx vitest run test/acp-rpc.test.mjs`
Expected: FAIL, "Failed to load url ../src/acp-rpc.mjs".

**Step 3: Write the implementation**

```js
// ACP (agentclientprotocol.com, protocol version 1) is JSON-RPC 2.0 with one JSON object per line on the agent's
// stdio. Starquix's own client (design D6): the npm SDK's client API changed between majors; this wire format did not.
export function createRpc({ write, onRequest, onNotification }) {
  let nextId = 1; let carry = '';
  const pending = new Map();
  const send = message => write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

  function receive(m) {
    if (m.method === undefined) { // the answer to one of our requests
      const p = pending.get(m.id); if (!p) return;
      pending.delete(m.id);
      if (m.error) p.reject(Object.assign(new Error(m.error.message ?? 'Agent error'), { code: m.error.code }));
      else p.resolve(m.result);
    } else if (m.id === undefined) onNotification(m.method, m.params);
    else {
      Promise.resolve().then(() => onRequest(m.method, m.params)).then(
        result => send({ id: m.id, result: result ?? null }),
        error => send({ id: m.id, error: { code: Number.isInteger(error?.code) ? error.code : -32603,
          message: String(error?.message ?? error) } }));
    }
  }

  return {
    request(method, params) {
      const id = nextId++;
      return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); send({ id, method, params }); });
    },
    notify(method, params) { send({ method, params }); },
    /** The agent's stdout as it arrives: a message may span chunks. */
    feed(text) {
      const lines = (carry + text).split('\n'); carry = lines.pop() ?? '';
      for (const raw of lines) {
        let message; try { message = JSON.parse(raw); } catch { continue; } // some agents log to stdout
        if (message && typeof message === 'object') receive(message);
      }
    },
    /** The agent is gone: every waiting request fails with `error`. */
    close(error) { for (const p of pending.values()) p.reject(error); pending.clear(); },
  };
}
```

**Step 4: Run it to see it pass**

Run: `cd desktop && npx vitest run test/acp-rpc.test.mjs`
Expected: 5 passed.

**Step 5: Commit**

```bash
git add desktop/src/acp-rpc.mjs desktop/test/acp-rpc.test.mjs
git commit -m "Agent tabs: a 60-line ACP JSON-RPC client"
```

---

### Task 2: Find the user's agent programs

**Files:**
- Create: `desktop/src/agent-path.mjs`
- Test: `desktop/test/agent-path.test.mjs`

**Step 1: Write the failing test**

```js
import { expect, it } from 'vitest';
import { findProgram, loginPath } from '../src/agent-path.mjs';

it('loginPath reads the PATH between the marks, past a banner the rc files print', async () => {
  const calls = [];
  const run = async (file, args) => { calls.push([file, args]); return 'Welcome!\n__SQ_PATH__/opt/homebrew/bin:/usr/bin__SQ_PATH__'; };
  await expect(loginPath({ env: { SHELL: '/bin/zsh', PATH: '/usr/bin' }, platform: 'darwin', run }))
    .resolves.toBe('/opt/homebrew/bin:/usr/bin');
  expect(calls[0][0]).toBe('/bin/zsh'); expect(calls[0][1][0]).toBe('-ilc');
});

it('loginPath falls back to the inherited PATH when the shell fails; Windows uses its own as is', async () => {
  const run = async () => { throw new Error('timeout'); };
  await expect(loginPath({ env: { SHELL: '/bin/zsh', PATH: '/usr/bin' }, platform: 'darwin', run })).resolves.toBe('/usr/bin');
  await expect(loginPath({ env: { Path: 'C:\\bin' }, platform: 'win32', run })).resolves.toBe('C:\\bin');
});

it('findProgram takes the first match on PATH and skips the Starquix shims', () => {
  const have = new Set(['/u/.starquix-mcp/shims/claude', '/opt/homebrew/bin/claude', '/usr/local/bin/claude']);
  const isFile = f => have.has(f);
  expect(findProgram('claude', '/u/.starquix-mcp/shims:/opt/homebrew/bin:/usr/local/bin',
    { skipDirs: ['/u/.starquix-mcp/shims'], platform: 'darwin', isFile })).toBe('/opt/homebrew/bin/claude');
  expect(findProgram('codex', '/opt/homebrew/bin', { platform: 'darwin', isFile })).toBeNull();
});

it('findProgram tries .exe, .cmd and .bat on Windows', () => {
  expect(findProgram('codex', 'C:\\Windows;C:\\npm', { platform: 'win32', isFile: f => f === 'C:\\npm\\codex.cmd' }))
    .toBe('C:\\npm\\codex.cmd');
});
```

**Step 2: Run it to see it fail**

Run: `cd desktop && npx vitest run test/agent-path.test.mjs`
Expected: FAIL, module not found.

**Step 3: Write the implementation**

```js
// Where the user's agent programs live. An app opened from the Dock inherits launchd's PATH (/usr/bin:/bin:…), so main
// asks the user's login shell for theirs, once per launch.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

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
  const p = platform === 'win32' ? path.win32 : path.posix;
  const skip = new Set(skipDirs.map(d => p.resolve(d)));
  for (const dir of pathList.split(p.delimiter)) {
    if (!dir || skip.has(p.resolve(dir))) continue;
    for (const ext of platform === 'win32' ? ['.exe', '.cmd', '.bat'] : ['']) {
      const file = p.join(dir, name + ext);
      if (isFile(file)) return file;
    }
  }
  return null;
}

function isExecutable(file) {
  try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; }
}
function runText(file, args) {
  return new Promise((resolve, reject) =>
    execFile(file, args, { timeout: 10_000 }, (error, out) => (error ? reject(error) : resolve(out))));
}
```

**Step 4: Run it to see it pass**

Run: `cd desktop && npx vitest run test/agent-path.test.mjs`
Expected: 4 passed.

**Step 5: Commit**

```bash
git add desktop/src/agent-path.mjs desktop/test/agent-path.test.mjs
git commit -m "Agent tabs: find the user's claude, codex and opencode on their login PATH"
```

---

### Task 3: Spike on the owner's Mac (gate)

Answers the five open questions with the real agents. It uses the owner's own sign-ins: two short prompts per agent,
in a fresh temp folder.

**Files:**
- Modify: `desktop/package.json` (dependencies)
- Create: `desktop/scripts/acp-smoke.mjs` (kept: Task 21 reuses it)

**Step 1: Add the adapters**

Run: `cd desktop && npm install --save-exact @agentclientprotocol/claude-agent-acp@0.117.1 @agentclientprotocol/codex-acp@2.14.1`
Expected: both under `"dependencies"` with exact versions.

**Step 2: Write the smoke script**

```js
// Manual check of a REAL agent over ACP (plan Tasks 3 and 21). It uses your own signed-in agent: two short prompts in a
// fresh temp folder. Run: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/acp-smoke.mjs claude|codex|opencode
// SIGNED_OUT=1 (claude only): an empty CLAUDE_CONFIG_DIR, to see how a signed-out agent fails.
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
  onNotification: (_method, p) => {
    const u = p.update;
    if (u.sessionUpdate === 'agent_message_chunk') process.stdout.write(u.content?.text ?? '');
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
  for (const text of ['Reply with one word: ok. Then name the MCP servers you can use.', 'Create a file hello.txt containing hi.']) {
    console.log('\n[stop]', (await rpc.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })).stopReason);
  }
  console.log(`\nResume check, in ${cwd}:`, { claude: `claude --resume ${sessionId}`, codex: `codex resume ${sessionId}`, opencode: `opencode -s ${sessionId}` }[agent]);
} catch (error) { console.log('\nFAILED:', error.code, error.message); }
child.kill();
```

**Step 3: Run it for each agent**

Run: `cd desktop && ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/acp-smoke.mjs claude` (then `codex`, `opencode`)
Expected per agent: `loadSession: true`; "ok"; the reply names `starquix`; an `[asks]` line for hello.txt (some agents
may not ask in their default mode: record it); `[stop] end_turn` twice.

**Step 4: Resume check**

For each agent: run the printed resume command in a terminal in the printed folder. Expected: the same two-turn
conversation. Type one more message there and quit. Then add a `session/load` run (one-off: edit the script's
`session/new` line to `session/load` with that id) and confirm the terminal turn replays. Record "no fork" or "forks".

**Step 5: Signed-out check**

Run: `cd desktop && SIGNED_OUT=1 ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/acp-smoke.mjs claude`
Expected: `FAILED: -32000 …` at `session/new` or at the first prompt. Record which.

**Step 6: Record and decide**

Write the answers to open questions 1 to 5 in this plan's log. If an agent fails 1, 2 or 3, stop and report to the
owner. If signed-out fails with another code than -32000, change `AUTH_REQUIRED` handling in Task 6 to match.

**Step 7: Commit**

```bash
git add desktop/package.json desktop/package-lock.json desktop/scripts/acp-smoke.mjs docs/plans/2026-12-13-agent-tabs-plan.md
git commit -m "Agent tabs: ACP adapters as dependencies; smoke script and spike results"
```

---

### Task 4: A fake ACP agent for tests

**Files:**
- Create: `desktop/test/fixtures/fake-acp-agent.mjs`

**Step 1: Write the fixture**

```js
// A stand-in ACP agent for agent-chat.test.mjs and e2e/agent-tabs.spec.mjs: no model, no login.
// FAKE_ACP_MODE: ok (echoes) | auth (signed out) | crash (dies on a prompt) | ask (asks permission first).
// FAKE_ACP_LOG: a file that gets every line the client sent.
import fs from 'node:fs';
import readline from 'node:readline';

const mode = process.env.FAKE_ACP_MODE || 'ok';
const log = process.env.FAKE_ACP_LOG;
const send = m => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } });
const say = (sessionId, text) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const answers = new Map(); let asked = 0;

readline.createInterface({ input: process.stdin }).on('line', line => {
  if (log) fs.appendFileSync(log, `${line}\n`);
  const m = JSON.parse(line);
  if (m.method === undefined) { answers.get(m.id)?.(m.result); answers.delete(m.id); return; } // our request's answer
  const { id, method, params } = m;
  switch (method) {
    case 'initialize':
      return send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] } });
    case 'session/new':
      return mode === 'auth' ? send({ id, error: { code: -32000, message: 'Authentication required' } })
        : send({ id, result: { sessionId: 'fake-1' } });
    case 'session/load':
      update(params.sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'earlier question' } });
      say(params.sessionId, 'earlier answer');
      return send({ id, result: {} });
    case 'session/cancel':
      return undefined;
    case 'session/prompt': {
      if (mode === 'crash') { process.stderr.write('fake agent crashed\n'); process.exit(3); }
      const text = params.prompt.map(b => b.text).join('');
      const finish = extra => { say(params.sessionId, `echo: ${text}${extra}`); send({ id, result: { stopReason: 'end_turn' } }); };
      if (mode !== 'ask') return finish('');
      const rid = `ask-${++asked}`;
      answers.set(rid, result => finish(` | ${JSON.stringify(result.outcome)}`));
      update(params.sessionId, { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Write hello.txt', kind: 'edit', status: 'pending' });
      return send({ id: rid, method: 'session/request_permission', params: { sessionId: params.sessionId,
        toolCall: { toolCallId: 't1', title: 'Write hello.txt' },
        options: [{ optionId: 'yes', name: 'Allow once', kind: 'allow_once' }, { optionId: 'no', name: 'Decline', kind: 'reject_once' }] } });
    }
    default:
      return send({ id, error: { code: -32601, message: `Unknown method ${method}` } });
  }
});
```

**Step 2: Check it answers**

Run: `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' | node desktop/test/fixtures/fake-acp-agent.mjs`
Expected: one line with `"loadSession":true`, then the process exits when stdin closes.

**Step 3: Commit**

```bash
git add desktop/test/fixtures/fake-acp-agent.mjs
git commit -m "Agent tabs: a fake ACP agent for tests"
```

---

### Task 5: How each agent starts, and its resume command

**Files:**
- Create: `desktop/src/agent-chat.mjs`
- Test: `desktop/test/agent-chat.test.mjs`

**Step 1: Write the failing test**

```js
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
```

**Step 2: Run it to see it fail**

Run: `cd desktop && npx vitest run test/agent-chat.test.mjs`
Expected: FAIL, module not found.

**Step 3: Write the implementation**

```js
// Agent tabs (docs/plans/2026-12-13-agent-tabs-design.md): one ACP agent process per Claude / Codex / OpenCode tab,
// owned by Electron main. Each runs the vendor's own program, signed in by the user; Starquix never handles a login.
import { createRpc } from './acp-rpc.mjs';

export const AGENTS = ['claude', 'codex', 'opencode'];
export const ADAPTERS = { claude: '@agentclientprotocol/claude-agent-acp', codex: '@agentclientprotocol/codex-acp' };
const ID = /^[\w-]{1,100}$/; // tab and session ids (UUIDs, ses_…): this check is also what keeps resumeCommand shell-safe

/**
 * How to start `agent`'s ACP server, or null when its program is not installed. programs: the user's CLIs
 * (agent-path.mjs). adapters: the adapter scripts. path: the login shell's PATH (the agent's own tools need it).
 */
export function agentSpec(agent, { programs, adapters, execPath, env, path: PATH }) {
  const program = programs[agent];
  if (!program) return null;
  // Like shellSpec (terminal.mjs): no CLAUDE* markers or tokens inherited from a Claude session that launched the app.
  const own = Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('CLAUDE') && k !== 'ELECTRON_RUN_AS_NODE'));
  const pathKey = Object.keys(own).find(k => k.toUpperCase() === 'PATH') ?? 'PATH'; // Windows: `Path`, one key only
  const base = { ...own, [pathKey]: PATH };
  if (agent === 'opencode') return { command: program, args: ['acp'], env: base };
  // The adapters are Node scripts: the app's own runtime runs them (runAsNode fuse), as it runs the MCP relay.
  const vendor = agent === 'claude' ? { CLAUDE_CODE_EXECUTABLE: program } : { CODEX_PATH: program };
  return { command: execPath, args: [adapters[agent]], env: { ...base, ELECTRON_RUN_AS_NODE: '1', ...vendor } };
}

/** The Chat → Terminal toggle's command: the same session in the vendor's own CLI. Null for a malformed id. */
export function resumeCommand(agent, sessionId) {
  if (!ID.test(String(sessionId))) return null;
  return { claude: `claude --resume ${sessionId}`, codex: `codex resume ${sessionId}`, opencode: `opencode -s ${sessionId}` }[agent] ?? null;
}
```

(`createRpc` is imported now and used in Task 6.)

**Step 4: Run it to see it pass**

Run: `cd desktop && npx vitest run test/agent-chat.test.mjs`
Expected: 4 passed.

**Step 5: Commit**

```bash
git add desktop/src/agent-chat.mjs desktop/test/agent-chat.test.mjs
git commit -m "Agent tabs: start specs for claude, codex, opencode; resume commands"
```

---

### Task 6: The agent processes

**Files:**
- Modify: `desktop/src/agent-chat.mjs` (append)
- Test: `desktop/test/agent-chat.test.mjs` (append)

**Step 1: Write the failing tests**

Append to `desktop/test/agent-chat.test.mjs` (merge the imports with the existing ones at the top):

```js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { createAgentChats } from '../src/agent-chat.mjs';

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

it('keepOnly stops other projects, release stops after the grace, and a stop is silent', async () => {
  const { chats, events } = rig({ graceMs: 30 });
  await chats.start('a', 't1', 'claude', cwd); await chats.start('b', 't1', 'claude', cwd);
  chats.keepOnly('b');
  await expect(chats.prompt('a', 't1', 'x')).resolves.toEqual({ error: 'exited' });
  await expect(chats.prompt('b', 't1', 'x')).resolves.toEqual({ stopReason: 'end_turn' });
  chats.release('b'); await new Promise(r => setTimeout(r, 100));
  await expect(chats.prompt('b', 't1', 'x')).resolves.toEqual({ error: 'exited' });
  expect(events.filter(e => e[0] === 'agent-exit')).toEqual([]);
});
```

**Step 2: Run them to see them fail**

Run: `cd desktop && npx vitest run test/agent-chat.test.mjs`
Expected: the 7 new tests FAIL ("createAgentChats is not a function"); the 4 from Task 5 pass.

**Step 3: Write the implementation**

Append to `desktop/src/agent-chat.mjs`:

```js
const PROTOCOL_VERSION = 1;
const AUTH_REQUIRED = -32000; // ACP's "Authentication required"

/**
 * One ACP agent process per agent tab. spawn(spec, cwd) → a ChildProcess. specFor(agent) → Promise<spec | null>.
 * emit(channel, projectId, tabId, payload): 'agent-update' | 'agent-permission' | 'agent-exit'. mcpServers: what every
 * session gets (the Starquix relay). Results are plain objects, never throws: an Error's fields don't survive IPC.
 * Lifetime mirrors terminal.mjs: keepOnly(projectId) on open, release(projectId) on close, closeAll on quit.
 */
export function createAgentChats({ spawn, specFor, emit, mcpServers, clientInfo, graceMs = 30_000 }) {
  const tabs = new Map(); const graces = new Map();
  const key = (projectId, tabId) => `${projectId}\u0000${tabId}`;
  const failure = (error, code) => ({ error: error?.code === AUTH_REQUIRED ? 'signed-out' : code, detail: String(error?.message ?? error) });

  function stop(projectId, tabId) {
    const k = key(projectId, tabId); const tab = tabs.get(k); if (!tab) return;
    tabs.delete(k); // first: the exit that follows is a deliberate one, so it stays silent
    tab.rpc.close(Object.assign(new Error('The agent stopped'), { code: 'exited' }));
    for (const answer of [...tab.permissions.values()]) answer(null);
    try { tab.child.kill(); } catch { /* already gone */ }
  }

  async function start(projectId, tabId, agent, cwd, sessionId) {
    if (!ID.test(String(tabId)) || !AGENTS.includes(agent) || (sessionId != null && !ID.test(String(sessionId)))) {
      return { error: 'failed', detail: 'Unknown agent or tab' };
    }
    stop(projectId, tabId);
    let spec, child;
    try { spec = await specFor(agent); } catch (error) { return failure(error, 'failed'); }
    if (!spec) return { error: 'not-installed' };
    try { child = spawn(spec, cwd); } catch (error) { return failure(error, 'failed'); }
    const k = key(projectId, tabId);
    const tab = { projectId, tabId, child, sessionId: null, permissions: new Map(), asked: 0, stderr: '' };
    tab.rpc = createRpc({
      write: line => child.stdin.write(line),
      onRequest: (method, params) => {
        if (method !== 'session/request_permission') throw Object.assign(new Error(`Starquix does not offer ${method}`), { code: -32601 });
        const id = String(++tab.asked);
        return new Promise(resolve => {
          tab.permissions.set(id, optionId => {
            tab.permissions.delete(id);
            resolve({ outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } });
          });
          emit('agent-permission', projectId, tabId, { id, toolCall: params?.toolCall ?? {}, options: params?.options ?? [] });
        });
      },
      onNotification: (method, params) => { if (method === 'session/update' && params?.update) emit('agent-update', projectId, tabId, params.update); },
    });
    tabs.set(k, tab);
    child.stdout.setEncoding('utf8'); child.stdout.on('data', tab.rpc.feed);
    child.stderr?.setEncoding('utf8'); child.stderr?.on('data', text => { tab.stderr = (tab.stderr + text).slice(-4000); });
    child.stdin.on('error', () => {}); // EPIPE once the agent died: 'close' reports it
    const tail = () => tab.stderr.trim().split('\n').slice(-3).join('\n');
    const gone = code => {
      if (tabs.get(k) !== tab) return; // a deliberate stop is silent
      tabs.delete(k);
      tab.rpc.close(Object.assign(new Error(tail() || 'The agent stopped'), { code: 'exited' }));
      for (const answer of [...tab.permissions.values()]) answer(null);
      emit('agent-exit', projectId, tabId, { code, detail: tail() });
    };
    child.on('close', code => gone(code)); // 'close': after stdio drained, so the stderr tail is complete
    child.on('error', () => gone(null)); // spawn failures (ENOENT) arrive here

    try {
      const init = await tab.rpc.request('initialize', { protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo });
      if (sessionId && init?.agentCapabilities?.loadSession) await tab.rpc.request('session/load', { sessionId, cwd, mcpServers });
      else sessionId = (await tab.rpc.request('session/new', { cwd, mcpServers })).sessionId;
      tab.sessionId = sessionId;
      return { sessionId };
    } catch (error) {
      const result = failure(error, error?.code === 'exited' ? 'exited' : 'failed');
      stop(projectId, tabId);
      return result;
    }
  }

  async function prompt(projectId, tabId, text) {
    const tab = tabs.get(key(projectId, tabId));
    if (!tab?.sessionId) return { error: 'exited' };
    try {
      const result = await tab.rpc.request('session/prompt', { sessionId: tab.sessionId, prompt: [{ type: 'text', text: String(text) }] });
      return { stopReason: result?.stopReason ?? 'end_turn' };
    } catch (error) { return failure(error, error?.code === 'exited' ? 'exited' : 'failed'); }
  }

  function stopProject(projectId) {
    for (const tab of [...tabs.values()]) if (tab.projectId === projectId) stop(projectId, tab.tabId);
  }

  return {
    start, prompt, stop,
    cancel(projectId, tabId) {
      const tab = tabs.get(key(projectId, tabId)); if (!tab?.sessionId) return;
      for (const answer of [...tab.permissions.values()]) answer(null); // ACP: a cancelled turn's open asks answer `cancelled`
      tab.rpc.notify('session/cancel', { sessionId: tab.sessionId });
    },
    answer(projectId, tabId, id, optionId) {
      tabs.get(key(projectId, tabId))?.permissions.get(String(id))?.(typeof optionId === 'string' ? optionId : null);
    },
    keepOnly(projectId) {
      for (const tab of [...tabs.values()]) if (tab.projectId !== projectId) stop(tab.projectId, tab.tabId);
      clearTimeout(graces.get(projectId)); graces.delete(projectId);
    },
    release(projectId) {
      clearTimeout(graces.get(projectId));
      graces.set(projectId, setTimeout(() => { graces.delete(projectId); stopProject(projectId); }, graceMs));
    },
    closeAll() {
      for (const timer of graces.values()) clearTimeout(timer);
      graces.clear();
      for (const tab of [...tabs.values()]) stop(tab.projectId, tab.tabId);
    },
  };
}
```

**Step 4: Run them to see them pass**

Run: `cd desktop && npx vitest run test/agent-chat.test.mjs`
Expected: 11 passed. Then run the file 3 more times: a flaky timing test is a bug, not noise.

**Step 5: Commit**

```bash
git add desktop/src/agent-chat.mjs desktop/test/agent-chat.test.mjs
git commit -m "Agent tabs: one ACP agent process per tab, with permissions, cancel, crash and lifetime"
```

---

### Task 7: One shell per tab

**Files:**
- Modify: `desktop/src/terminal.mjs:70-127` (`createTerminals`)
- Modify: `desktop/test/terminal.test.mjs`

**Step 1: Update the existing tests to the new signatures, and add new ones**

In `desktop/test/terminal.test.mjs`, every call gains a terminal id `'main'` after the project id:
`t.attach(id, dir)` → `t.attach(id, 'main', dir)`; `t.input(id, data)` → `t.input(id, 'main', data)`;
`t.resize(id, c, r)` → `t.resize(id, 'main', c, r)`; expected events `['terminal-output', id, text]` →
`['terminal-output', id, 'main', text]`. `keepOnly`, `release` and `closeAll` keep their arguments. Then append:

```js
it('each tab has its own shell; close kills one; keepOnly keeps every tab of the open project', () => {
  const { t, ptys } = rig();
  t.attach('p', 'a', '/S/p'); t.attach('p', 'b', '/S/p'); t.attach('q', 'a', '/S/q');
  expect(ptys.map(p => p.cwd)).toEqual(['/S/p', '/S/p', '/S/q']);
  t.close('p', 'a'); expect(ptys.map(p => p.killed)).toEqual([1, 0, 0]);
  t.keepOnly('p'); expect(ptys.map(p => p.killed)).toEqual([1, 0, 1]);
});

it('a command is typed into a new shell once, never into a reattached one', () => {
  const { t, ptys } = rig();
  t.attach('p', 'a', '/S/p', 'claude --resume s1'); t.attach('p', 'a', '/S/p', 'claude --resume s1');
  expect(ptys[0].writes).toEqual(['claude --resume s1\r']);
});

it("release kills all of the project's shells after the grace", () => {
  vi.useFakeTimers();
  try {
    const { t, ptys } = rig();
    t.attach('p', 'a', '/S/p'); t.attach('p', 'b', '/S/p');
    t.release('p'); vi.advanceTimersByTime(29_999); expect(ptys.map(p => p.killed)).toEqual([0, 0]);
    vi.advanceTimersByTime(1); expect(ptys.map(p => p.killed)).toEqual([1, 1]);
  } finally { vi.useRealTimers(); }
});
```

**Step 2: Run them to see them fail**

Run: `cd desktop && npx vitest run test/terminal.test.mjs`
Expected: FAIL across the file (signatures changed).

**Step 3: Rewrite `createTerminals`**

Replace `createTerminals` (from `export function createTerminals` to the end of the file) with:

```js
/**
 * spawnPty(cwd, cols, rows) → node-pty IPty (main.mjs) or a fake; emit('terminal-output', id, termId, text).
 * One shell per AI-tab terminal (agent tabs design): keyed by project id + terminal id. Lifetime: main calls
 * keepOnly(id) whenever a project (re)opens and release(id) when its session stops. A reload or an instance recovery
 * reopens the same project within the grace, so the user's agents survive it.
 */
export function createTerminals({ spawnPty, emit, graceMs = 30_000 }) {
  const shells = new Map(); const graces = new Map();
  const key = (id, termId) => `${id}\u0000${termId}`;
  const print = (s, text) => { s.mirror.write(text); emit('terminal-output', s.id, s.termId, text); };

  function start(s) {
    let pty;
    try { pty = spawnPty(s.dir, s.cols, s.rows); } catch (error) { print(s, `\r\n[terminal unavailable: ${error?.message ?? error}]\r\n`); return; }
    s.pty = pty;
    pty.onData(data => { if (s.pty === pty) print(s, data); });
    pty.onExit(({ exitCode }) => {
      if (s.pty !== pty) return; // a deliberate kill is silent
      s.pty = null; print(s, `\r\n[process exited (${exitCode}) — press Enter to restart]\r\n`);
    });
    if (s.command) { pty.write(`${s.command}\r`); s.command = null; } // typed once: a restart is a plain shell
  }

  function kill(k) {
    const s = shells.get(k); if (!s) return;
    shells.delete(k); s.mirror.dispose();
    const pty = s.pty; s.pty = null;
    try { pty?.kill(); } catch { /* already gone */ } // SIGHUP: the shell hangs up its jobs, the agent with them
  }
  const killProject = id => { for (const [k, s] of [...shells]) if (s.id === id) kill(k); };

  return {
    /** A tab's shell (started on first attach, `command` typed into it once) → its screen + scrollback to replay. */
    attach(id, termId, dir, command = null) {
      const k = key(id, termId);
      let s = shells.get(k);
      if (!s) {
        s = { id, termId, dir, command, pty: null, cols: 80, rows: 24, mirror: createMirror(80, 24) };
        shells.set(k, s); start(s);
      }
      return s.mirror.replay();
    },
    input(id, termId, data) {
      const s = shells.get(key(id, termId)); if (!s || typeof data !== 'string') return;
      if (s.pty) s.pty.write(data);
      else if (data.includes('\r')) start(s); // restart after exit; that keystroke is not replayed
    },
    resize(id, termId, cols, rows) {
      const ok = n => Number.isInteger(n) && n > 0 && n <= 1000;
      const s = shells.get(key(id, termId)); if (!s || !ok(cols) || !ok(rows)) return;
      Object.assign(s, { cols, rows }); s.pty?.resize(cols, rows); s.mirror.resize(cols, rows); // a restart spawns at it too
    },
    /** One tab closed, or its agent went back to Chat. */
    close(id, termId) { kill(key(id, termId)); },
    keepOnly(id) {
      for (const [k, s] of [...shells]) if (s.id !== id) kill(k);
      clearTimeout(graces.get(id)); graces.delete(id);
    },
    release(id) {
      clearTimeout(graces.get(id));
      graces.set(id, setTimeout(() => { graces.delete(id); killProject(id); }, graceMs));
    },
    closeAll() {
      for (const timer of graces.values()) clearTimeout(timer);
      graces.clear();
      for (const k of [...shells.keys()]) kill(k);
    },
  };
}
```

**Step 4: Run them to see them pass**

Run: `cd desktop && npx vitest run test/terminal.test.mjs`
Expected: all pass (old count + 3).

**Step 5: Commit**

```bash
git add desktop/src/terminal.mjs desktop/test/terminal.test.mjs
git commit -m "Terminal: one shell per AI-tab terminal, with a command typed once"
```

---

### Task 8: The saved tab list

**Files:**
- Create: `desktop/src/ai-tabs.mjs`
- Test: `desktop/test/ai-tabs.test.mjs`

**Step 1: Write the failing test**

```js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { cleanTabs, readTabs, writeTabs } from '../src/ai-tabs.mjs';

it('cleanTabs keeps well-formed tabs only, once each, and an active id that exists', () => {
  expect(cleanTabs({ activeId: 'gone', tabs: [
    { id: 'c1', kind: 'claude', sessionId: 'abc-1', view: 'terminal', extra: 1 },
    { id: 't1', kind: 'terminal' }, { id: 'x', kind: 'gemini' }, { id: 'bad id', kind: 'builtin' },
    { id: 'c2', kind: 'codex', sessionId: '$(boom)' }, { id: 'c1', kind: 'builtin' }] }))
    .toEqual({ activeId: 'c1', tabs: [{ id: 'c1', kind: 'claude', sessionId: 'abc-1', view: 'terminal' },
      { id: 't1', kind: 'terminal' }, { id: 'c2', kind: 'codex' }] });
  expect(cleanTabs(null)).toEqual({ tabs: [], activeId: null });
});

it('writeTabs then readTabs round-trips; a missing or broken file reads as no tabs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabs-'));
  await expect(readTabs(dir)).resolves.toEqual({ tabs: [], activeId: null });
  await writeTabs(dir, { activeId: 't1', tabs: [{ id: 't1', kind: 'terminal' }] });
  await expect(readTabs(dir)).resolves.toEqual({ activeId: 't1', tabs: [{ id: 't1', kind: 'terminal' }] });
  fs.writeFileSync(path.join(dir, '.sq/ai-tabs.json'), '{oops');
  await expect(readTabs(dir)).resolves.toEqual({ tabs: [], activeId: null });
});
```

**Step 2: Run it to see it fail**

Run: `cd desktop && npx vitest run test/ai-tabs.test.mjs`
Expected: FAIL, module not found.

**Step 3: Write the implementation**

```js
// The AI tab's session tabs per project: <project>/.sq/ai-tabs.json (.sq stays out of the snapshot, the watcher and git).
import fs from 'node:fs/promises';
import path from 'node:path';

const KINDS = new Set(['builtin', 'terminal', 'claude', 'codex', 'opencode']);
const ID = /^[\w-]{1,100}$/; // session ids end up in a typed resume command (agent-chat.mjs resumeCommand)
const MAX_TABS = 20;
const file = dir => path.join(dir, '.sq', 'ai-tabs.json');

/** The renderer writes this file: only well-formed tabs survive, and the active id names one of them. */
export function cleanTabs(value) {
  const seen = new Set();
  const tabs = (Array.isArray(value?.tabs) ? value.tabs : [])
    .filter(t => t && ID.test(String(t.id)) && KINDS.has(t.kind) && !seen.has(t.id) && seen.add(t.id))
    .slice(0, MAX_TABS)
    .map(t => ({ id: t.id, kind: t.kind,
      ...(typeof t.sessionId === 'string' && ID.test(t.sessionId) ? { sessionId: t.sessionId } : {}),
      ...(t.view === 'terminal' ? { view: 'terminal' } : {}) }));
  return { tabs, activeId: tabs.some(t => t.id === value?.activeId) ? value.activeId : tabs[0]?.id ?? null };
}

export async function readTabs(dir) {
  try { return cleanTabs(JSON.parse(await fs.readFile(file(dir), 'utf8'))); } catch { return { tabs: [], activeId: null }; }
}

export async function writeTabs(dir, value) {
  await fs.mkdir(path.dirname(file(dir)), { recursive: true });
  await fs.writeFile(file(dir), `${JSON.stringify(cleanTabs(value), null, 2)}\n`);
}
```

**Step 4: Run it to see it pass**

Run: `cd desktop && npx vitest run test/ai-tabs.test.mjs`
Expected: 2 passed.

**Step 5: Commit**

```bash
git add desktop/src/ai-tabs.mjs desktop/test/ai-tabs.test.mjs
git commit -m "Agent tabs: the AI tab's tab list, saved per project in .sq/ai-tabs.json"
```

---

### Task 9: Wire main and preload

**Files:**
- Modify: `desktop/src/main.mjs` (imports ~line 29; lines 70-88; 105-113; 222-225; quit ~line 261)
- Modify: `desktop/src/preload.cjs:49-58`

**Step 1: Imports (main.mjs)**

Change `import { execFile } from 'node:child_process';` to `import { execFile, spawn as spawnChild } from 'node:child_process';`
and add:

```js
import { ADAPTERS, agentSpec, createAgentChats, resumeCommand } from './agent-chat.mjs';
import { findProgram, loginPath } from './agent-path.mjs';
import { readTabs, writeTabs } from './ai-tabs.mjs';
```

**Step 2: One relay starter (main.mjs:72-77)**

Replace the two relay lines inside `spawnPty` with a call to a shared helper, declared just above `const terminals`:

```js
// The relay up before an agent starts: the editor pairs, which fills the catalogue an agent lists once at startup.
// Windows: Node never runs the .cmd launcher without a shell — run what an agent's MCP config runs.
const startRelay = () => (mcpHost.server
  ? execFile(mcpHost.server.command, [...mcpHost.server.args, 'tools'], { env: { ...process.env, ...mcpHost.server.env }, windowsHide: true }, () => {})
  : execFile(mcpHost.launcher, ['tools'], () => {}));
```

`spawnPty` becomes: `spawnPty: (cwd, cols, rows) => { const s = shellSpec(process.env, shellHook); startRelay(); return require('node-pty').spawn(s.file, s.args, { name: 'xterm-256color', cols, rows, cwd, env: s.env }); },`

**Step 3: Lifetime (main.mjs:86-87)**

```js
  onOpen: id => { terminals.keepOnly(id); agentChats.keepOnly(id); watchers.keepOnly(id, projectDirFor(projectsRoot, id)); },
  onClose: id => { terminals.release(id); agentChats.release(id); watchers.release(id); },
```

**Step 4: The agent host (main.mjs, after `shellHook = mcpHost.writeShellHook()` at ~line 113)**

First hoist the relay home: replace `relayHome: process.env.STARQUIX_MCP_HOME || path.join(os.homedir(), '.starquix-mcp')`
in the `createMcpHost` call with `relayHome`, declared right above it:
`const relayHome = process.env.STARQUIX_MCP_HOME || path.join(os.homedir(), '.starquix-mcp');`. Then add:

```js
// Agent tabs (agent-chat.mjs): the user's own claude / codex / opencode, found on their login PATH (read once).
const fakeAgent = !app.isPackaged && process.env.SQ_AGENT_FAKE; // e2e: desktop/test/fixtures/fake-acp-agent.mjs
let agentPath = null;
async function adapterScript(agent) {
  const file = require.resolve(`${ADAPTERS[agent]}/package.json`);
  const { bin } = JSON.parse(await fsp.readFile(file, 'utf8'));
  return path.join(path.dirname(file), typeof bin === 'string' ? bin : Object.values(bin)[0]);
}
const agentChats = createAgentChats({
  // shortcut: a .cmd agent (npm installs on Windows) runs through cmd.exe; a path with & or ^ breaks it. Upgrade when a
  // Windows user reports it.
  spawn: (spec, cwd) => spawnChild(spec.command, spec.args, { cwd, env: spec.env, stdio: 'pipe', windowsHide: true,
    shell: /\.(cmd|bat)$/i.test(spec.command) }),
  specFor: async agent => {
    startRelay();
    if (fakeAgent) return { command: process.execPath, args: [fakeAgent], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } };
    agentPath ??= loginPath();
    const PATH = await agentPath;
    const program = findProgram(agent, PATH, { skipDirs: [path.join(relayHome, 'shims')] });
    return agentSpec(agent, { programs: { [agent]: program }, adapters: ADAPTERS[agent] ? { [agent]: await adapterScript(agent) } : {},
      execPath: process.execPath, env: process.env, path: PATH });
  },
  emit: (channel, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(`sq:${channel}`, ...args); },
  mcpServers: [mcpHost.server
    ? { name: 'starquix', command: mcpHost.server.command, args: mcpHost.server.args,
        env: Object.entries(mcpHost.server.env).map(([name, value]) => ({ name, value })) }
    : { name: 'starquix', command: mcpHost.launcher, args: [], env: [] }],
  clientInfo: { name: 'starquix', version: app.getVersion() },
});
/** The Chat → Terminal toggle's command. e2e: an echo, so no real agent starts. */
const toggleCommand = (agent, sessionId) => {
  const command = resumeCommand(agent, sessionId);
  return command && fakeAgent ? `echo resume ${sessionId}` : command;
};
```

**Step 5: IPC (replace main.mjs:222-225)**

```js
// The AI tab's terminals and agents: the lease proves the editor document owns the project; both start in its folder.
const TERM_ID = /^[\w-]{1,100}$/;
handle('terminal-attach', async (id, lease, termId, resume) => { const owner = sessions.get(id, lease); await owner.seeded;
  if (!TERM_ID.test(String(termId))) throw new Error('Invalid terminal id');
  return terminals.attach(id, termId, projectDirFor(projectsRoot, id), resume ? toggleCommand(resume.agent, resume.sessionId) : null); });
handle('terminal-input', (id, lease, termId, data) => { sessions.get(id, lease); terminals.input(id, termId, data); });
handle('terminal-resize', (id, lease, termId, cols, rows) => { sessions.get(id, lease); terminals.resize(id, termId, cols, rows); });
handle('terminal-close', (id, lease, termId) => { sessions.get(id, lease); terminals.close(id, termId); });
handle('agent-start', async (id, lease, tabId, agent, sessionId) => { const owner = sessions.get(id, lease); await owner.seeded;
  return agentChats.start(id, tabId, agent, projectDirFor(projectsRoot, id), sessionId ?? undefined); });
handle('agent-prompt', (id, lease, tabId, text) => { sessions.get(id, lease); return agentChats.prompt(id, tabId, text); });
handle('agent-cancel', (id, lease, tabId) => { sessions.get(id, lease); agentChats.cancel(id, tabId); });
handle('agent-answer', (id, lease, tabId, requestId, optionId) => { sessions.get(id, lease); agentChats.answer(id, tabId, requestId, optionId); });
handle('agent-stop', (id, lease, tabId) => { sessions.get(id, lease); agentChats.stop(id, tabId); });
handle('ai-tabs-read', (id, lease) => { sessions.get(id, lease); return readTabs(projectDirFor(projectsRoot, id)); });
handle('ai-tabs-write', (id, lease, value) => { sessions.get(id, lease);
  return projects.serial(id, () => writeTabs(projectDirFor(projectsRoot, id), value)); });
```

**Step 6: Quit (main.mjs ~line 261)**

`quitLog('terminals'); terminals.closeAll(); agentChats.closeAll(); quitLog('watchers'); …`

**Step 7: Preload (replace preload.cjs:49-58)**

```js
  /** The AI tab's terminals (desktop/src/terminal.mjs): one shell per tab; output is pushed. */
  terminal: {
    attach: (id, lease, termId, resume) => ipcRenderer.invoke('sq:terminal-attach', id, lease, termId, resume),
    input: (id, lease, termId, data) => ipcRenderer.invoke('sq:terminal-input', id, lease, termId, data),
    resize: (id, lease, termId, cols, rows) => ipcRenderer.invoke('sq:terminal-resize', id, lease, termId, cols, rows),
    close: (id, lease, termId) => ipcRenderer.invoke('sq:terminal-close', id, lease, termId),
    onOutput: callback => {
      const listener = (_event, id, termId, data) => callback(id, termId, data);
      ipcRenderer.on('sq:terminal-output', listener);
      return () => ipcRenderer.removeListener('sq:terminal-output', listener);
    },
  },
  /** Agent tabs (desktop/src/agent-chat.mjs): one ACP agent per tab; its updates, asks and exit are pushed. */
  agents: {
    start: (id, lease, tabId, agent, sessionId) => ipcRenderer.invoke('sq:agent-start', id, lease, tabId, agent, sessionId),
    prompt: (id, lease, tabId, text) => ipcRenderer.invoke('sq:agent-prompt', id, lease, tabId, text),
    cancel: (id, lease, tabId) => ipcRenderer.invoke('sq:agent-cancel', id, lease, tabId),
    answer: (id, lease, tabId, requestId, optionId) => ipcRenderer.invoke('sq:agent-answer', id, lease, tabId, requestId, optionId),
    stop: (id, lease, tabId) => ipcRenderer.invoke('sq:agent-stop', id, lease, tabId),
    onEvent: callback => {
      const offs = ['agent-update', 'agent-permission', 'agent-exit'].map(channel => {
        const listener = (_event, id, tabId, payload) => callback(channel, id, tabId, payload);
        ipcRenderer.on(`sq:${channel}`, listener);
        return () => ipcRenderer.removeListener(`sq:${channel}`, listener);
      });
      return () => offs.forEach(off => off());
    },
  },
  aiTabs: {
    read: (id, lease) => ipcRenderer.invoke('sq:ai-tabs-read', id, lease),
    write: (id, lease, value) => ipcRenderer.invoke('sq:ai-tabs-write', id, lease, value),
  },
```

**Step 8: Check**

Run: `node --check desktop/src/main.mjs && node --check desktop/src/preload.cjs && npm test --prefix desktop 2>&1 | tail -6`
Expected: syntax OK; desktop suite = baseline + the new tests, same failing names as baseline.

**Step 9: Commit**

```bash
git add desktop/src/main.mjs desktop/src/preload.cjs
git commit -m "Agent tabs: main hosts the agents and per-tab terminals; preload exposes them"
```

---

### Task 10: Ban-safety test

**Files:**
- Create: `desktop/test/ban-safety.test.mjs`

**Step 1: Write the test**

```js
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
```

**Step 2: Run it**

Run: `cd desktop && npx vitest run test/ban-safety.test.mjs`
Expected: 2 passed. Then add `/oauth/` to FORBIDDEN temporarily, check it fails on `git/auth.mjs` or `cloudflare.mjs`
(proof the scan reads files), and remove it again.

**Step 3: Commit**

```bash
git add desktop/test/ban-safety.test.mjs
git commit -m "Agent tabs: a test that fails if desktop code ever touches an agent login"
```

---

### Task 11: Renderer bridge types and wrappers

**Files:**
- Modify: `app/src/services/desktopDriver.ts:25-50` (types) and `:235-243` (driver)

**Step 1: Types (desktopDriver.ts, above `export interface SqDesktop`)**

```ts
export type AgentResume = { agent: string; sessionId: string };
export type AgentFailure = { error: 'not-installed' | 'signed-out' | 'exited' | 'failed'; detail?: string };
export type AgentStartResult = { sessionId: string } | AgentFailure;
export type AgentPromptResult = { stopReason: string } | AgentFailure;
export type AgentChannel = 'agent-update' | 'agent-permission' | 'agent-exit';
export interface SavedTab { id: string; kind: string; sessionId?: string; view?: 'terminal' }
export interface SavedTabs { tabs: SavedTab[]; activeId: string | null }
```

In `SqDesktop`, replace `terminal: {…}` and add `agents` and `aiTabs`:

```ts
  terminal: {
    attach(id: string, lease: string, termId: string, resume: AgentResume | null): Promise<string>;
    input(id: string, lease: string, termId: string, data: string): Promise<void>;
    resize(id: string, lease: string, termId: string, cols: number, rows: number): Promise<void>;
    close(id: string, lease: string, termId: string): Promise<void>;
    onOutput(callback: (id: string, termId: string, data: string) => void): () => void;
  };
  agents: {
    start(id: string, lease: string, tabId: string, agent: string, sessionId: string | null): Promise<AgentStartResult>;
    prompt(id: string, lease: string, tabId: string, text: string): Promise<AgentPromptResult>;
    cancel(id: string, lease: string, tabId: string): Promise<void>;
    answer(id: string, lease: string, tabId: string, requestId: string, optionId: string | null): Promise<void>;
    stop(id: string, lease: string, tabId: string): Promise<void>;
    onEvent(callback: (channel: AgentChannel, id: string, tabId: string, payload: unknown) => void): () => void;
  };
  aiTabs: {
    read(id: string, lease: string): Promise<SavedTabs>;
    write(id: string, lease: string, value: SavedTabs): Promise<void>;
  };
```

**Step 2: Driver (replace the `terminal:` block at :235-240)**

```ts
    /** The AI tab's terminals and agents (desktop/src/terminal.mjs, agent-chat.mjs): every call rides the CURRENT owner's lease. */
    terminal: {
      attach: (id: string, termId: string, resume: AgentResume | null = null): Promise<string> => withOwner(id, b => getApi().terminal.attach(b.id, b.lease, termId, resume)),
      input: (id: string, termId: string, data: string): Promise<void> => withOwner(id, b => getApi().terminal.input(b.id, b.lease, termId, data)),
      resize: (id: string, termId: string, cols: number, rows: number): Promise<void> => withOwner(id, b => getApi().terminal.resize(b.id, b.lease, termId, cols, rows)),
      close: (id: string, termId: string): Promise<void> => withOwner(id, b => getApi().terminal.close(b.id, b.lease, termId)),
      onOutput: (callback: (id: string, termId: string, data: string) => void): (() => void) => getApi().terminal.onOutput(callback),
    },
    agents: {
      start: (id: string, tabId: string, agent: string, sessionId: string | null): Promise<AgentStartResult> => withOwner(id, b => getApi().agents.start(b.id, b.lease, tabId, agent, sessionId)),
      prompt: (id: string, tabId: string, text: string): Promise<AgentPromptResult> => withOwner(id, b => getApi().agents.prompt(b.id, b.lease, tabId, text)),
      cancel: (id: string, tabId: string): Promise<void> => withOwner(id, b => getApi().agents.cancel(b.id, b.lease, tabId)),
      answer: (id: string, tabId: string, requestId: string, optionId: string | null): Promise<void> => withOwner(id, b => getApi().agents.answer(b.id, b.lease, tabId, requestId, optionId)),
      stop: (id: string, tabId: string): Promise<void> => withOwner(id, b => getApi().agents.stop(b.id, b.lease, tabId)),
      onEvent: (callback: (channel: AgentChannel, id: string, tabId: string, payload: unknown) => void): (() => void) => getApi().agents.onEvent(callback),
    },
    aiTabs: {
      read: (id: string): Promise<SavedTabs> => withOwner(id, b => getApi().aiTabs.read(b.id, b.lease)),
      write: (id: string, value: SavedTabs): Promise<void> => withOwner(id, b => getApi().aiTabs.write(b.id, b.lease, value)),
    },
```

In the `satisfies` clause, change `terminal: object` to `terminal: object; agents: object; aiTabs: object`.

**Step 3: Check**

Run: `cd app && npx tsc --noEmit -p . 2>&1 | head -20`
Expected: errors only in `TerminalView.tsx` (old terminal signatures). Task 16 fixes them.

**Step 4: Commit** (after Task 16, with TerminalView, so every commit type-checks)

---

### Task 12: ACP updates → chat messages

**Files:**
- Create: `app/src/ai/agentFeed.ts`
- Test: `app/src/ai/__tests__/agentFeed.test.ts`

**Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { applyAgentUpdate, endAgentTurn, type AgentUpdate } from '../agentFeed';
import type { AIMessage } from '../types';

const text = (t: string): AgentUpdate => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } });
const run = (updates: AgentUpdate[], replay = false, start: AIMessage[] = []) =>
  updates.reduce((m, u) => applyAgentUpdate(m, u, { replay, now: 1000 }), start);

describe('applyAgentUpdate', () => {
  it('text chunks stream into one reply', () => {
    const [m] = run([text('Hel'), text('lo')]);
    expect(m).toMatchObject({ role: 'assistant', content: 'Hello', status: 'streaming', textAnchors: [{ activityIndex: 0, offset: 0 }] });
  });

  it('a tool call becomes an activity; text after it anchors after it; its update settles it', () => {
    const [m] = run([text('Reading. '),
      { sessionUpdate: 'tool_call', toolCallId: 'a', title: 'Read index.astro', kind: 'read', status: 'pending' },
      text('Done.'),
      { sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' }]);
    expect(m.activities).toEqual([{ id: 'a', toolName: 'read', label: 'Read index.astro', status: 'done', startedAt: 1000 }]);
    expect(m.content).toBe('Reading. Done.');
    expect(m.textAnchors).toEqual([{ activityIndex: 0, offset: 0 }, { activityIndex: 1, offset: 9 }]);
  });

  it('thought chunks merge until a tool call starts a new one', () => {
    const [m] = run([
      { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Let me ' } },
      { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'look.' } },
      { sessionUpdate: 'tool_call', toolCallId: 'a', title: 'ls', kind: 'execute', status: 'in_progress' },
      { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Next.' } }]);
    expect(m.thoughts?.map(t => [t.text, t.activityIndex])).toEqual([['Let me look.', 0], ['Next.', 1]]);
  });

  it('user chunks are ignored live, and replayed on reload where they close the reply before them', () => {
    const user: AgentUpdate = { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hi' } };
    expect(run([user])).toEqual([]);
    const replayed = run([user, text('answer'), user], true);
    expect(replayed.map(m => [m.role, m.content, m.status])).toEqual([['user', 'hi', undefined], ['assistant', 'answer', 'complete'], ['user', 'hi', undefined]]);
  });

  it('updates the chat does not draw leave the list as it was', () => {
    const start = run([text('x')]);
    expect(applyAgentUpdate(start, { sessionUpdate: 'plan' }, { replay: false })).toBe(start);
  });
});

describe('endAgentTurn', () => {
  it('completes the streaming reply: running tools end done (or error on failure), open thoughts end', () => {
    const open = run([{ sessionUpdate: 'tool_call', toolCallId: 'a', title: 'x', status: 'in_progress' },
      { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 't' } }]);
    const [ok] = endAgentTurn(open, true, 2000);
    expect(ok).toMatchObject({ status: 'complete', endedAt: 2000, activities: [{ status: 'done' }], thoughts: [{ endedAt: 2000 }] });
    expect(endAgentTurn(open, false, 2000)[0].activities?.[0].status).toBe('error');
    expect(endAgentTurn(ok ? [ok] : [], true)).toEqual([ok]);
  });
});
```

**Step 2: Run it to see it fail**

Run: `cd app && npx vitest run src/ai/__tests__/agentFeed.test.ts`
Expected: FAIL, module not found.

**Step 3: Write the implementation**

```ts
// ACP session updates (desktop/src/agent-chat.mjs forwards them raw) → the chat's AIMessage list, so ReplyFeed draws
// every agent like the built-in one: text, thoughts, and tool rows in the order they happened.
import type { AIActivity, AIMessage } from './types';

export interface AgentUpdate {
  sessionUpdate: string;
  content?: { type: string; text?: string };
  toolCallId?: string;
  title?: string | null;
  kind?: string | null;
  status?: string | null;
}

const STATUS: Record<string, AIActivity['status']> = { pending: 'running', in_progress: 'running', completed: 'done', failed: 'error' };
const newId = (): string => `agent-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const textOf = (u: AgentUpdate): string => (u.content?.type === 'text' ? u.content.text ?? '' : '');

/** The turn ended (answered, cancelled, or the agent died): the streaming reply completes. */
export function endAgentTurn(messages: AIMessage[], ok: boolean, now = Date.now()): AIMessage[] {
  const last = messages[messages.length - 1];
  if (last?.role !== 'assistant' || last.status !== 'streaming') return messages;
  return [...messages.slice(0, -1), { ...last, status: 'complete', endedAt: now,
    activities: (last.activities ?? []).map(a => (a.status === 'running' ? { ...a, status: ok ? 'done' : 'error' } : a)),
    thoughts: (last.thoughts ?? []).map(t => (t.endedAt ? t : { ...t, endedAt: now })) }];
}

/** replay: a reloaded session replays the user's turns too; live, the composer already added them. */
export function applyAgentUpdate(messages: AIMessage[], u: AgentUpdate, { replay, now = Date.now() }: { replay: boolean; now?: number }): AIMessage[] {
  if (u.sessionUpdate === 'user_message_chunk') {
    if (!replay) return messages;
    const last = messages[messages.length - 1];
    if (last?.role === 'user') return [...messages.slice(0, -1), { ...last, content: last.content + textOf(u) }];
    return [...endAgentTurn(messages, true, now), { id: newId(), role: 'user', content: textOf(u), timestamp: now }];
  }
  if (!['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(u.sessionUpdate)) return messages;

  const last = messages[messages.length - 1];
  const open = last?.role === 'assistant' && last.status === 'streaming';
  const rest = open ? messages.slice(0, -1) : messages;
  const m: AIMessage = open ? last : { id: newId(), role: 'assistant', content: '', timestamp: now, status: 'streaming' };
  const activities = m.activities ?? []; const n = activities.length;

  switch (u.sessionUpdate) {
    case 'agent_message_chunk': {
      const t = textOf(u); if (!t) return messages;
      const anchors = m.textAnchors ?? [];
      return [...rest, { ...m, content: m.content + t,
        textAnchors: anchors[anchors.length - 1]?.activityIndex === n ? anchors : [...anchors, { activityIndex: n, offset: m.content.length }] }];
    }
    case 'agent_thought_chunk': {
      const t = textOf(u); if (!t) return messages;
      const thoughts = m.thoughts ?? []; const lastThought = thoughts[thoughts.length - 1];
      return [...rest, { ...m, thoughts: lastThought && lastThought.activityIndex === n && !lastThought.endedAt
        ? [...thoughts.slice(0, -1), { ...lastThought, text: lastThought.text + t }]
        : [...thoughts, { id: newId(), text: t, startedAt: now, activityIndex: n }] }];
    }
    case 'tool_call':
      return [...rest, { ...m, activities: [...activities, { id: u.toolCallId ?? newId(), toolName: u.kind ?? 'other',
        label: u.title || 'Tool call', status: STATUS[u.status ?? 'pending'] ?? 'running', startedAt: now }] }];
    default: // tool_call_update
      return [...rest, { ...m, activities: activities.map(a => (a.id !== u.toolCallId ? a
        : { ...a, ...(u.title ? { label: u.title } : {}), ...(u.status ? { status: STATUS[u.status] ?? a.status } : {}) })) }];
  }
}
```

**Step 4: Run it to see it pass**

Run: `cd app && npx vitest run src/ai/__tests__/agentFeed.test.ts`
Expected: 6 passed.

**Step 5: Commit**

```bash
git add app/src/ai/agentFeed.ts app/src/ai/__tests__/agentFeed.test.ts
git commit -m "Agent tabs: ACP updates become chat messages ReplyFeed already draws"
```

---

### Task 13: One selection-to-text helper for both chats

**Files:**
- Create: `app/src/ai/utils/contextPrompt.ts`
- Test: `app/src/ai/utils/__tests__/contextPrompt.test.ts`
- Modify: `app/src/ai/hooks/useAIAgent.ts:236-249`

**Step 1: Write the failing test**

```ts
import { expect, it } from 'vitest';
import { withContextElements } from '../contextPrompt';

it('puts the selected elements ahead of the prompt, in the format the built-in agent always sent', () => {
  const el = { key: 'src/pages/index.astro:4:2', elementId: 'e', tagName: 'h1', displayLabel: 'h1', classes: 'text-xl', html: '<h1>Hi</h1>' };
  expect(withContextElements('Make it red', [el, { ...el, key: '' }])).toBe(
    '## Context Elements\nUse the sourceKey value below when calling update_element_by_key.\n'
    + '- sourceKey: "src/pages/index.astro:4:2" | tag: <h1>\n  classes: "text-xl"\n  html:\n<h1>Hi</h1>\n\nMake it red');
  expect(withContextElements('Hi', [])).toBe('Hi');
});
```

**Step 2: Run it to see it fail**

Run: `cd app && npx vitest run src/ai/utils/__tests__/contextPrompt.test.ts`
Expected: FAIL, module not found.

**Step 3: Write the helper, then use it**

```ts
// The canvas selection as text ahead of a prompt: the built-in agent and the agent tabs send the same block.
// update_element_by_key is a Starquix tool both reach (the built-in tool set; the MCP relay for agents).
import type { AIContextElement } from '../types';

export function withContextElements(prompt: string, elements: AIContextElement[]): string {
  const valid = elements.filter(el => el.key);
  if (!valid.length) return prompt;
  const refs = valid.map(el => {
    const lines = [`- sourceKey: "${el.key}" | tag: <${el.tagName}>`];
    if (el.classes) lines.push(`  classes: "${el.classes}"`);
    if (el.html) lines.push(`  html:\n${el.html}`);
    return lines.join('\n');
  }).join('\n');
  return `## Context Elements\nUse the sourceKey value below when calling update_element_by_key.\n${refs}\n\n${prompt}`;
}
```

In `useAIAgent.ts`, replace lines 236-249 (from `// Prepend context elements` through the closing `}` of the
`if (validElements.length > 0)` block) with `let augmentedPrompt = withContextElements(prompt, attachedElements);`
and import it from `'../utils/contextPrompt'`. Keep `let` only if `augmentedPrompt` is reassigned below; otherwise `const`.

**Step 4: Run both**

Run: `cd app && npx vitest run src/ai/utils/__tests__/contextPrompt.test.ts src/ai/hooks`
Expected: all pass (the hook's existing tests prove the built-in prompt did not change).

**Step 5: Commit**

```bash
git add app/src/ai/utils/contextPrompt.ts app/src/ai/utils/__tests__/contextPrompt.test.ts app/src/ai/hooks/useAIAgent.ts
git commit -m "AI: one helper turns the canvas selection into prompt text"
```

---

### Task 14: Tab helpers

**Files:**
- Create: `app/src/ai/agentSessions.ts`
- Test: `app/src/ai/__tests__/agentSessions.test.ts`
- Modify: `app/src/ai/AIContext.tsx:57-60` (`ChatSession`)

**Step 1: Extend `ChatSession` (AIContext.tsx:57-60)**

```ts
export interface ChatSession {
  id: string;
  messages: AIMessage[];
  /** Missing = 'builtin' (the built-in agent): old callers and test mocks keep working. */
  kind?: TabKind;
  /** Agent tabs: the agent's own session id (ACP), kept across reloads and the Terminal toggle. */
  sessionId?: string;
  view?: 'chat' | 'terminal';
  agent?: AgentState;
}
```

with `import type { AgentState, TabKind } from './agentSessions';` at the top.

**Step 2: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { OFF, onAgentEvent, restoreTabs, savedTabs, tabTitle } from '../agentSessions';
import type { ChatSession } from '../AIContext';

describe('agent tab helpers', () => {
  const tabs: ChatSession[] = [
    { id: 'b1', messages: [{ id: 'm', role: 'user', content: 'Hello there', timestamp: 1 }] },
    { id: 't1', kind: 'terminal', messages: [] },
    { id: 'c1', kind: 'claude', sessionId: 's-1', view: 'terminal', agent: OFF, messages: [] }];

  it('savedTabs keeps ids, kinds, session ids and terminal views; restoreTabs brings them back idle and empty', () => {
    const saved = savedTabs(tabs, 'c1');
    expect(saved).toEqual({ activeId: 'c1', tabs: [{ id: 'b1', kind: 'builtin' }, { id: 't1', kind: 'terminal' },
      { id: 'c1', kind: 'claude', sessionId: 's-1', view: 'terminal' }] });
    expect(restoreTabs(saved)).toEqual({ activeId: 'c1', sessions: [{ id: 'b1', kind: 'builtin', messages: [] },
      { id: 't1', kind: 'terminal', messages: [] }, { id: 'c1', kind: 'claude', sessionId: 's-1', view: 'terminal', agent: OFF, messages: [] }] });
    expect(restoreTabs({ tabs: [], activeId: null })).toBeNull();
  });

  it('tabTitle: the first prompt, else the kind', () => {
    expect(tabs.map(tabTitle)).toEqual(['Hello there', 'Terminal', 'Claude']);
    expect(tabTitle({ id: 'x', messages: [] })).toBe('New chat');
  });

  it('onAgentEvent routes updates, asks and exits into the tab', () => {
    const live: ChatSession = { id: 'c1', kind: 'claude', agent: { ...OFF, status: 'working' }, messages: [] };
    const updated = onAgentEvent(live, 'agent-update', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } });
    expect(updated.messages[0]).toMatchObject({ role: 'assistant', content: 'hi' });
    const asked = onAgentEvent(updated, 'agent-permission', { id: '1', toolCall: { title: 'Write a.txt' }, options: [{ optionId: 'y', name: 'Allow once', kind: 'allow_once' }] });
    expect(asked.agent?.permission).toEqual({ id: '1', title: 'Write a.txt', options: [{ optionId: 'y', name: 'Allow once', kind: 'allow_once' }] });
    const died = onAgentEvent(asked, 'agent-exit', { code: 1, detail: 'boom' });
    expect(died.agent).toEqual({ ...OFF, problem: { code: 'exited', detail: 'boom' } });
    expect(died.messages[0].status).toBe('complete');
  });
});
```

**Step 3: Run it to see it fail**

Run: `cd app && npx vitest run src/ai/__tests__/agentSessions.test.ts`
Expected: FAIL, module not found.

**Step 4: Write the helpers**

```ts
// The AI tab's session tabs beyond the built-in chat (docs/plans/2026-12-13-agent-tabs-design.md): pure helpers AIContext
// runs. Agent events come from desktop/src/agent-chat.mjs through desktopDriver.agents.
import type { ChatSession } from './AIContext';
import type { SavedTabs } from '@/services/desktopDriver';
import { applyAgentUpdate, endAgentTurn, type AgentUpdate } from './agentFeed';

export type AgentKind = 'claude' | 'codex' | 'opencode';
export type TabKind = 'builtin' | 'terminal' | AgentKind;
export const AGENT_KINDS: AgentKind[] = ['claude', 'codex', 'opencode'];
export const AGENT_NAMES: Record<AgentKind, string> = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' };
export const isAgent = (kind: TabKind | undefined): kind is AgentKind => !!kind && (AGENT_KINDS as string[]).includes(kind);

export interface AgentPermission { id: string; title: string; options: { optionId: string; name: string; kind: string }[] }
export type AgentProblem = 'not-installed' | 'signed-out' | 'exited' | 'failed';
export interface AgentState {
  status: 'off' | 'starting' | 'idle' | 'working';
  permission: AgentPermission | null;
  problem: { code: AgentProblem; detail?: string } | null;
  /** A reload is replaying the session's history (user turns included). */
  replaying: boolean;
}
export const OFF: AgentState = { status: 'off', permission: null, problem: null, replaying: false };

export function tabTitle(s: ChatSession): string {
  const kind = s.kind ?? 'builtin';
  const first = s.messages.find(m => m.role === 'user')?.content;
  if (kind === 'terminal') return 'Terminal';
  return first || (isAgent(kind) ? AGENT_NAMES[kind] : 'New chat');
}

export function savedTabs(sessions: ChatSession[], activeId: string): SavedTabs {
  return { activeId, tabs: sessions.map(s => ({ id: s.id, kind: s.kind ?? 'builtin',
    ...(s.sessionId ? { sessionId: s.sessionId } : {}), ...(s.view === 'terminal' ? { view: 'terminal' as const } : {}) })) };
}

/** Built-in chats were never saved (AIContext keeps them in memory): they come back empty. */
export function restoreTabs(saved: SavedTabs): { sessions: ChatSession[]; activeId: string } | null {
  if (!saved.tabs.length) return null;
  const sessions: ChatSession[] = saved.tabs.map(t => {
    const kind = t.kind as TabKind;
    return { id: t.id, kind, messages: [], ...(t.sessionId ? { sessionId: t.sessionId } : {}),
      ...(isAgent(kind) ? { view: t.view === 'terminal' ? 'terminal' as const : 'chat' as const, agent: OFF } : {}) };
  });
  return { sessions, activeId: saved.activeId ?? sessions[0].id };
}

export function onAgentEvent(s: ChatSession, channel: string, payload: unknown): ChatSession {
  const agent = s.agent ?? OFF;
  if (channel === 'agent-update') return { ...s, messages: applyAgentUpdate(s.messages, payload as AgentUpdate, { replay: agent.replaying }) };
  if (channel === 'agent-permission') {
    const p = payload as { id: string; toolCall?: { title?: string }; options: AgentPermission['options'] };
    return { ...s, agent: { ...agent, permission: { id: p.id, title: p.toolCall?.title || 'The agent asks to continue', options: p.options } } };
  }
  if (channel === 'agent-exit') {
    const p = payload as { detail?: string };
    return { ...s, messages: endAgentTurn(s.messages, false), agent: { ...OFF, problem: { code: 'exited', detail: p.detail || undefined } } };
  }
  return s;
}
```

**Step 5: Run it to see it pass**

Run: `cd app && npx vitest run src/ai/__tests__/agentSessions.test.ts`
Expected: 3 passed.

**Step 6: Commit**

```bash
git add app/src/ai/agentSessions.ts app/src/ai/__tests__/agentSessions.test.ts app/src/ai/AIContext.tsx
git commit -m "Agent tabs: tab kinds, save/restore, and agent event routing"
```

---

### Task 15: AIContext runs the tabs

**Files:**
- Modify: `app/src/ai/AIContext.tsx` (provider props :134; `newSession` :180-184; context value ~:330-350; interface ~:85-104)
- Modify: `app/src/components/Editor/Editor.tsx:1088` → `<AIProvider projectId={projectId}>`
- Test: `app/src/ai/__tests__/agentTabs.test.tsx`

**Step 1: Write the failing test**

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import React from 'react';
import { AIProvider, useAI } from '../AIContext';

vi.mock('@/context', () => ({ useTool: () => ({ activeTool: 'ai' }) }));
vi.mock('@/store', () => ({ useEditorDoc: () => null }));
vi.mock('@/store/selectors', () => ({ selectResolvedStaticMarkup: () => null }));
vi.mock('@/store/types', () => ({ parseKey: () => null }));
// vi.hoisted: vi.mock factories run before the module body, so the mock driver must be hoisted with them.
type Emit = (channel: string, id: string, tabId: string, payload: unknown) => void;
const { driver, bus } = vi.hoisted(() => {
  const bus: { emit: Emit } = { emit: () => {} };
  const driver = {
    aiTabs: { read: vi.fn(), write: vi.fn(async () => {}) },
    agents: { start: vi.fn(), prompt: vi.fn(), cancel: vi.fn(async () => {}), answer: vi.fn(async () => {}), stop: vi.fn(async () => {}),
      onEvent: (cb: Emit) => { bus.emit = cb; return () => {}; } },
    terminal: { close: vi.fn(async () => {}) },
  };
  return { driver, bus };
});
vi.mock('@/services/desktopDriver', () => ({ isDesktop: () => true, desktopDriver: driver }));

function mount() {
  let api!: ReturnType<typeof useAI>;
  const Probe = () => { api = useAI(); return null; };
  render(<AIProvider projectId="p"><Probe /></AIProvider>);
  return () => api;
}

describe('agent tabs in AIContext', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('restores the saved strip, saves changes, and starts an agent tab on demand', async () => {
    driver.aiTabs.read.mockResolvedValue({ activeId: 'c1', tabs: [{ id: 'c1', kind: 'claude', sessionId: 's-1' }] });
    driver.agents.start.mockResolvedValue({ sessionId: 's-1' });
    const api = mount();
    await waitFor(() => expect(api().sessions.map(s => s.id)).toEqual(['c1']));
    await act(() => api().startAgent(api().sessions[0]));
    expect(driver.agents.start).toHaveBeenCalledWith('p', 'c1', 'claude', 's-1');
    expect(api().sessions[0].agent?.status).toBe('idle');
    act(() => api().newSession('terminal'));
    await waitFor(() => expect(driver.aiTabs.write).toHaveBeenLastCalledWith('p', expect.objectContaining({
      tabs: [{ id: 'c1', kind: 'claude', sessionId: 's-1' }, expect.objectContaining({ kind: 'terminal' })] })));
  });

  it('a prompt carries the selection as text; updates for the tab stream into it; the turn completes', async () => {
    driver.aiTabs.read.mockResolvedValue({ activeId: null, tabs: [] });
    driver.agents.start.mockResolvedValue({ sessionId: 's-2' });
    let finish!: (r: unknown) => void;
    driver.agents.prompt.mockReturnValue(new Promise(r => { finish = r; }));
    const api = mount();
    act(() => api().newSession('codex'));
    const tab = () => api().sessions.find(s => s.kind === 'codex')!;
    await act(() => api().startAgent(tab()));
    const el = { key: 'k', elementId: 'e', tagName: 'p', displayLabel: 'p' };
    act(() => { void api().sendAgentPrompt(tab(), 'hi', [el]); });
    expect(driver.agents.prompt).toHaveBeenCalledWith('p', tab().id, expect.stringContaining('- sourceKey: "k" | tag: <p>'));
    expect(tab().agent?.status).toBe('working');
    act(() => bus.emit('agent-update', 'p', tab().id, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'yo' } }));
    await act(async () => { finish({ stopReason: 'end_turn' }); });
    expect(tab().messages.map(m => [m.role, m.content, m.status])).toEqual([['user', 'hi', undefined], ['assistant', 'yo', 'complete']]);
    expect(tab().agent?.status).toBe('idle');
  });

  it('closing an agent tab stops its agent and its terminal', async () => {
    driver.aiTabs.read.mockResolvedValue({ activeId: 'c1', tabs: [{ id: 'c1', kind: 'claude' }, { id: 'b1', kind: 'builtin' }] });
    const api = mount();
    await waitFor(() => expect(api().sessions).toHaveLength(2));
    act(() => api().closeTab(api().sessions[0]));
    expect(driver.agents.stop).toHaveBeenCalledWith('p', 'c1');
    expect(driver.terminal.close).toHaveBeenCalledWith('p', 'c1');
    expect(api().sessions.map(s => s.id)).toEqual(['b1']);
  });
});
```

**Step 2: Run it to see it fail**

Run: `cd app && npx vitest run src/ai/__tests__/agentTabs.test.tsx`
Expected: FAIL (`startAgent` is not a function).

**Step 3: Implement in AIContext.tsx**

Provider signature (:134): `export const AIProvider: React.FC<{ children: React.ReactNode; projectId?: string }> = ({ children, projectId }) => {`

Imports: `import { desktopDriver, isDesktop } from '@/services/desktopDriver';`, `import { withContextElements } from './utils/contextPrompt';`,
`import { OFF, isAgent, onAgentEvent, restoreTabs, savedTabs, type TabKind } from './agentSessions';`, `import { endAgentTurn } from './agentFeed';`.

Replace `newSession` (:180-184):

```ts
  const newSession = useCallback((kind: TabKind = 'builtin') => {
    setError(null);
    const fresh: ChatSession = { id: newChatId(), messages: [], ...(kind === 'builtin' ? {} : { kind }),
      ...(isAgent(kind) ? { view: 'chat' as const, agent: OFF } : {}) };
    setChatState(prev => ({ sessions: [...prev.sessions, fresh], activeId: fresh.id }));
  }, []);
```

Add after `closeSession`:

```ts
  // Agent tabs (agentSessions.ts). Desktop only: the agents and terminals live in Electron main.
  const desktop = !!projectId && isDesktop();
  const patchTab = useCallback((tabId: string, patch: (s: ChatSession) => ChatSession) => {
    setChatState(prev => ({ ...prev, sessions: prev.sessions.map(s => (s.id === tabId ? patch(s) : s)) }));
  }, []);

  // The saved strip comes back once; every structural change after that is saved.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    let live = true;
    void desktopDriver.aiTabs.read(projectId!).then(saved => { const r = restoreTabs(saved); if (live && r) setChatState(r); })
      .catch(() => {}).finally(() => { if (live) setRestored(true); });
    return () => { live = false; };
  }, [desktop, projectId]);
  const saveKey = JSON.stringify(savedTabs(sessions, activeSessionId));
  useEffect(() => {
    if (desktop && restored) void desktopDriver.aiTabs.write(projectId!, JSON.parse(saveKey)).catch(() => {});
  }, [desktop, restored, projectId, saveKey]);

  useEffect(() => (desktop ? desktopDriver.agents.onEvent((channel, id, tabId, payload) => {
    if (id === projectId) patchTab(tabId, s => onAgentEvent(s, channel, payload));
  }) : undefined), [desktop, projectId, patchTab]);

  const starting = useRef(new Set<string>()); // StrictMode runs effects twice: one start per tab at a time
  const startAgent = useCallback(async (tab: ChatSession) => {
    if (!desktop || !isAgent(tab.kind) || starting.current.has(tab.id)) return;
    starting.current.add(tab.id);
    patchTab(tab.id, s => ({ ...s, messages: [], agent: { ...OFF, status: 'starting', replaying: !!s.sessionId } }));
    try {
      const r = await desktopDriver.agents.start(projectId!, tab.id, tab.kind, tab.sessionId ?? null)
        .catch((e: unknown) => ({ error: 'failed' as const, detail: String((e as Error)?.message ?? e) }));
      patchTab(tab.id, s => ('sessionId' in r
        ? { ...s, sessionId: r.sessionId, messages: endAgentTurn(s.messages, true), agent: { ...OFF, status: 'idle' } }
        : { ...s, agent: { ...OFF, problem: { code: r.error, detail: r.detail } } }));
    } finally { starting.current.delete(tab.id); }
  }, [desktop, projectId, patchTab]);

  const sendAgentPrompt = useCallback(async (tab: ChatSession, text: string, elements: AIContextElement[]) => {
    if (!desktop) return;
    patchTab(tab.id, s => ({ ...s,
      messages: [...s.messages, { id: `msg-${Date.now().toString(36)}`, role: 'user', content: text, timestamp: Date.now(), ...(elements.length ? { contextElements: elements } : {}) }],
      agent: { ...(s.agent ?? OFF), status: 'working', problem: null } }));
    const r = await desktopDriver.agents.prompt(projectId!, tab.id, withContextElements(text, elements))
      .catch((e: unknown) => ({ error: 'failed' as const, detail: String((e as Error)?.message ?? e) }));
    patchTab(tab.id, s => {
      const agent = s.agent ?? OFF;
      if (agent.status === 'off') return { ...s, messages: endAgentTurn(s.messages, false) }; // the exit event already told why
      return { ...s, messages: endAgentTurn(s.messages, !('error' in r)),
        agent: { ...agent, status: 'idle', permission: null, problem: 'error' in r ? { code: r.error, detail: r.detail } : null } };
    });
  }, [desktop, projectId, patchTab]);

  const cancelAgent = useCallback((tab: ChatSession) => {
    if (desktop) void desktopDriver.agents.cancel(projectId!, tab.id).catch(() => {});
  }, [desktop, projectId]);

  const answerAgentPermission = useCallback((tab: ChatSession, optionId: string | null) => {
    const ask = tab.agent?.permission; if (!desktop || !ask) return;
    patchTab(tab.id, s => ({ ...s, agent: { ...(s.agent ?? OFF), permission: null } }));
    void desktopDriver.agents.answer(projectId!, tab.id, ask.id, optionId).catch(() => {});
  }, [desktop, projectId, patchTab]);

  /** Chat ⇄ Terminal on the same session: one side holds it at a time (the toggle is offered only while idle). */
  const setAgentView = useCallback(async (tab: ChatSession, view: 'chat' | 'terminal') => {
    if (!desktop || !isAgent(tab.kind)) return;
    await (view === 'terminal' ? desktopDriver.agents.stop(projectId!, tab.id) : desktopDriver.terminal.close(projectId!, tab.id)).catch(() => {});
    patchTab(tab.id, s => ({ ...s, view, agent: OFF })); // back in Chat, the Footer starts it again: session/load
  }, [desktop, projectId, patchTab]);

  const closeTab = useCallback((tab: ChatSession) => {
    if (desktop && isAgent(tab.kind)) void desktopDriver.agents.stop(projectId!, tab.id).catch(() => {});
    if (desktop && (isAgent(tab.kind) || tab.kind === 'terminal')) void desktopDriver.terminal.close(projectId!, tab.id).catch(() => {});
    closeSession(tab.id);
  }, [desktop, projectId, closeSession]);
```

Add to the context interface (~:85-104): `newSession: (kind?: TabKind) => void; closeTab: (tab: ChatSession) => void;
startAgent: (tab: ChatSession) => Promise<void>; sendAgentPrompt: (tab: ChatSession, text: string, elements: AIContextElement[]) => Promise<void>;
cancelAgent: (tab: ChatSession) => void; answerAgentPermission: (tab: ChatSession, optionId: string | null) => void;
setAgentView: (tab: ChatSession, view: 'chat' | 'terminal') => Promise<void>;` and the same names to the value object (~:330-350).

Editor.tsx:1088: `<AIProvider projectId={projectId}>`.

**Step 4: Run it to see it pass, then the AI folder**

Run: `cd app && npx vitest run src/ai`
Expected: all pass, including `contextTrayLifecycle.test.tsx` (it renders `<AIProvider>` without a projectId: no desktop calls).

**Step 5: Commit**

```bash
git add app/src/ai/AIContext.tsx app/src/ai/__tests__/agentTabs.test.tsx app/src/components/Editor/Editor.tsx
git commit -m "Agent tabs: AIContext restores, saves and runs agent and terminal tabs"
```

---

### Task 16: TerminalView per tab

**Files:**
- Modify: `app/src/components/Terminal/TerminalView.tsx:38-81`
- Modify: `app/src/components/Terminal/__tests__/TerminalView.test.tsx` (its driver mock and calls)

**Step 1: Props and calls**

```tsx
export function TerminalView({ projectId, termId, resume = null }: { projectId: string; termId: string; resume?: AgentResume | null }): React.ReactElement {
```

Import `type AgentResume` from `@/services/desktopDriver`. Inside the effect:
- `onOutput((id, tid, data) => { if (id === projectId && tid === termId && attached) term.write(data); })`
- `desktopDriver.terminal.input(projectId, termId, data)`
- `desktopDriver.terminal.resize(projectId, termId, term.cols, term.rows)`
- `desktopDriver.terminal.attach(projectId, termId, resume)`
- effect deps: `[projectId, termId, resume?.agent, resume?.sessionId]`

Update the top comment: "one shell per AI-tab terminal (desktop/src/terminal.mjs)".

**Step 2: Update its test**

In `TerminalView.test.tsx`, render `<TerminalView projectId="p" termId="t1" />`, and update the mocked driver's expected
calls to the new argument lists (`attach('p', 't1', null)`, `input('p', 't1', …)`, `resize('p', 't1', …)`, and
`onOutput` callbacks with three arguments).

**Step 3: Check**

Run: `cd app && npx vitest run src/components/Terminal && npx tsc --noEmit -p . 2>&1 | head`
Expected: tests pass; tsc errors only in `Footer.tsx` (TerminalView now needs `termId`). Task 18 fixes it.

**Step 4: Commit (Tasks 11 + 16)**

```bash
git add app/src/services/desktopDriver.ts app/src/components/Terminal/TerminalView.tsx app/src/components/Terminal/__tests__/TerminalView.test.tsx
git commit -m "Agent tabs: the renderer bridge for agents, saved tabs and per-tab terminals"
```

---

### Task 17: Approval card and agent notices

**Files:**
- Create: `app/src/components/Footer/AgentTabParts.tsx`
- Test: `app/src/components/Footer/AgentTabParts.test.tsx`
- Modify: `app/src/components/Footer/AIChat.tsx` (prop `above`, rendered after the `emptyNotice` line :111)

**Step 1: Write the failing test**

```tsx
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { AgentTabNotices } from './AgentTabParts';
import { OFF } from '@/ai/agentSessions';

const handlers = () => ({ onAnswer: vi.fn(), onRetry: vi.fn() });

describe('AgentTabNotices', () => {
  it("an approval request shows the agent's own options; a click answers with that option", () => {
    const h = handlers();
    render(<AgentTabNotices kind="claude" agent={{ ...OFF, status: 'working', permission: { id: '1', title: 'Write hello.txt',
      options: [{ optionId: 'y', name: 'Allow once', kind: 'allow_once' }, { optionId: 'n', name: 'Decline', kind: 'reject_once' }] } }} {...h} />);
    expect(screen.getByText('Write hello.txt')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(h.onAnswer).toHaveBeenCalledWith('n');
  });

  it("signed out: plain steps in the agent's own CLI, never a Starquix sign-in", () => {
    const h = handlers();
    render(<AgentTabNotices kind="claude" agent={{ ...OFF, problem: { code: 'signed-out' } }} {...h} />);
    expect(screen.getByText("Claude isn't signed in")).toBeTruthy();
    expect(screen.getByText(/run claude, then type \/login/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /sign in/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(h.onRetry).toHaveBeenCalled();
  });

  it('not installed links the install guide; a crash offers a restart', () => {
    const h = handlers();
    const { rerender } = render(<AgentTabNotices kind="codex" agent={{ ...OFF, problem: { code: 'not-installed' } }} {...h} />);
    expect(screen.getByText("Codex isn't installed")).toBeTruthy();
    rerender(<AgentTabNotices kind="codex" agent={{ ...OFF, problem: { code: 'exited', detail: 'out of memory' } }} {...h} />);
    expect(screen.getByText('Codex stopped')).toBeTruthy();
    expect(screen.getByText('out of memory')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    expect(h.onRetry).toHaveBeenCalled();
  });
});
```

**Step 2: Run it to see it fail**

Run: `cd app && npx vitest run src/components/Footer/AgentTabParts.test.tsx`
Expected: FAIL, module not found.

**Step 3: Write the component and the AIChat slot**

```tsx
// Agent tab chrome above the composer: the agent's approval request, or why it isn't running. Sign-in always happens in
// the vendor's own CLI (ban-safety, agent tabs design): Starquix only says where.
import React from 'react';
import { Button, OperationNotice } from '@/components/ui';
import { AGENT_NAMES, type AgentKind, type AgentState } from '@/ai/agentSessions';

// Check each link opens the vendor's install page before shipping (Task 21).
const INSTALL: Record<AgentKind, string> = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli',
  opencode: 'https://opencode.ai/docs',
};
const SIGN_IN: Record<AgentKind, string> = { claude: 'run claude, then type /login', codex: 'run codex login', opencode: 'run opencode auth login' };

export function AgentTabNotices({ kind, agent, onAnswer, onRetry }: {
  kind: AgentKind; agent: AgentState; onAnswer: (optionId: string | null) => void; onRetry: () => void;
}): React.ReactElement | null {
  const name = AGENT_NAMES[kind];
  if (agent.permission) {
    return (
      <div data-testid="agent-permission" className="flex flex-col gap-1.5 rounded-outer border border-stroke bg-bg-contrast px-2.5 py-2">
        <span className="text-sm text-text">{agent.permission.title}</span>
        <div className="flex flex-wrap gap-1">
          {agent.permission.options.map(o => (
            <Button key={o.optionId} size="sm" variant={o.kind.startsWith('allow') ? 'primary' : 'secondary'} onClick={() => onAnswer(o.optionId)}>
              {o.name}
            </Button>
          ))}
        </div>
      </div>
    );
  }
  const p = agent.problem;
  if (!p) return agent.status === 'starting' ? <OperationNotice title={`Starting ${name}…`} /> : null;
  if (p.code === 'not-installed') {
    return <OperationNotice title={`${name} isn't installed`} detail="Install it, then try again."
      links={[{ label: 'How to install', href: INSTALL[kind] }]} action={{ label: 'Try again', onClick: onRetry }} />;
  }
  if (p.code === 'signed-out') {
    return <OperationNotice title={`${name} isn't signed in`} detail={`Open a Terminal tab with +, ${SIGN_IN[kind]}, and sign in. Then try again.`}
      action={{ label: 'Try again', onClick: onRetry }} />;
  }
  if (p.code === 'exited') return <OperationNotice title={`${name} stopped`} detail={p.detail} action={{ label: 'Restart', onClick: onRetry }} />;
  return <OperationNotice title={`${name} couldn't start`} detail={p.detail} action={{ label: 'Try again', onClick: onRetry }} />;
}
```

In `AIChat.tsx`: add to `Props` `/** Agent tabs: an approval request or a notice, right above the composer. */ above?: React.ReactNode;`,
destructure it, and render `{above}` on the line after the `emptyNotice` line (:111).

**Step 4: Run it to see it pass**

Run: `cd app && npx vitest run src/components/Footer/AgentTabParts.test.tsx src/components/Footer`
Expected: AgentTabParts 3 passed; the other Footer tests unchanged from baseline.

**Step 5: Commit**

```bash
git add app/src/components/Footer/AgentTabParts.tsx app/src/components/Footer/AgentTabParts.test.tsx app/src/components/Footer/AIChat.tsx
git commit -m "Agent tabs: approval card and plain notices above the composer"
```

---

### Task 18: The Footer's AI tab holds every kind

**Files:**
- Modify: `app/src/components/Footer/Footer.tsx`
- Modify: `app/src/components/Footer/Footer.failure.test.tsx:119` (the Terminal segment is gone)
- Test: `app/src/components/Footer/Footer.agentTabs.test.tsx`

**Step 1: Remove the Terminal segment**

- `:51` `type FooterTab = 'manual' | 'ai' | 'settings';` and `:53` `type BigTab = 'ai';`
- `:201-207` delete the `{ tab: 'terminal', … }` row and its comment.
- `:580` `{tab === 'terminal' && showAdd && (` → `{tab === 'ai' && showAdd && (` (the Add button keeps its place after AI).
- `:660` `const bigPanel = displayedTab === 'ai' && controls !== 'preview';`
- `:684-690`:

```ts
  const showsTerminal = activeTab?.kind === 'terminal' || activeTab?.view === 'terminal';
  const bigTab: BigTab = 'ai';
  bigTabRef.current = bigTab;
  const panelHeight = dragged.ai.h ?? (showsTerminal ? TERMINAL_DEFAULT_HEIGHT : messages.length ? CHAT_HEIGHT : CHAT_DEFAULT_HEIGHT);
  heightRef.current = panelHeight;
  const fullSize = bigPanel
    ? { w: dragged.ai.w ?? Math.min(showsTerminal ? TERMINAL_DEFAULT_WIDTH : AI_DEFAULT_WIDTH, window.innerWidth - 24), h: panelHeight }
    : barSize;
```

Then `grep -n "'terminal'" app/src/components/Footer/Footer.tsx`: every remaining hit must be a tab-kind comparison.

**Step 2: The active tab and one send path (after `useAIAgent` at :330)**

```ts
  const { closeTab, startAgent, sendAgentPrompt, cancelAgent, answerAgentPermission, setAgentView } = useAI(); // merge into the :316 destructure
  const activeTab = sessions.find(s => s.id === activeSessionId);
  const agentTab = activeTab && isAgent(activeTab.kind) ? activeTab : null;
  const busy = agentTab ? agentTab.agent?.status === 'working' : isGenerating;
```

Feed `busy` where `isGenerating` feeds `useElapsed` (:347-350). Replace `handleSubmit` and the queue effect (:497-523):

```ts
  const send = useCallback((text: string) => {
    if (agentTab) { void sendAgentPrompt(agentTab, text, contextElements); clearContextElements(); }
    else void submitAgentPrompt(text);
  }, [agentTab, sendAgentPrompt, contextElements, clearContextElements, submitAgentPrompt]);
  const handleSubmit = useCallback(() => {
    const text = prompt.trim();
    if (!text) return;
    if (!agentTab && !hasChatKey(config)) { setAiSettingsTab('api'); setAiSettingsOpen(true); return; }
    setPrompt('');
    if (busy) { setQueued(q => (q ? `${q}\n${text}` : text)); return; }
    send(text);
  }, [prompt, agentTab, config, busy, send]);
  // unqueue stays as is.
  // Another tab: the queue belongs to the one it was typed in, so it goes back to the composer.
  const wasBusyRef = useRef(busy);
  useEffect(() => { wasBusyRef.current = busy; if (queued !== null) unqueue(); }, [activeSessionId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const ended = wasBusyRef.current && !busy;
    wasBusyRef.current = busy;
    if (!ended || queued === null) return;
    if (messages[messages.length - 1]?.status === 'complete') { setQueued(null); send(queued); } else unqueue();
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const handleStop = useCallback(() => { unqueue(); if (agentTab) cancelAgent(agentTab); else cancelGeneration(); },
    [unqueue, agentTab, cancelAgent, cancelGeneration]);
  // An agent tab shown in Chat starts (or reloads) its agent; a problem waits for Try again.
  useEffect(() => {
    if (agentTab && agentTab.view !== 'terminal' && agentTab.agent?.status === 'off' && !agentTab.agent.problem) void startAgent(agentTab);
  }, [agentTab?.id, agentTab?.view, agentTab?.agent?.status, agentTab?.agent?.problem]); // eslint-disable-line react-hooks/exhaustive-deps
```

**Step 3: The strip (:831-887)**

- Title: `const title = tabTitle(s);`
- Close: `onClick={() => closeTab(s)}` and `aria-label="Close tab"`.
- The + button: on desktop it opens a `Menu`; on the web it adds a built-in chat as today. Keep `aria-label="New chat"`.

```tsx
const addRef = useRef<HTMLButtonElement>(null); // with the other refs
const [addMenu, setAddMenu] = useState(false);
// …the existing + Button, with:
//   ref={addRef} onClick={() => (isDesktop() ? setAddMenu(true) : newSession())}
<Menu isOpen={addMenu} onClose={() => setAddMenu(false)} triggerRef={addRef}>
  {AGENT_KINDS.map(k => <MenuItem key={k} label={AGENT_NAMES[k]} onSelect={() => { setAddMenu(false); newSession(k); }} />)}
  <MenuItem label="Terminal" icon={<TerminalIcon className="w-4 h-4" />} onSelect={() => { setAddMenu(false); newSession('terminal'); }} />
  <MenuItem label="Starquix AI" icon={<SparklesIcon className="w-4 h-4" />} onSelect={() => { setAddMenu(false); newSession(); }} />
</Menu>
```

(`Button` forwards `ref`: `components/ui/Button.tsx:100`.)

**Step 4: The panel body (:913-944)**

```tsx
{activeTab?.kind === 'terminal' || agentTab?.view === 'terminal' ? (<>
  <TerminalView key={activeSessionId} projectId={projectId} termId={activeSessionId}
    resume={agentTab?.sessionId ? { agent: agentTab.kind as string, sessionId: agentTab.sessionId } : null} />
  <div className="h-px bg-stroke shrink-0" />
  <div className="flex items-center gap-1 h-11 p-1 shrink-0">
    <span className="text-sm-medium text-text mx-2">{agentTab && isAgent(agentTab.kind) ? AGENT_NAMES[agentTab.kind] : 'Terminal'}</span>
    {agentTab && <Button variant="ghost" size="sm" onClick={() => void setAgentView(agentTab, 'chat')}>Chat</Button>}
    <span className="flex-1" />
    <AISettingsButton variant="mcp" onClick={() => openSettings('api')} />
  </div>
</>) : agentTab && isAgent(agentTab.kind) ? (
  <AIChat messages={messages} isGenerating={busy} genSeconds={genSeconds} prompt={prompt} onPromptChange={setPrompt}
    queued={queued} onUnqueue={unqueue} onSubmit={handleSubmit} onStop={handleStop} onContinue={() => {}}
    contextElements={contextElements} onRemoveContext={removeContextElement} emptyNotice={null}
    onOpenSettings={() => openSettings('api')} placeholder={`Ask ${AGENT_NAMES[agentTab.kind]}…`}
    above={<AgentTabNotices kind={agentTab.kind} agent={agentTab.agent ?? OFF}
      onAnswer={optionId => answerAgentPermission(agentTab, optionId)} onRetry={() => void startAgent(agentTab)} />}
    pills={<Button variant="ghost" size="sm" icon={<TerminalIcon className="w-4 h-4" />} title="Open this session in a terminal"
      disabled={busy || !agentTab.sessionId} onClick={() => void setAgentView(agentTab, 'terminal')}>Terminal</Button>} />
) : (
  /* the existing built-in <AIChat …/>, unchanged */
)}
```

Imports: `Menu, MenuItem` from `@/components/ui`; `AGENT_KINDS, AGENT_NAMES, OFF, isAgent, tabTitle` from `@/ai/agentSessions`;
`AgentTabNotices` from `./AgentTabParts`. The built-in `+`'s `onClick={newSession}` must become `() => newSession()`
everywhere: a click event passed as `kind` would make a broken tab.

**Step 5: Fix the Terminal-segment test**

`Footer.failure.test.tsx:119` clicked the removed segment. Change that test's `useAI` mock to
`sessions: [{ id: 't1', kind: 'terminal', messages: [] }], activeSessionId: 't1'`, open the AI tab instead, and keep
its `terminal-view` assertion.

**Step 6: New Footer test**

`Footer.agentTabs.test.tsx`: copy the mock block of `Footer.tabStrip.test.tsx` (lines 1-60), then with a `useAI` mock
holding one Claude tab `{ id: 'c1', kind: 'claude', sessionId: 's', view: 'chat', agent: { ...OFF, status: 'working' }, messages: [] }`:
- Stop (`aria-label="Stop"`) calls the mocked `cancelAgent` with that tab, not `cancelGeneration`.
- the Terminal pill is disabled while working; with `status: 'idle'` a click calls `setAgentView(tab, 'terminal')`.
- with `agent.permission` set, a click on its option calls `answerAgentPermission(tab, optionId)`.
- with `isDesktop` mocked true, the + opens a menu with Claude, Codex, OpenCode, Terminal, Starquix AI.

**Step 7: Run**

Run: `cd app && npx vitest run src/components/Footer && npx tsc --noEmit -p .`
Expected: Footer tests = baseline + new ones, same failing names as baseline; tsc clean.

**Step 8: Commit**

```bash
git add app/src/components/Footer/Footer.tsx app/src/components/Footer/Footer.failure.test.tsx app/src/components/Footer/Footer.agentTabs.test.tsx
git commit -m "Footer: Claude, Codex, OpenCode, terminals and Starquix AI as tabs of the AI tab"
```

---

### Task 19: Package without the bundled agent binaries

**Files:**
- Modify: `desktop/package.json` (`build.files`)

**Step 1: Measure before**

Run: `cd desktop && du -sh node_modules/@anthropic-ai/claude-agent-sdk-* node_modules/@openai/codex-* 2>/dev/null`
Expected: one platform package each, likely 100+ MB. Record.

**Step 2: Exclude them**

In `build.files` (today `["package.json", "src/**"]`) add:
`"!node_modules/@anthropic-ai/claude-agent-sdk-*{,/**}"`, `"!node_modules/@openai/codex-*{,/**}"`.
One-line comment in the plan log: Starquix runs the user's installed `claude` / `codex` (`CLAUDE_CODE_EXECUTABLE`,
`CODEX_PATH`); a bundled copy would be a second, unsigned-in agent.

**Step 3: Build a directory package and check**

Run: `cd desktop && npx electron-builder --dir`, then
`find release -path '*claude-agent-sdk-*' -o -path '*@openai/codex-*' | head` (expect nothing) and
`find release -path '*claude-agent-acp/dist/index.js'` (expect one hit). Record the app size before and after.

**Step 4: Packaged smoke**

Run the packaged app, open a project, + → Claude, send "Reply ok". Expected: a reply. This proves the adapter runs
with its bundled binary removed.

**Step 5: Commit**

```bash
git add desktop/package.json
git commit -m "Desktop package: leave out the claude and codex binaries the adapters bundle"
```

---

### Task 20: End-to-end with the fake agent

**Files:**
- Create: `desktop/e2e/agent-tabs.spec.mjs`
- Modify: `desktop/e2e/terminal.spec.mjs` (the Terminal segment is gone)

**Step 1: Update terminal.spec.mjs**

Replace `page.getByTitle('Terminal', { exact: true }).click()` with: click the AI segment, click `New chat` (+), then
the `Terminal` menu item. The rest of the spec stays.

**Step 2: Write agent-tabs.spec.mjs**

Model it on `terminal.spec.mjs` (same `launch`, `shellEnv`, `importFixture`, teardown). Launch with
`SQ_AGENT_FAKE=<abs path to desktop/test/fixtures/fake-acp-agent.mjs>`. Steps:
1. AI segment → + → Claude. Expect the chat (placeholder "Ask Claude…").
2. Type `hello` + Enter. Expect text `echo: hello` in the chat.
3. Click the `Terminal` pill. Expect `terminal-view` showing `resume fake-1`.
4. Click `Chat`. Expect `earlier answer` (the fake's `session/load` replay).
5. Close the app, relaunch with the same home. Open the project. Expect the Claude tab back, showing `earlier answer`.

**Step 3: Run**

Run: `cd desktop && npx playwright test e2e/agent-tabs.spec.mjs e2e/terminal.spec.mjs`
Expected: 2 passed. Run agent-tabs 3 times: a flake is a bug.

**Step 4: Commit**

```bash
git add desktop/e2e/agent-tabs.spec.mjs desktop/e2e/terminal.spec.mjs
git commit -m "e2e: agent tabs with a fake agent; the terminal now opens from the AI tab"
```

---

### Task 21: The owner's check on a real Mac

CI cannot sign in to an agent. The owner runs this in the dev app (`npm run dev` + desktop) on their Mac:

1. + → Claude: "List the pages of this site." Expect streamed text and tool rows.
2. Ask for an edit ("Make the home title red"). Expect an approval card if Claude's permission mode asks; Allow; the
   canvas updates (watcher).
3. Select an element on the canvas, ask "Make this bigger". Expect the chip in the prompt box and the right element changed.
4. Terminal pill → the same conversation in `claude`. Type one message, then Chat: the new turn is in the chat.
5. Same for Codex and OpenCode.
6. Quit, reopen the project: the tabs come back, each chat replays.
7. Click each "How to install" link (temporarily rename the program on PATH, or check the URLs by hand).
8. `desktop/scripts/acp-smoke.mjs` once more per agent with the packaged app's adapters.

Record results in the log. Anything off → systematic-debugging, not a patch.

---

### Task 22: Final gate

Run Task 0's four commands. Report against the baseline: "desktop N→M passing, failing {…}→{…}; app N→M; tsc clean".
Then `@superpowers:requesting-code-review` on the branch diff, and hand the owner the list of commits (not pushed).

---

## Log

| Task | Date | Result |
|---|---|---|
| 0 | 2026-12-13 | HEAD 002fc93. desktop: 511 passed, 29 failed, 5 skipped, 2 errors; all 29 in astro-compat (4), astro-upgrade (file), component-view (4), deps (2), new-collection (2), post-view (1), site-build (4), site-check (1), supervisor (10): they need `desktop/runtime-deps` (`npm run deps`), absent in a fresh worktree. After `npm run deps` (Task 9 run): 574 passed, 0 failed. app (after `npm ci --prefix preview-template`, which Task 0 lacked): 10956 passed, 0 failed, 33 todo. tsc: clean. |
| 3 | 2026-12-13 | Q1: yes, both adapters run on Electron 44's Node (claude-agent-acp 0.117.1, codex-acp 2.14.1). Q2: claude lists `starquix`; codex called `starquix_status` → CONNECTED; opencode accepted the `mcpServers` entry but answered nothing (below). Q3: claude and codex: no fork. A turn typed through the CLI (`claude -p --resume`, `codex exec resume`) replays after `session/load`. opencode untested. Q4: signed-out claude: `session/new` succeeds, the first `session/prompt` fails `-32000 Authentication required`. Q5: yes, `require.resolve('<adapter>/package.json')` works for both. Neither agent sent `session/request_permission`: claude ran in mode `auto`, codex in its default approval mode. On this Mac, codex's default model `gpt-6-astra` fails on a ChatGPT Free plan (the CLI fails the same way), so the run used `MODEL=gpt-6-luna[low]`. opencode has 0 credentials. Its default `ollama/deepseek-r1:7b` cannot call tools, and its free models hang in the CLI too. Finding: codex and opencode end a failed turn with `end_turn` and no text. Codex writes the error to stderr; opencode writes it nowhere. So a turn that ends with no reply must say so, with the stderr tail when there is one (Tasks 6 and 17). |
| 19 | 2026-12-13 | Starquix runs the user's installed `claude` / `codex` (`CLAUDE_CODE_EXECUTABLE`, `CODEX_PATH`); a bundled copy would be a second, signed-out agent, so `build.files` leaves out `claude-agent-sdk-darwin-arm64` (304 MB) and `codex-darwin-arm64` (373 MB). `electron-builder --dir --mac --arm64` (unsigned, no editor build): Starquix.app 1.3 GB before, 633 MB after. `claude-agent-acp/dist/index.js` is in the package. An unsigned build is killed on launch (exit 137) because the fuses step breaks Electron's ad-hoc signature; `codesign --force --deep --sign -` fixed the throwaway build. Packaged smoke (`acp-smoke.mjs` copied into the package, run with the packaged binary): claude via `~/.local/bin/claude` and codex (`MODEL=gpt-6-luna[low]`) each created `hello.txt` and ended `end_turn`. Codex answered "MCP servers: none available" this run (it found `starquix` in Task 3); not investigated here, Task 21 step 8 rechecks it. The GUI path (+ → Claude in the packaged app) is left to Task 21: the editor build was not part of this package. |
| 21 | | |
