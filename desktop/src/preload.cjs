// Sandboxed preload: the ONLY desktop capability the editor page gets.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('sqDesktop', {
  /** Shell command that runs the bundled coding-agent relay (null = unavailable). */
  mcpCommand: ipcRenderer.sendSync('sq:mcp-command'),
  /** Windows: { command, args, env } an agent's MCP config runs (agents spawn an .exe, never the .cmd); null elsewhere. */
  mcpServer: ipcRenderer.sendSync('sq:mcp-server'),
  /** SQ_NUMBERS=off: no usage counts and no first-run question (TELEMETRY.md); e2e launches set it. */
  numbersOff: process.env.SQ_NUMBERS === 'off',
  /** The relay pairing code (~/.starquix-mcp/daemon.json): every project dials it, no pasted code. */
  mcp: {
    code: () => ipcRenderer.invoke('sq:mcp-code'),
    rotate: () => ipcRenderer.invoke('sq:mcp-rotate'),
    onCode: callback => {
      const listener = (_event, code) => callback(code);
      ipcRenderer.on('sq:mcp-code', listener);
      return () => ipcRenderer.removeListener('sq:mcp-code', listener);
    },
  },
  /** Update notifier: { current, latest } — latest = a newer release with this machine's installer, else null. */
  update: {
    state: () => ipcRenderer.invoke('sq:update-state'),
    onState: callback => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('sq:update', listener);
      return () => ipcRenderer.removeListener('sq:update', listener);
    },
  },
  /** Open at login (macOS, Windows): the app starts in the menu bar, so Cloudflare sites publish scheduled posts on time. */
  login: ['darwin', 'win32'].includes(process.platform)
    ? { get: () => ipcRenderer.invoke('sq:login-get'), set: on => ipcRenderer.invoke('sq:login-set', on) } : null,
  exists: id => ipcRenderer.invoke('sq:exists', id),
  /** Project tabs (desktop/src/tabs.mjs): one page per open project, kept running while hidden. */
  tabs: {
    /** The project this page shows as a tab (main's --sq-tab argument); null on Home. */
    id: process.argv.find(a => a.startsWith('--sq-tab='))?.slice('--sq-tab='.length) ?? null,
    state: () => ipcRenderer.invoke('sq:tabs-state'),
    onState: callback => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('sq:tabs', listener);
      return () => ipcRenderer.removeListener('sq:tabs', listener);
    },
    open: (id, name) => ipcRenderer.invoke('sq:tab-open', id, name),
    activate: id => ipcRenderer.invoke('sq:tab-activate', id),
    close: id => ipcRenderer.invoke('sq:tab-close', id),
    home: () => ipcRenderer.invoke('sq:tab-home'),
    /** This tab's project name and whether an agent works in it ({ name?, working? }). */
    report: info => ipcRenderer.send('sq:tab-report', info),
  },
  /** WordPress import (experiment): discover pages, capture one page as IR, fetch assets / fonts, compare a copy with the live page. */
  wpImport: {
    discover: url => ipcRenderer.invoke('sq:wp-discover', url),
    capture: (url, options) => ipcRenderer.invoke('sq:wp-capture', url, options),
    compare: (live, copy, widths) => ipcRenderer.invoke('sq:wp-compare', live, copy, widths),
    assets: (urls, maxBytes) => ipcRenderer.invoke('sq:wp-assets', urls, maxBytes),
    fonts: sources => ipcRenderer.invoke('sq:wp-fonts', sources),
    json: url => ipcRenderer.invoke('sq:wp-json', url),
    cancel: () => ipcRenderer.invoke('sq:wp-cancel'),
  },
  start: (id, lease, seed) => ipcRenderer.invoke('sq:start', id, lease, seed),
  stop: (id, lease) => ipcRenderer.invoke('sq:stop', id, lease),
  snapshot: (id, lease) => ipcRenderer.invoke('sq:snapshot', id, lease),
  status: (id, lease) => ipcRenderer.invoke('sq:status', id, lease),
  fetch: (...args) => ipcRenderer.invoke('sq:fetch', ...args),
  abort: (...args) => ipcRenderer.invoke('sq:abort', ...args),
  /** Versions + GitHub: one op allowlist in main (src/git/ops.mjs). */
  git: (id, lease, op, args) => ipcRenderer.invoke('sq:git', id, lease, op, args),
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
  /** Outside edits under an open terminal's project: the changed files' bytes and the gone paths. */
  onDiskChanged: callback => {
    const listener = (_event, id, change) => callback(id, change);
    ipcRenderer.on('sq:disk-changed', listener);
    return () => ipcRenderer.removeListener('sq:disk-changed', listener);
  },
  onState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('sq:state', listener);
    return () => ipcRenderer.removeListener('sq:state', listener);
  },
  /** Quit / window-close handshake (desktop/src/quit-flush.mjs): main asks the editor to push the input it holds and to
   *  accept it, then waits for quitFlushed() (<= 2 s) before it stops the Astro sessions. */
  onFlushForQuit: callback => {
    const listener = () => callback();
    ipcRenderer.on('sq:flush-for-quit', listener);
    return () => ipcRenderer.removeListener('sq:flush-for-quit', listener);
  },
  quitFlushed: () => ipcRenderer.send('sq:quit-flushed'),
});
