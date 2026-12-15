// Web demo host (DESIGN.md): copied into the public tree at desktop/src/ by the Dockerfile; main.mjs without Electron, run in a per-visitor container.
// Same sessions, lease checks and route allowlist; no terminal, git, MCP or sign-ins (security #2–#4). Only the Worker
// reaches it: POST /api/call {name, args} and GET /api/events (SSE). Binary values travel as {"$b64": "..."}.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProjects } from './projects.mjs';
import { createInstance } from './supervisor.mjs';
import { createSessions, requestPath, responseBytes } from './ipc.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const resources = path.resolve(here, '../..');
const projectsRoot = process.env.SQ_PROJECTS_ROOT ?? '/home/sq/projects';
const depsDir = process.env.SQ_RUNTIME_DEPS ?? path.resolve(here, '../runtime-deps/node_modules');
// http://127.0.0.1:<port> → the preview host the Worker routes back here, from its PREVIEW_HOST: e.g.
// https://{port}-<cid>.starquixusercontent.app or https://{port}-<cid>-preview.starquix.app. The Worker sets it on every
// request (x-sq-preview-url); one container serves one visitor, so the latest value is the only one.
let previewUrl = 'http://127.0.0.1:{port}';
const PREVIEW_TEMPLATE = /^https?:\/\/\{port\}-[a-f0-9]{32}[\w-]*\.[\w.-]+(:\d+)?$/;
const publicUrl = url => url?.replace(/^http:\/\/127\.0\.0\.1:(\d+)$/, (_, port) => previewUrl.replace('{port}', port)) ?? url;

export const encode = v => v instanceof Uint8Array || v instanceof ArrayBuffer ? { $b64: Buffer.from(v instanceof ArrayBuffer ? new Uint8Array(v) : v).toString('base64') }
  : Array.isArray(v) ? v.map(encode) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)])) : v;
export const decode = v => v && typeof v === 'object' && typeof v.$b64 === 'string' && Object.keys(v).length === 1 ? new Uint8Array(Buffer.from(v.$b64, 'base64'))
  : Array.isArray(v) ? v.map(decode) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)])) : v;

const bootId = crypto.randomUUID(); const PING_MS = 5_000;
const streams = new Set();
const emit = (channel, ...args) => { const line = `data: ${JSON.stringify(encode({ channel, args }))}\n\n`; for (const res of streams) res.write(line); };
const projects = createProjects(projectsRoot);
const sessions = createSessions({ projects,
  spawn: options => createInstance({ ...options, templateDir: path.join(resources, 'preview-template'), depsDir, spares: false }),
  emit: state => emit('state', { ...state, url: publicUrl(state.url) }) });

// Owner liveness. Desktop learns that an editor document left from Electron (navigation, crash) and releases its leases
// (ipc.mjs releaseAll). Here the only such signal is the event stream closing, and it does not reach us through the
// Worker, which holds the connection. Without more, a reload finds its project "still owned" by the page it replaced.
//  - The editor sends `release` from pagehide (sendBeacon): a normal reload or tab close frees its leases at once.
//  - Fallback: an owner proves it is alive with every call naming its lease and a `touch` every 5 s. One silent for
//    ABANDON_MS is gone (crashed, or its beacon was lost): a start of that project waits that out, then releases it.
// Released, not stopped: the next document adopts the running Astro within ipc.mjs's grace (30 s), as on desktop.
// A live owner still refuses a second tab on the same project ("Project still owned", DESIGN.md failure modes).
const ABANDON_MS = 15_000;
const owners = new Map(); // project id → { lease, at } of its current owner's last sign of life
const touch = (id, lease) => { const o = owners.get(id); if (typeof lease === 'string' && (!o || o.lease === lease)) owners.set(id, { lease, at: Date.now() }); };
/** ipc.mjs sessions.release, plus forgetting the owner. A stale lease releases nothing. */
function release(id, lease) {
  if (owners.get(id)?.lease === lease) owners.delete(id);
  void sessions.release(id, lease);
}
const LEASED = new Set(['snapshot', 'status', 'fetch', 'abort']); // calls whose first two args are (id, lease)

// One open project per container (DESIGN.md Cost: on `basic`, 1 GiB, one realistic project peaks at ~490 MiB, two at
// ~910). One tab already switches projects by stopping the old one first; this covers two tabs on different projects.
const started = new Map(); // project id → the lease it was last started with (its session may be released since)
const ONE_PROJECT = 'The demo opens one project at a time. Close the other one (another tab?) first.';
async function makeRoom(id) {
  for (const [other, lease] of started) {
    if (other === id) continue;
    const o = owners.get(other);
    const held = () => { try { sessions.get(other, o.lease); return true; } catch { return false; } };
    if (o && Date.now() - o.at <= ABANDON_MS && held()) throw new Error(ONE_PROJECT);
    // Gone (released, or silent past ABANDON_MS): stop it now rather than at the end of its grace, for the memory.
    started.delete(other); owners.delete(other);
    await sessions.stop(other, `released-${lease}`); await sessions.stop(other, lease); // whichever it holds; else a no-op
  }
}

// shortcut: copied from main.mjs's fetch handler; extract one shared helper into ipc.mjs once web-host leaves the spike.
const HEADERS = ['accept', 'content-type', 'cache-control', 'x-sq-mutation-session', 'x-sq-mutation-id'];
const handlers = {
  exists: id => projects.exists(id),
  async start(id, lease, seed) {
    await makeRoom(id);
    // Owned by another lease: alive (a second tab) or gone (the page this one replaced, its beacon lost)? Wait for the
    // owner's next sign of life, at most ABANDON_MS after its last: a touch means alive, and sessions.start below refuses
    // ("Project still owned", within ~TOUCH 5 s); silence means gone, so release it and this start adopts its Astro.
    const o = owners.get(id);
    // Its session may already be gone another way (the stream close's releaseAll, a stop): nothing to wait for.
    const held = () => { try { sessions.get(id, o.lease); return true; } catch { return false; } };
    if (o && o.lease !== lease && !held()) owners.delete(id);
    else if (o && o.lease !== lease) {
      const unchanged = () => { const n = owners.get(id); return held() && n?.lease === o.lease && n.at === o.at; };
      while (unchanged() && Date.now() - o.at <= ABANDON_MS) await new Promise(resolve => setTimeout(resolve, 250));
      if (unchanged()) release(id, o.lease);
    }
    touch(id, lease); // a slow first boot (seed, Astro) must not look abandoned
    started.set(id, lease); // before the await: a second project's start meanwhile must see this one
    try { const r = await sessions.start(id, lease, seed); owners.set(id, { lease, at: Date.now() }); return { ...r, url: publicUrl(r.url) }; }
    catch (error) {
      if (owners.get(id)?.lease === lease) owners.delete(id);
      if (started.get(id) === lease) started.delete(id);
      throw error;
    }
  },
  stop: (id, lease) => {
    if (owners.get(id)?.lease === lease) owners.delete(id);
    if (started.get(id) === lease) started.delete(id);
    return sessions.stop(id, lease);
  },
  touch: leases => { for (const [id, lease] of Array.isArray(leases) ? leases : []) touch(id, lease); },
  release: leases => { for (const [id, lease] of Array.isArray(leases) ? leases : []) release(id, lease); },
  snapshot: async (id, lease) => { const owner = sessions.get(id, lease); await owner.ready; return projects.snapshot(id); },
  status: (id, lease) => sessions.get(id, lease).instance?.state() ?? { phase: 'starting' },
  abort: (id, lease, requestId) => { sessions.get(id, lease).requests.get(requestId)?.abort(); },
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

const MAX_BODY = 40 * 1024 * 1024; // a 25 MB fetch body or a project seed, base64-inflated
async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) throw new Error('Request too large'); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const server = http.createServer(async (req, res) => {
  const hinted = req.headers['x-sq-preview-url'];
  if (typeof hinted === 'string' && PREVIEW_TEMPLATE.test(hinted)) previewUrl = hinted;
  if (req.method === 'GET' && req.url === '/api/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    // `hello` names this container's boot: a different id after a reconnect means a fresh container (slept, time cap, OOM),
    // so every lease the editor holds is gone. `ping` lets the editor see a stream that stays open with nothing behind it
    // (the Worker and proxies can hold the connection after the container dies). app/src/services/webDesktop.ts.
    const send = (channel, ...args) => res.write(`data: ${JSON.stringify({ channel, args })}\n\n`);
    send('hello', bootId); streams.add(res);
    const ping = setInterval(() => send('ping'), PING_MS);
    // The editor document went away: its leases die, instances wait for the next document (ipc.mjs releaseAll).
    req.on('close', () => { clearInterval(ping); streams.delete(res); if (!streams.size) void sessions.releaseAll(); });
    return;
  }
  if (req.method === 'GET' && req.url === '/api/health') { res.writeHead(200).end('ok'); return; }
  // The Worker answers /api/session itself (sessions, Turnstile, the time cap) and never forwards it here. Reaching
  // web-host directly (dev-local.sh, no Worker) there is no session to begin: always active, no cap.
  if (req.method === 'GET' && req.url === '/api/session') {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ active: true, endsAt: null, minutes: 0, turnstileSiteKey: '' }));
    return;
  }
  // The Worker serves /api/tour and /api/sample from the editor's assets. dev-local.sh (no Worker) points SQ_TOUR_FILE
  // and SQ_SAMPLE_FILE at fresh packs; the image never sets them, so a container answers 404.
  if (req.method === 'GET' && (req.url === '/api/tour' || req.url === '/api/sample')) {
    const file = process.env[req.url === '/api/tour' ? 'SQ_TOUR_FILE' : 'SQ_SAMPLE_FILE'];
    if (!file) { res.writeHead(404).end(); return; }
    // Read first: a missing file (a pack still building) must answer 404, not write headers twice and crash.
    let body; try { body = await readFile(file); } catch { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(body);
    return;
  }
  // The tour's and sample's static snapshots (scripts/build-tour-snapshot.mjs): the Worker serves them from the editor's
  // assets; dev-local.sh sets SQ_TOUR_SNAPSHOT_DIR and SQ_SAMPLE_SNAPSHOT_DIR, the image never does (404). Optional:
  // remove with the script.
  const snap = req.method === 'GET' && /^\/api\/(tour|sample)-snapshot\//.exec(req.url);
  if (snap) {
    const root = process.env[snap[1] === 'tour' ? 'SQ_TOUR_SNAPSHOT_DIR' : 'SQ_SAMPLE_SNAPSHOT_DIR'];
    const rel = decodeURIComponent(req.url.slice(snap[0].length).split(/[?#]/)[0]);
    const file = root && path.resolve(root, rel.endsWith('/') || !rel ? `${rel}index.html` : rel);
    if (!file || !file.startsWith(path.resolve(root) + path.sep)) { res.writeHead(404).end(); return; }
    const type = { html: 'text/html', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', webp: 'image/webp',
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', js: 'text/javascript' }[path.extname(file).slice(1)];
    let body; try { body = await readFile(file); } catch { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': type ?? 'application/octet-stream' }).end(body);
    return;
  }
  if (req.method !== 'POST' || req.url !== '/api/call') { res.writeHead(404).end(); return; }
  try {
    const { name, args } = await readJson(req);
    if (!Object.hasOwn(handlers, name) || !Array.isArray(args)) throw new Error('Unknown call');
    if (LEASED.has(name)) touch(args[0], args[1]);
    const result = await handlers[name](...decode(args));
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result: encode(result ?? null) }));
  } catch (error) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, error: String(error?.message ?? error) }));
  }
});
const port = Number(process.env.PORT ?? 8080);
server.listen(port, process.env.SQ_WEB ? '0.0.0.0' : '127.0.0.1', () => console.log(`[web-host] :${port}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void sessions.closeAll().finally(() => process.exit(0)); });
