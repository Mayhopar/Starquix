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
