// WordPress import, main side: render a page in a hidden sandboxed window of its own in-memory session, sample
// computed styles at each editor breakpoint, return the IR. Sites are untrusted: no preload, no node, no permissions, no downloads,
// no popups, no navigating away; our scripts run in an isolated world the page's scripts can't patch.
import { BrowserWindow, session } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';
import { responseBytes } from '../ipc.mjs';
import { RESOLVED, INHERITED, NOT_VISUAL, SHORTHANDS, extractStructure, extractStyles, settle, steady, unpin } from './extract.mjs';
import { compact } from './compact.mjs';
import { captureRanges } from './widths.mjs';
import { discoverPages } from './discover.mjs';
import { collectFonts } from './fonts.mjs';
import { answerConsent } from './consent.mjs';

const WORLD = 1999;
const MAX_ASSET = 25 * 1024 * 1024;
const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

export function createWpCapture() {
  let ses = null;
  const inflight = new Map(); // webContents id → ids of its requests in flight
  function captureSession() {
    if (ses) return ses;
    ses = session.fromPartition('wp-capture'); // no "persist:": its cookies die with the app
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', event => event.preventDefault());
    ses.webRequest.onSendHeaders(({ id, webContentsId }) => inflight.get(webContentsId)?.add(id));
    const done = ({ id, webContentsId }) => inflight.get(webContentsId)?.delete(id);
    ses.webRequest.onCompleted(done);
    ses.webRequest.onErrorOccurred(done);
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
  // The page at rest before a sample: scroll pins let go (in the page's world: its library is there; a page that breaks
  // or stalls the call keeps its pins), then steady() in ours.
  const rest = async win => {
    await withTimeout(win.webContents.executeJavaScript(`(${unpin})();0`), 2000).catch(() => {});
    await run(win, steady);
  };
  // Content that comes after load (related posts, comments, embeds by XHR) is in before sampling: wait until no request is in
  // flight, no consent popup is being answered and the DOM hasn't changed for 500 ms, at most 8 s (a page that polls or
  // rewrites itself forever is taken as it is).
  async function quiet(win, consent) {
    const id = win.webContents.id, start = Date.now();
    let changes = -1, still = start;
    while (Date.now() - start < 8000) {
      if (inflight.get(id).size || consent.busy()) still = Date.now();
      else {
        const now = await run(win, () => {
          if (!globalThis.__sqObserver) {
            globalThis.__sqChanges = 0;
            globalThis.__sqObserver = new MutationObserver(list => { globalThis.__sqChanges += list.length; });
            globalThis.__sqObserver.observe(document, { childList: true, subtree: true, characterData: true });
          }
          return globalThis.__sqChanges;
        });
        if (now !== changes) { changes = now; still = Date.now(); } else if (Date.now() - still >= 500) return;
      }
      await delay(100);
    }
  }

  async function capture(url) {
    const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: {
      session: captureSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
    } });
    const contents = win.webContents;
    inflight.set(contents.id, new Set());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault()); // the page can't leave mid-capture
    contents.setAudioMuted(true);
    contents.setUserAgent(contents.getUserAgent().replace(/ (Electron|Starquix|starquix-desktop)\/\S+/gi, ''));
    try {
      await withTimeout(win.loadURL(url), 60_000);
      const consent = answerConsent(contents, WORLD);
      await withTimeout(run(win, settle), 30_000);
      await quiet(win, consent);
      await consent.stop();
      await rest(win);
      const structure = await run(win, extractStructure, NOT_VISUAL.source, SHORTHANDS, INHERITED, RESOLVED);
      const ranges = captureRanges(structure.breakpoints);
      const perWidth = [];
      for (const { width } of ranges) {
        win.setContentSize(width, 900);
        await delay(400); // shortcut: fixed settle time after a resize; wait on a layout signal if captures come out mixed
        await rest(win);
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
      inflight.delete(contents.id);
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
