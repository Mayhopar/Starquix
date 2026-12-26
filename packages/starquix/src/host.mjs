// The `starquix` host: desktop main without Electron, for one repo, on loopback. Same wire as the web demo's
// web-host.mjs (desktop/src), which app/src/services/webDesktop.ts speaks:
//   POST /api/call {name, args} → {ok, result} | {ok: false, error}    GET /api/events (SSE: hello, ping, state, disk-changed)
//   GET /api/session → always active (no Worker, no Turnstile)         GET /api/repo → {id, name}: the project to open
//   GET /api/repo/files → its files ({"$b64"} values), the editor's first run in a browser
// It also serves the prebuilt editor (editor/), and nothing answers without the run's token: the opened URL carries
// it once (?sq_token=), then an HttpOnly cookie. Host and Origin are checked too (DNS rebinding, other sites).
import http from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createSessions, requestPath, responseBytes } from '../../../desktop/src/ipc.mjs';
import { createInstance } from '../../../desktop/src/supervisor.mjs';
import { createWatchers } from '../../../desktop/src/watch.mjs';

// shortcut: copied from web-host.mjs (its module starts a server on import); moves to @starquix/core with it.
export const encode = v => v instanceof Uint8Array || v instanceof ArrayBuffer ? { $b64: Buffer.from(v instanceof ArrayBuffer ? new Uint8Array(v) : v).toString('base64') }
  : Array.isArray(v) ? v.map(encode) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)])) : v;
export const decode = v => v && typeof v === 'object' && typeof v.$b64 === 'string' && Object.keys(v).length === 1 ? new Uint8Array(Buffer.from(v.$b64, 'base64'))
  : Array.isArray(v) ? v.map(decode) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)])) : v;

const HEADERS = ['accept', 'content-type', 'cache-control', 'x-sq-mutation-session', 'x-sq-mutation-id'];
const MAX_BODY = 40 * 1024 * 1024; // a 25 MB fetch body, base64-inflated
const PING_MS = 5_000;
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', wasm: 'application/wasm', mp4: 'video/mp4', txt: 'text/plain; charset=utf-8' };

const cookieOf = (req, name) => (req.headers.cookie ?? '').split(';').map(s => s.trim().split('='))
  .find(([k]) => k === name)?.[1];
// Byte lengths, not string lengths: timingSafeEqual throws on unequal buffers, and a non-ASCII token of the right
// character count would otherwise reject the request handler and end the process.
const same = (a, b) => { if (typeof a !== 'string') return false; const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/**
 * project: createRepoProject(dir). Resolves once listening: { url (with the token), origin, close() }.
 * port 0 picks a free one.
 */
export async function createHost({ project, templateDir, editorDir, port = 0, token = randomBytes(24).toString('hex') }) {
  const bootId = randomUUID();
  const streams = new Set();
  const emit = (channel, ...args) => { const line = `data: ${JSON.stringify(encode({ channel, args }))}\n\n`; for (const res of streams) res.write(line); };
  // Outside edits (their IDE, an agent, git checkout) reach the open editor live, as on desktop (watch.mjs).
  const watchers = createWatchers({ read: (id, rels) => project.read(id, rels), emit });
  const sessions = createSessions({ projects: project,
    spawn: options => createInstance({ ...options, templateDir, depsDir: path.join(project.dir, 'node_modules'), spares: false, repo: true }),
    emit: state => emit('state', state),
    onOpen: id => watchers.keep(id, project.dir), onClose: id => watchers.release(id) });

  const handlers = {
    exists: id => project.exists(id),
    start: (id, lease, seed) => sessions.start(id, lease, seed),
    stop: (id, lease) => sessions.stop(id, lease),
    touch: () => {}, // one local user: liveness is the event stream (releaseAll when the last one closes)
    release: leases => { for (const [id, lease] of Array.isArray(leases) ? leases : []) void sessions.release(id, lease); },
    snapshot: async (id, lease) => { const owner = sessions.get(id, lease); await owner.ready; return project.snapshot(id); },
    status: (id, lease) => sessions.get(id, lease).instance?.state() ?? { phase: 'starting' },
    abort: (id, lease, requestId) => { sessions.get(id, lease).requests.get(requestId)?.abort(); },
    // shortcut: web-host.mjs's fetch handler, the same allowlists; one shared helper once both live in core.
    async fetch(id, lease, requestId, kind, route, init) {
      const owner = sessions.get(id, lease);
      if (typeof requestId !== 'string' || owner.requests.has(requestId)) throw new Error('Invalid request id');
      const method = init?.method ?? 'GET'; const safeRoute = requestPath(kind, route, method);
      if (init?.body && (!(init.body instanceof Uint8Array) || init.body.byteLength > 25 * 1024 * 1024)) throw new Error('Request too large');
      const headers = new Headers(init?.headers);
      for (const key of headers.keys()) if (!HEADERS.includes(key)) throw new Error(`Unapproved header: ${key}`);
      const cancel = new AbortController(); owner.requests.set(requestId, cancel);
      try {
        await owner.ready;
        sessions.get(id, lease);
        const response = await owner.instance.request(safeRoute, { method, headers, body: init?.body,
          signal: AbortSignal.any([cancel.signal, owner.controller.signal]) });
        return { status: response.status, statusText: response.statusText, headers: [...response.headers], body: await responseBytes(response) };
      } finally { owner.requests.delete(requestId); cancel.abort(); }
    },
  };

  async function readJson(req) {
    let size = 0; const chunks = [];
    for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) throw new Error('Request too large'); chunks.push(chunk); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }

  async function serveEditor(pathname, res) {
    const rel = decodeURIComponent(pathname).replace(/^\/+/, '');
    let file = path.resolve(editorDir, rel || 'index.html');
    if (file !== editorDir && !file.startsWith(editorDir + path.sep)) { res.writeHead(404).end(); return; }
    // The editor is a SPA: a route (/editor/<id>) is index.html; a missing asset is a 404.
    if (!path.extname(file)) file = path.join(editorDir, 'index.html');
    try {
      const body = await readFile(file);
      const type = TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream';
      res.writeHead(200, { 'content-type': type, 'cache-control': /\/assets\//.test(file) ? 'public, max-age=31536000, immutable' : 'no-store' }).end(body);
    } catch { res.writeHead(404).end(); }
  }

  let origin = '';
  const cookie = () => `sq_token_${new URL(origin).port}`;
  // Nothing a request carries may end the process: a malformed address (`//`, `/%`) throws in new URL or
  // decodeURIComponent, and an unhandled rejection here would stop the host for every tab.
  const server = http.createServer((req, res) => {
    handle(req, res).catch(error => {
      if (!res.headersSent) res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end('Bad request');
      else res.end();
      if (!(error instanceof URIError || error?.code === 'ERR_INVALID_URL')) console.error('[starquix] request failed:', error);
    });
  });
  async function handle(req, res) {
    // DNS rebinding: only our own loopback names reach the host.
    const host = req.headers.host ?? '';
    if (host !== new URL(origin).host && host !== `localhost:${new URL(origin).port}`) { res.writeHead(403).end('Forbidden host'); return; }
    // Another site's page in the same browser: no cross-origin call is ever ours.
    const from = req.headers.origin;
    if (from && from !== origin && from !== `http://${host}`) { res.writeHead(403).end('Forbidden origin'); return; }
    const url = new URL(req.url, `http://${host}`);
    // The printed link: trade the token for the cookie, then drop it from the address bar.
    if (url.searchParams.has('sq_token')) {
      if (!same(url.searchParams.get('sq_token'), token)) { res.writeHead(403).end('Wrong token: open the link starquix printed.'); return; }
      url.searchParams.delete('sq_token');
      res.writeHead(302, { location: url.pathname + url.search,
        'set-cookie': `${cookie()}=${token}; HttpOnly; SameSite=Strict; Path=/` }).end();
      return;
    }
    if (!same(cookieOf(req, cookie()), token)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('Open the link that `starquix` printed in your terminal.');
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      const send = (channel, ...args) => res.write(`data: ${JSON.stringify({ channel, args })}\n\n`);
      send('hello', bootId); streams.add(res);
      const ping = setInterval(() => send('ping'), PING_MS);
      // The last editor tab went away: its leases die, the instance waits for the next document (ipc.mjs releaseAll).
      req.on('close', () => { clearInterval(ping); streams.delete(res); if (!streams.size) void sessions.releaseAll(); });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/session') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ active: true, endsAt: null, minutes: 0, turnstileSiteKey: '' }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/repo') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: project.id, name: project.name }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/call') {
      try {
        const { name, args } = await readJson(req);
        if (!Object.hasOwn(handlers, name) || !Array.isArray(args)) throw new Error('Unknown call');
        const result = await handlers[name](...decode(args));
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result: encode(result ?? null) }));
      } catch (error) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, error: String(error?.message ?? error) }));
      }
      return;
    }
    // The repo's files for the editor's first run in a browser (app/src/services/repoMode.ts), before any lease.
    if (req.method === 'GET' && url.pathname === '/api/repo/files') {
      let files;
      try { files = await project.snapshot(project.id); } catch (error) {
        if (error?.code !== 'SQ_TOO_LARGE') throw error;
        res.writeHead(413, { 'content-type': 'text/plain; charset=utf-8' }).end(error.message); return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(encode(files)));
      return;
    }
    if (url.pathname.startsWith('/api/')) { res.writeHead(404).end(); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    await serveEditor(url.pathname, res);
  }

  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  // Inherited by the Astro child: the only origin its CORS policy admits (desktop/src/wrapper.mjs).
  process.env.SQ_EDITOR_ORIGIN = origin;
  return {
    origin, token, url: `${origin}/?sq_token=${token}`,
    async close() {
      for (const res of streams) res.end();
      watchers.closeAll(); await sessions.closeAll();
      await new Promise(resolve => server.close(resolve));
    },
  };
}
