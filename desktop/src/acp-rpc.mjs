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
      // Split only the new text: re-splitting the carry would rescan a long line once per chunk.
      const lines = text.split('\n'); lines[0] = carry + lines[0]; carry = lines.pop();
      for (const raw of lines) {
        let message; try { message = JSON.parse(raw); } catch { continue; } // some agents log to stdout
        if (message && typeof message === 'object') receive(message);
      }
    },
    /** The agent is gone: every waiting request fails with `error`. */
    close(error) { for (const p of pending.values()) p.reject(error); pending.clear(); },
  };
}
