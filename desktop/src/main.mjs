// Electron main: owns project dirs and Astro children; the editor renderer gets
// a scoped preload API, never Node, never an instance secret.
import { app, BrowserWindow, ipcMain, Menu, nativeImage, net, powerMonitor, protocol, safeStorage, session, shell, Tray, WebContentsView } from 'electron';
import fsp from 'node:fs/promises';
import gitHttp from 'isomorphic-git/http/node';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { editorResponse, originOf, resolveEditor, strays } from './editor.mjs';
import { freePath } from './downloads.mjs';
import { probeInvisible, probeWindowOptions } from './probe-mode.mjs';
import { createProjects, projectDirFor } from './projects.mjs';
import { createAuth } from './git/auth.mjs';
import { createGithub } from './git/github.mjs';
import { createPages } from './git/pages.mjs';
import { createCloudflare } from './cloudflare.mjs';
import { createAgent } from './agent.mjs';
import { buildSite, checkSite } from './site-build.mjs';
import { ACCOUNT_OPS, createGitContext, runGitOp } from './git/ops.mjs';
import { createInstance, prepareSpare, closeSpare } from './supervisor.mjs';
import { createSessions, validateSender, requestPath, responseBytes } from './ipc.mjs';
import { createQuitFlush, ignoreVetoWhileLeaving } from './quit-flush.mjs';
import { createMcpHost } from './agents.mjs';
import { createTerminals, shellSpec } from './terminal.mjs';
import { createWatchers } from './watch.mjs';
import { createTabs } from './tabs.mjs';
import { installCrashLog } from './crash-log.mjs';
import { createUpdateCheck, feedUrl } from './update-check.mjs';
import { startCatchUp } from './schedule-loop.mjs';
import { HIDDEN_ARG, keepRunning, launchHidden } from './login-item.mjs';
import { createWpCapture } from './wp-import/capture.mjs';
import { httpUrl, urlList, fontSources, captureOptions, widthList, byteBudget } from './wp-import/validate.mjs';
import { execFile, spawn as spawnChild } from 'node:child_process';
import { ADAPTERS, ID, agentSpec, createAgentChats, resumeCommand } from './agent-chat.mjs';
import { adapterScript, findProgram, loginPath } from './agent-path.mjs';
import { readTabs, writeTabs } from './ai-tabs.mjs';
import { createRequire } from 'node:module';
import os from 'node:os';
const here = path.dirname(fileURLToPath(import.meta.url));
if (probeInvisible(process.env) && process.platform === 'darwin') app.setActivationPolicy('accessory');
if (process.env.SQ_USER_DATA) app.setPath('userData', path.resolve(process.env.SQ_USER_DATA));
// Uncaught main-process exceptions → <userData>/logs/main.log, never Electron's modal dialog (crash-log.mjs).
// Node's default 10 frames cut off what triggered the 2026-11-09 one; keep enough to see the trigger.
Error.stackTraceLimit = 50;
installCrashLog(path.join(app.getPath('userData'), 'logs', 'main.log'));
// Cloudflare ledger 12: Google refuses sign-in in "embedded" browsers by user agent; popups only get the app-wide fallback.
app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|Starquix[\w-]*)\/\S+/gi, '');
process.env.SQ_COMPILE_CACHE ??= path.join(app.getPath('userData'), 'compile-cache'); // inherited by every Astro child
// Packaged: the bundled editor build on starquix://app. Unpacked (npm start, e2e):
// the dev editor on a loopback port — :3061 by default, SQ_EDITOR_URL picks another so parallel sessions don't share one.
const resources = app.isPackaged ? process.resourcesPath : path.resolve(here, '../..');
const { editorUrl, editorOrigin } = resolveEditor({ isPackaged: app.isPackaged, env: process.env });
process.env.SQ_EDITOR_ORIGIN = editorOrigin; // inherited by every Astro child: its only CORS origin (wrapper.mjs)
if (app.isPackaged) protocol.registerSchemesAsPrivileged([{ scheme: 'starquix',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
const projectsRoot = process.env.SQ_PROJECTS_ROOT ?? path.join(app.getPath('home'), 'Starquix');
const projects = createProjects(projectsRoot);
let win; let allowQuit = false; let quitting = false;
let tabs = null; // tabs.mjs: the open project tabs, made with the window below
/** Home (the window's own page) and every project tab's page. */
const pages = () => (win && !win.isDestroyed() ? [win.webContents, ...(tabs?.pages() ?? [])] : []);
const sendAll = (channel, ...args) => { for (const c of pages()) if (!c.isDestroyed()) c.send(channel, ...args); };
/** The page that started each project's session (`start`): its reload, navigation or crash releases them. */
const owners = new Map();
/** An event about project `id` goes to that project's page only (its tab). */
const sendTo = (id, channel, ...args) => { const c = tabs?.page(id) ?? owners.get(id); if (c && !c.isDestroyed()) c.send(channel, ...args); };
/** terminals / watchers emit(channel, id, …). */
const emitToProject = (channel, id, ...args) => sendTo(id, `sq:${channel}`, id, ...args);
const releasePage = contents => { for (const [id, page] of owners) if (page === contents) { owners.delete(id); sessions.releaseProject(id); } };
/** Every page: a new document or a crash releases the sessions it held (a reload adopts them within the grace);
 *  a crashed page reloads. Other pages keep running. */
function watchPage(contents) {
  contents.on('did-start-navigation', d => { if (d.isMainFrame && !d.isSameDocument) releasePage(contents); });
  contents.on('render-process-gone', () => { releasePage(contents); if (!quitting && !contents.isDestroyed()) contents.reload(); });
}
/** Navigation stays on the editor, in every frame (the canvas also on its loopback preview: editor.mjs `strays`); web
 *  links open in the system browser; editor pages (help) open in a plain window that never gets the preload. */
function guard(contents) {
  const openWeb = url => { if (/^https?:$/.test(new URL(url).protocol)) void shell.openExternal(url); };
  contents.setWindowOpenHandler(({ url }) => {
    if (originOf(url) === editorOrigin) {
      const help = new BrowserWindow({ width: 900, height: 800, webPreferences: { sandbox: true, contextIsolation: true } });
      guard(help.webContents); void help.loadURL(url);
    } else openWeb(url);
    return { action: 'deny' };
  });
  contents.on('will-frame-navigate', event => { if (strays(event, editorOrigin)) { event.preventDefault(); openWeb(event.url); } });
  contents.on('will-attach-webview', event => event.preventDefault());
}
const depsDir = process.env.SQ_RUNTIME_DEPS ?? (app.isPackaged ? path.join(resources, 'runtime-deps/node_modules')
  : path.resolve(here, '../runtime-deps/node_modules'));
// MCP-mode terminal (terminal.mjs). node-pty loads on first use: a broken native module only costs the terminal.
const require = createRequire(import.meta.url);
let shellHook = null; // agents.mjs hook files, written below; without them the shell still runs, unconnected
// The relay up before an agent starts: the editor pairs, which fills the catalogue an agent lists once at startup.
// Windows: Node never runs the .cmd launcher without a shell — run what an agent's MCP config runs.
const startRelay = () => (mcpHost.server
  ? execFile(mcpHost.server.command, [...mcpHost.server.args, 'tools'], { env: { ...process.env, ...mcpHost.server.env }, windowsHide: true }, () => {})
  : execFile(mcpHost.launcher, ['tools'], () => {}));
const terminals = createTerminals({
  spawnPty: (cwd, cols, rows) => { const s = shellSpec(process.env, shellHook); startRelay();
    return require('node-pty').spawn(s.file, s.args, { name: 'xterm-256color', cols, rows, cwd, env: s.env }); },
  emit: emitToProject,
});
// Agent multiplayer (2026-11-08): the open project is watched for outside edits whether or not its terminal is open.
const watchers = createWatchers({ read: (id, rels) => projects.read(id, rels),
  emit: emitToProject });
const sessions = createSessions({ projects,
  spawn: options => createInstance({ ...options, templateDir: path.join(resources, 'preview-template'), depsDir, spares: true }),
  emit: state => sendTo(state.id, 'sq:state', state),
  onOpen: id => { terminals.keep(id); agentChats.keep(id); watchers.keep(id, projectDirFor(projectsRoot, id)); },
  onClose: id => { terminals.release(id); agentChats.release(id); watchers.release(id); },
});
function handle(name, fn) {
  ipcMain.handle(`sq:${name}`, (event, ...args) => {
    validateSender(event, pages(), editorOrigin);
    if (!process.env.SQ_IPC_LOG) return fn.apply(event.sender, args); // `this` in fn: the calling page
    // SQ_IPC_LOG=1: one JSON line per call (scripts/profile.mjs aggregates them per step).
    const t0 = performance.now(); const r = fn.apply(event.sender, args);
    void Promise.resolve(r).catch(() => {}).finally(() => console.log('[sq-ipc]', JSON.stringify({ at: Date.now(), name,
      route: name === 'fetch' ? `${args[3]} ${String(args[4]).replace(/path=[^&]*&?/, '').replace(/[?&]$/, '')}` : '', ms: Math.round(performance.now() - t0) })));
    return r;
  });
}
// The relay CLI for coding agents ships inside the app (mcp/starquix-mcp.mjs,
// scripts/build-mcp.mjs) and runs on the app's own runtime (runAsNode fuse):
// no npm package, no Node install. Zero-code pairing (agents.mjs): the editor
// dials the relay identity in ~/.starquix-mcp/daemon.json. The connect prompt
// runs the launcher — the same command an agent's MCP config registers.
const mcpScript = app.isPackaged ? path.join(resources, 'mcp/starquix-mcp.mjs') : path.resolve(here, '../mcp/starquix-mcp.mjs');
const relayHome = process.env.STARQUIX_MCP_HOME || path.join(os.homedir(), '.starquix-mcp');
const mcpHost = createMcpHost({ relayHome,
  execPath: process.execPath, script: mcpScript });
let mcpCommand = `"${mcpHost.launcher}"`;
try { mcpHost.refreshLauncher(); } catch (error) {
  console.error('[mcp launcher]', error);
  mcpCommand = `ELECTRON_RUN_AS_NODE=1 "${process.execPath}" "${mcpScript}"`; // no launcher: the inline form still works for `sq`
}
try { shellHook = mcpHost.writeShellHook(); } catch (error) { console.error('[terminal hook]', error); }
// Agent tabs (agent-chat.mjs): the user's own claude / codex / opencode, found on their login PATH (read once).
const fakeAgent = !app.isPackaged && process.env.SQ_AGENT_FAKE; // e2e: desktop/test/fixtures/fake-acp-agent.mjs
let agentPath = null;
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
    return agentSpec(agent, { programs: { [agent]: program }, adapters: ADAPTERS[agent] ? { [agent]: await adapterScript(ADAPTERS[agent]) } : {},
      execPath: process.execPath, env: process.env, path: PATH });
  },
  emit: emitToProject, // an agent's events go to its project's tab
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
ipcMain.on('sq:mcp-command', event => {
  try { validateSender(event, pages(), editorOrigin); event.returnValue = mcpCommand; }
  catch { event.returnValue = null; }
});
// Windows: the relay as an agent's MCP config must run it (an .exe + env, agents.mjs); null elsewhere (the launcher is that).
ipcMain.on('sq:mcp-server', event => {
  try { validateSender(event, pages(), editorOrigin); event.returnValue = mcpHost.server; }
  catch { event.returnValue = null; }
});
handle('mcp-code', () => mcpHost.code());
handle('mcp-rotate', () => mcpHost.rotate());
mcpHost.watch(code => sendAll('sq:mcp-code', code));
// Update notifier, notify only (update-check.mjs): an in-memory session — no cookies, no disk cache, the system proxy.
const updates = createUpdateCheck({ fetch: (url, init) => session.fromPartition('sq-update-check').fetch(url, init),
  current: app.getVersion(), platform: process.platform, arch: process.arch, feed: feedUrl(process.env.SQ_UPDATE_FEED, app.isPackaged),
  emit: state => sendAll('sq:update', state) });
handle('update-state', () => updates.state());
// Open at login (scheduled posts): macOS and Windows only; the item starts the app hidden, in the menu bar.
handle('login-get', () => app.getLoginItemSettings({ args: [HIDDEN_ARG] }).openAtLogin);
handle('login-set', on => {
  if (typeof on !== 'boolean') throw new Error('Invalid setting');
  app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN_ARG] });
  return on;
});
handle('exists', id => projects.exists(id));
handle('start', function (id, lease, seed) { owners.set(id, this); return sessions.start(id, lease, seed); });
handle('stop', (id, lease) => sessions.stop(id, lease));
handle('snapshot', async (id, lease) => { const owner = sessions.get(id, lease); await owner.ready; return projects.snapshot(id); });
handle('status', (id, lease) => sessions.get(id, lease).instance?.state() ?? { phase: 'starting' });
// WordPress import (experiment, docs/plans/2026-11-24-wordpress-import-design.md).
// SQ_WP_MAX_PAGES: an import of a big site takes only its first N pages (trying the importer on a 500-page site).
const wp = createWpCapture({ maxPages: Number(process.env.SQ_WP_MAX_PAGES) || undefined });
handle('wp-discover', url => wp.discover(httpUrl(url)));
handle('wp-capture', (url, options) => wp.capture(httpUrl(url), captureOptions(options)));
handle('wp-compare', (live, copy, widths) => wp.compare(httpUrl(live), httpUrl(copy), widthList(widths)));
handle('wp-assets', (urls, maxBytes) => wp.assets(urlList(urls, 2000), byteBudget(maxBytes)));
handle('wp-fonts', sources => wp.fonts(fontSources(sources)));
handle('wp-json', url => wp.json(httpUrl(url)));
handle('wp-cancel', () => wp.cancel());
// Versions + GitHub (docs/plans/2026-10-07-git-versions-design.md) and Cloudflare: each sign-in lives in userData,
// encrypted by the OS keychain (safeStorage) — never plaintext.
const keychain = { decrypt: b => safeStorage.decryptString(b), encrypt: s => {
  if (!safeStorage.isEncryptionAvailable()) throw Object.assign(new Error('No OS keychain to store the sign-in'), { code: 'no-keychain' });
  return safeStorage.encryptString(s);
} };
const fileStore = name => {
  const file = () => path.join(app.getPath('userData'), name);
  return { read: () => fsp.readFile(file()).catch(() => null), write: b => fsp.writeFile(file(), b, { mode: 0o600 }),
    clear: () => fsp.rm(file(), { force: true }) };
};
const gitAuth = createAuth({ store: fileStore('github-token.bin'), crypto: keychain });
const github = createGithub({ token: () => gitAuth.token() });
// Cloudflare (docs/plans/2026-10-16-cloudflare-one-click-design.md C4): the sign-in window has its own signed-in session,
// never the editor's: https only, popups stay in it, never the preload (permissions and downloads are refused in whenReady).
const CLOUDFLARE_PARTITION = 'persist:cloudflare';
let signInWin = null;
const cloudflareWindows = {
  /** Resolves when the window closes; `onNavigate(url)` true = stop there and close. One window at a time. */
  open(url, { onNavigate } = {}) {
    if (signInWin) { signInWin.window.focus(); return signInWin.closed; }
    const w = new BrowserWindow({ width: 1100, height: 820, parent: win,
      webPreferences: { partition: CLOUDFLARE_PARTITION, sandbox: true, contextIsolation: true } });
    const guardSignIn = contents => {
      const stop = event => {
        if (onNavigate?.(event.url)) { event.preventDefault(); w.close(); } else if (!event.url.startsWith('https://')) event.preventDefault();
      };
      contents.on('will-navigate', stop); contents.on('will-redirect', stop);
      // Popup logins (Google, GitHub, Apple) may open blank first; their navigation is still https-only (guarded here).
      contents.setWindowOpenHandler(({ url: next }) => ({ action: next === 'about:blank' || next.startsWith('https://') ? 'allow' : 'deny' }));
      contents.on('did-create-window', child => guardSignIn(child.webContents));
      contents.on('will-attach-webview', event => event.preventDefault());
    };
    guardSignIn(w.webContents);
    const closed = new Promise(resolve => w.on('closed', () => { signInWin = null; resolve(); }));
    signInWin = { window: w, closed };
    void w.loadURL(url);
    return closed;
  },
  clear: () => session.fromPartition(CLOUDFLARE_PARTITION).clearStorageData(),
};
// e2e only (never packaged): a signed-in stub account against a local fake Cloudflare API, which also serves the hosts it
// deployed (`/__site/<host>/<path>`): "Live" checks the real uploaded bytes there too.
const cloudflareTestApi = !app.isPackaged && process.env.SQ_CLOUDFLARE_TEST_API;
let stubBlob = JSON.stringify({ access: 'e2e', refresh: 'e2e', expiresAt: Date.now() + 365 * 86_400_000,
  accounts: [{ id: 'e2e-account', name: 'E2E' }], account: 'e2e-account' });
const cloudflare = cloudflareTestApi
  ? createCloudflare({ api: cloudflareTestApi, clientId: 'e2e',
    fetch: (url, init) => { const u = new URL(url); return fetch(String(url).startsWith(cloudflareTestApi) ? url : `${cloudflareTestApi}/__site/${u.host}${u.pathname}`, init); },
    store: { read: async () => stubBlob, write: async v => { stubBlob = v; }, clear: async () => { stubBlob = null; } },
    crypto: { encrypt: s => s, decrypt: s => s }, windows: { open: async () => {}, clear: async () => {} } })
  : createCloudflare({ store: fileStore('cloudflare-token.bin'), crypto: keychain, windows: cloudflareWindows,
    sandbox: !app.isPackaged && process.env.SQ_CLOUDFLARE_SANDBOX === '1' }); // live check 6: the Registrar sandbox
// e2e only (never packaged): a signed-in stub whose "GitHub" is a local git http server.
const testRemote = !app.isPackaged && process.env.SQ_GIT_TEST_REMOTE;
const git = testRemote
  ? createGitContext({ http: gitHttp, cloudflare, build: buildSite, typeCheck: checkSite,
    auth: { token: async () => 'e2e', user: async () => ({ login: 'e2e', name: 'E2E', email: 'e2e@example.com', avatarUrl: '', id: 1 }),
      start: async () => { throw new Error('stub'); }, cancel() {}, signOut: async () => {} },
    github: { createRepo: async ({ name }) => ({ owner: 'e2e', repo: name, cloneUrl: `${testRemote}/${name}.git`, htmlUrl: '' }),
      deployStatus: async () => ({ state: 'none', url: null }),
      // Publish into (SQ_GIT_TEST_REPOS = the test server's repos, default branch main); the preview's REST tree is empty.
      repos: async () => (process.env.SQ_GIT_TEST_REPOS ?? '').split(',').filter(Boolean)
        .map(repo => ({ owner: 'e2e', repo, private: false, pushedAt: new Date().toISOString() })),
      repo: async (_owner, name) => ({ owner: 'e2e', repo: name, cloneUrl: `${testRemote}/${name}.git`, htmlUrl: '', defaultBranch: 'main',
        private: false, archived: false, push: true, size: 1, hasPages: false }),
      tree: async () => ({ truncated: false, entries: [] }), text: async () => null, deployedBy: async () => null } })
  : createGitContext({ auth: gitAuth, github, http: gitHttp, pages: createPages({ github }), cloudflare, build: buildSite, typeCheck: checkSite,
    agent: createAgent({ cloudflare, store: fileStore('agent.bin'), crypto: keychain, // the bot travels with the app (npm run agent)
      bundle: () => fsp.readFile(app.isPackaged ? path.join(resources, 'agent/worker.js') : path.resolve(here, '../agent/worker.js')) }) });
handle('git', (id, lease, op, args) => {
  sessions.get(id, lease); // only the editor document that owns the open project
  const run = () => runGitOp(git, projectDirFor(projectsRoot, id), op, args);
  return ACCOUNT_OPS.has(op) ? run() : projects.serial(id, run);
});
// Scheduled posts on Cloudflare: due posts go up on launch, hourly and after sleep, each in its project's op lane (never
// beside a Publish). Only folders with versions can have published to Cloudflare.
const catchUp = () => startCatchUp({
  list: async () => {
    const ids = (await fsp.readdir(projectsRoot, { withFileTypes: true }).catch(() => []))
      .filter(e => e.isDirectory() && /^[\w-]+$/.test(e.name)).map(e => e.name);
    return (await Promise.all(ids.map(id => fsp.access(path.join(projectsRoot, id, '.git')).then(() => id, () => null)))).filter(Boolean);
  },
  run: id => projects.serial(id, () => runGitOp(git, projectDirFor(projectsRoot, id), 'cloudflareCatchUp')),
  every: cb => setInterval(cb, 3_600_000), onResume: cb => powerMonitor.on('resume', cb) });
// The AI tab's terminals and agents: the lease proves the editor document owns the project; both start in its folder.
handle('terminal-attach', async (id, lease, termId, resume) => { const owner = sessions.get(id, lease); await owner.seeded;
  if (!ID.test(String(termId))) throw new Error('Invalid terminal id');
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
handle('abort', (id, lease, requestId) => { sessions.get(id, lease).requests.get(requestId)?.abort(); });
const HEADERS = ['accept', 'content-type', 'cache-control', 'x-sq-mutation-session', 'x-sq-mutation-id'];
handle('fetch', async (id, lease, requestId, kind, route, init) => {
  const owner = sessions.get(id, lease);
  if (typeof requestId !== 'string' || owner.requests.has(requestId)) throw new Error('Invalid request id');
  const method = init?.method ?? 'GET'; const safeRoute = requestPath(kind, route, method);
  if (init?.body && (!(init.body instanceof ArrayBuffer) || init.body.byteLength > 25 * 1024 * 1024)) throw new Error('Request too large');
  const headers = new Headers(init?.headers);
  for (const key of headers.keys()) if (!HEADERS.includes(key)) throw new Error(`Unapproved header: ${key}`);
  const cancel = new AbortController(); owner.requests.set(requestId, cancel);
  try {
    await owner.ready;
    sessions.get(id, lease);
    const response = await owner.instance.request(safeRoute, { method, headers, body: init?.body,
      signal: AbortSignal.any([cancel.signal, owner.controller.signal]) });
    // A big blog's content listing is one answer with every post in it (ma.tt: 5,733 posts, 62 MB).
    return { status: response.status, statusText: response.statusText, headers: [...response.headers], body: await responseBytes(response, 256 * 1024 * 1024) };
  } finally {
    owner.requests.delete(requestId);
    cancel.abort(); // done: drops the finished request's signal listeners now, not at the 120 s deadline
  }
});
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => openWindow()); // also opens the window of an app running in the menu bar
  // SQ_QUIT_LOG=1: one line per quit stage (e2e: where a quit stops — Windows ConPTY, 2026-11-10).
  const quitLog = process.env.SQ_QUIT_LOG ? stage => console.log('[sq-quit]', stage, Date.now()) : () => {};
  // Quit / close handshake (instant-edit P2): the renderer pushes the input it still holds and waits for the lane to
  // accept it BEFORE the sessions stop (a push at unload is refused by stopped sessions). <= 2 s, then quit anyway.
  const quitFlush = createQuitFlush({ getPages: pages, ipcMain, editorOrigin });
  let closing = false, closeFlushed = false; // per window: openWindow resets them
  // Project tabs (tabs.mjs, owner 2026-12-13): Home is the window's own page; each open project is a view over it, kept
  // running while hidden (no background throttling), so its chat, terminal agent and MCP session keep working.
  tabs = createTabs({
    makeView: id => {
      const view = new WebContentsView({ webPreferences: {
        preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false,
        additionalArguments: [`--sq-tab=${id}`], // preload.cjs: this page is project `id`'s tab
      } });
      const contents = view.webContents;
      guard(contents); watchPage(contents);
      contents.on('will-prevent-unload', ignoreVetoWhileLeaving(() => quitting || closing));
      // Only the visible tab follows the window's size; a hidden one is fitted when it shows.
      let visible = false;
      const fit = () => { const [width, height] = win.getContentSize(); view.setBounds({ x: 0, y: 0, width, height }); };
      const onResize = () => { if (visible) fit(); };
      fit(); win.on('resize', onResize); view.setVisible(false); win.contentView.addChildView(view);
      return {
        webContents: contents,
        show: next => { visible = next; if (next) fit(); view.setVisible(next); if (next) contents.focus(); },
        load: () => void contents.loadURL(new URL(`editor/${id}`, editorUrl).href),
        destroy: () => {
          if (win && !win.isDestroyed()) { win.removeListener('resize', onResize); win.contentView.removeChildView(view); }
          if (!contents.isDestroyed()) contents.close(); // no beforeunload: the tab already flushed
        },
      };
    },
    flushPage: contents => quitFlush.flushPage(contents),
    stop: id => sessions.stopProject(id),
    emit: state => { sendAll('sq:tabs', state); if (state.active === null && win && !win.isDestroyed()) win.webContents.focus(); },
  });
  ipcMain.on('sq:tab-report', (event, info) => {
    try { validateSender(event, pages(), editorOrigin); } catch { return; }
    if (info && typeof info === 'object') tabs.report(event.sender, info);
  });
  handle('tabs-state', () => tabs.state());
  handle('tab-open', (id, name) => tabs.open(id, name));
  handle('tab-activate', id => tabs.activate(id));
  handle('tab-close', id => tabs.close(id));
  handle('tab-home', () => tabs.home());
  app.on('before-quit', event => {
    if (allowQuit) return; event.preventDefault(); quitting = true;
    quitLog('flush');
    void quitFlush.flush().then(() => {
      quitLog('terminals'); terminals.closeAll(); agentChats.closeAll(); quitLog('watchers'); watchers.closeAll(); quitLog('sessions');
      return sessions.closeAll();
    }).then(() => { quitLog('spare'); return closeSpare(); }).then(() => { quitLog('quit'); allowQuit = true; app.quit(); }, error => {
      console.error('[desktop shutdown]', error); allowQuit = true; app.quit();
    });
  });
  const staysRunning = () => keepRunning(app.getLoginItemSettings({ args: [HIDDEN_ARG] }));
  app.on('window-all-closed', () => { if (!staysRunning()) app.quit(); });
  // Open at login: with no window, the menu bar icon is the way back in (and out).
  let tray = null;
  function toMenuBar() {
    app.dock?.hide();
    if (tray) return;
    tray = new Tray(nativeImage.createFromPath(path.join(here, 'tray-icon.png')));
    tray.setToolTip('Starquix');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Starquix', click: () => openWindow() },
      { type: 'separator' }, { label: 'Quit Starquix', click: () => app.quit() }])); // quits through the before-quit flush
  }
  app.whenReady().then(() => {
    setTimeout(() => { if (!quitting) void catchUp(); }, 5_000); // after the window's first work, as the update check
    // Unpackaged runs (npm start, probes, the sandbox) show the blueprint test icon, so the Dock never mixes them up with the release.
    if (!app.isPackaged) app.dock?.setIcon(path.resolve(here, '../build/icon-test.png'));
    // macOS app menu → About Starquix (Electron's default menu); Windows has none — the Projects footer carries the same line.
    app.setAboutPanelOptions({ copyright: 'Starquix © 2026 Oleg Maykhopar and Nikita Osadchiy. Licensed under MIT', credits: 'https://github.com/Mayhopar/starquix' });
    if (app.isPackaged) {
      const root = path.join(resources, 'editor');
      protocol.handle('starquix', request => editorResponse(root, request.url, href => net.fetch(href)));
    }
    sessionRules();
    if (launchHidden({ wasOpenedAtLogin: app.getLoginItemSettings().wasOpenedAtLogin, argv: process.argv })) toMenuBar();
    else openWindow();
  });
  let updatesStarted = false;
  function openWindow() {
    if (!app.isReady() || quitting) return;
    if (win && !win.isDestroyed()) { win.show(); win.focus(); return; }
    void app.dock?.show();
    closing = false; closeFlushed = false;
    // Windows/Linux: the default menu bar (File Edit View…) stays hidden until Alt; its shortcuts keep working.
    // macOS: no native title bar; the editor's TitleBar is it (Home and Publish beside the window buttons, centered in its 40px).
    win = new BrowserWindow({ width: 1440, height: 900, minWidth: 900, minHeight: 600, autoHideMenuBar: true,
      ...(process.platform === 'darwin' && { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: 14 } }), ...probeWindowOptions(process.env), webPreferences: {
      preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true,
    } });
    guard(win.webContents);
    if (probeInvisible(process.env)) { win.setIgnoreMouseEvents(true); win.showInactive(); }
    // The red button / Windows X: the editor flushes what it holds first (a Cmd-Q already did, in before-quit).
    win.on('close', event => {
      if (closeFlushed || quitting) return;
      event.preventDefault(); closing = true;
      void quitFlush.flush().then(() => { closeFlushed = true; if (!win.isDestroyed()) win.close(); });
    });
    // A beforeunload veto (unsaved work) must not keep the window open while the app is leaving: the flush pushed it.
    win.webContents.on('will-prevent-unload', ignoreVetoWhileLeaving(() => quitting || closing));
    win.on('closed', () => { // a leftover help window never keeps the app alive
      win = null;
      if (!staysRunning() || quitting) { app.quit(); return; }
      for (const { id } of tabs.state().tabs) void tabs.close(id); // the window's tabs go with it (already flushed)
      void sessions.releaseAll(); // the editor is gone: its projects stop after the grace period
      toMenuBar();
    });
    // A new editor document (reload / navigation) can never call stop for the
    // old one's leases: its async unmount dies with the page. Release them here.
    // Home's page (watchPage): a crash reloads Home only; project tabs keep running. Astro child crashes self-recover.
    watchPage(win.webContents);
    // A spare Astro runner preloads while the user picks a project (not during editor startup).
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => { if (!quitting) prepareSpare({ depsDir }); }, 1000);
      if (!updatesStarted) { updatesStarted = true; updates.start(); } // once: a reopened window keeps the same timer
    });
    void win.loadURL(editorUrl);
  }
  /** Rules of the editor's session and the Cloudflare sign-in session: set once, whatever windows come and go. */
  function sessionRules() {
    // Chrome-like: Export's blob download lands in Downloads without a modal dialog, beside a same-named file, never over it.
    session.defaultSession.on('will-download', (_event, item) => {
      const file = freePath(path.join(process.env.SQ_DOWNLOADS ?? app.getPath('downloads'), path.basename(item.getFilename())));
      item.setSavePath(file);
      // No browser download bubble here: bounce the Dock's Downloads stack (macOS).
      item.once('done', (_e, state) => { if (state === 'completed') app.dock?.downloadFinished(file); });
    });
    // Copy/paste and durable storage only, and only for the editor itself.
    const allowed = (permission, origin) => origin === editorOrigin
      && ['clipboard-read', 'clipboard-sanitized-write', 'persistent-storage'].includes(permission);
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
      callback(allowed(permission, originOf(details.requestingUrl ?? contents.getURL()))));
    session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) => allowed(permission, originOf(origin)));
    // The Cloudflare sign-in session (ledger 68): no downloads; no permissions but clipboard writes (copy buttons).
    const signInSession = session.fromPartition(CLOUDFLARE_PARTITION);
    signInSession.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === 'clipboard-sanitized-write'));
    signInSession.setPermissionCheckHandler((_contents, permission) => permission === 'clipboard-sanitized-write');
    signInSession.on('will-download', event => event.preventDefault());
  }
}
