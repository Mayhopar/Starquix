// A stand-in ACP agent for agent-chat.test.mjs and e2e/agent-tabs.spec.mjs: no model, no login.
// FAKE_ACP_MODE: ok (echoes) | auth (signed out) | crash (dies on a prompt) | ask (asks permission first)
// | silent (ends the turn with no reply, the error on stderr only: what codex does when its model is not on the plan).
// FAKE_ACP_LOG: a file that gets every line the client sent.
// session/load of 'gone' answers -32002 (Claude Code before a session's first prompt); 'broken' answers -32603.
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
      if (params.sessionId === 'gone') return send({ id, error: { code: -32002, message: 'Resource not found' } });
      if (params.sessionId === 'broken') return send({ id, error: { code: -32603, message: 'Internal error' } });
      update(params.sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'earlier question' } });
      say(params.sessionId, 'earlier answer');
      return send({ id, result: {} });
    case 'session/cancel':
      return undefined;
    case 'session/prompt': {
      if (mode === 'crash') { process.stderr.write('fake agent crashed\n'); process.exit(3); }
      if (mode === 'silent') { process.stderr.write('model not supported\n'); return send({ id, result: { stopReason: 'end_turn' } }); }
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
