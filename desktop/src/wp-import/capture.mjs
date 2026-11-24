// WordPress import, main side: render a page in a hidden sandboxed window of its own in-memory session, sample
// computed styles at each editor breakpoint, return the IR. Sites are untrusted: no preload, no node, no permissions, no downloads,
// no popups, no navigating away; our scripts run in an isolated world the page's scripts can't patch.
import { BrowserWindow, session } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';
import { responseBytes } from '../ipc.mjs';
import { RESOLVED, INHERITED, NOT_VISUAL, SHORTHANDS, extractStructure, extractStyles, settle } from './extract.mjs';
import { compact } from './compact.mjs';
import { captureRanges } from './widths.mjs';
import { discoverPages } from './discover.mjs';
import { collectFonts } from './fonts.mjs';

const WORLD = 1999;
const MAX_ASSET = 25 * 1024 * 1024;
const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

export function createWpCapture() {
  let ses = null;
  function captureSession() {
    if (ses) return ses;
    ses = session.fromPartition('wp-capture'); // no "persist:": its cookies die with the app
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', event => event.preventDefault());
    return ses;
  }
  // The signal also bounds the body read; responseBytes stops reading past the cap (an untrusted site's file).
  const fetchText = url => captureSession().fetch(url, { signal: AbortSignal.timeout(15_000) }).then(r => (r.ok ? r.text() : null));
  async function fetchBytes(url) {
    const response = await captureSession().fetch(url, { signal: AbortSignal.timeout(30_000) });
    return response.ok ? new Uint8Array(await responseBytes(response, MAX_ASSET)) : null;
  }
  const run = (win, fn, ...args) =>
    win.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(${fn})(...${JSON.stringify(args)})` }]);

  async function capture(url) {
    const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: {
      session: captureSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
    } });
    const contents = win.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault()); // the page can't leave mid-capture
    contents.setAudioMuted(true);
    contents.setUserAgent(contents.getUserAgent().replace(/ (Electron|Starquix|starquix-desktop)\/\S+/gi, ''));
    try {
      await withTimeout(win.loadURL(url), 60_000);
      await withTimeout(run(win, settle), 30_000);
      const structure = await run(win, extractStructure, NOT_VISUAL.source, SHORTHANDS, INHERITED, RESOLVED);
      const ranges = captureRanges(structure.breakpoints);
      const perWidth = [];
      for (const { width } of ranges) {
        win.setContentSize(width, 900);
        await delay(400); // shortcut: fixed settle time after a resize; wait on a layout signal if captures come out mixed
        perWidth.push(await run(win, extractStyles, RESOLVED));
      }
      const finalUrl = contents.getURL();
      const nodes = compact({ nodes: structure.nodes, defaults: structure.defaults, uaSets: structure.uaSets,
        followsColor: structure.followsColor, perWidth, props: structure.props, inherited: INHERITED });
      // Defaults only for what the IR uses: the props nodes carry, and what decoding reads off any node.
      const used = new Set(['display', 'position', 'color', ...['top', 'right', 'bottom', 'left'].map(s => `border-${s}-width`),
        ...nodes.flatMap(n => (n ? Object.keys(n.style) : []))]);
      const defaults = Object.fromEntries(Object.entries(structure.defaults)
        .map(([k, d]) => [k, Object.fromEntries(Object.entries(d).filter(([p]) => used.has(p)))]));
      return {
        url: finalUrl, head: structure.head, ranges, defaults, uaSets: structure.uaSets, inherited: INHERITED,
        followsColor: structure.followsColor, assets: structure.assets, nodes,
        fontSources: { pageUrl: finalUrl, sheets: structure.sheets, inlineCss: structure.inlineCss, families: structure.fonts },
      };
    } finally {
      win.destroy();
    }
  }

  return {
    discover: url => discoverPages(url, fetchText),
    capture,
    async assets(urls) {
      const out = new Array(urls.length);
      let next = 0;
      const worker = async () => {
        while (next < urls.length) { const k = next++; out[k] = { url: urls[k], bytes: await fetchBytes(urls[k]).catch(() => null) }; }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      return out;
    },
    fonts: sources => collectFonts(sources, fetchText, fetchBytes),
  };
}
