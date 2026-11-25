// WordPress import, main side: render a page in a hidden sandboxed window of its own in-memory session, sample
// computed styles at each editor breakpoint, return the IR. Sites are untrusted: no preload, no node, no permissions, no downloads,
// no popups, no navigating away; our scripts run in an isolated world the page's scripts can't patch. Then what the copy
// won't do is observed (behavior.mjs) into the IR's `findings`; that part never costs the page its capture.
import { BrowserWindow, nativeImage, session } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';
import { responseBytes } from '../ipc.mjs';
import { RESOLVED, INHERITED, NOT_VISUAL, SHORTHANDS, extractStructure, extractStyles, settle, steady, unpin } from './extract.mjs';
import { compact } from './compact.mjs';
import { captureRanges } from './widths.mjs';
import { discoverPages } from './discover.mjs';
import { collectFonts } from './fonts.mjs';
import { answerConsent } from './consent.mjs';
import { WATCHED, watch, loops, probeClicks, collect, nameAreas } from './behavior.mjs';
import { diffBitmaps } from './diff.mjs';

const WORLD = 1999;
const MAX_ASSET = 25 * 1024 * 1024;
const STILL_MS = 5500; // the last wait with no input: common slider autoplay is 3–5 s
const CLICKS = { max: 16, wait: 350 }; // per probed width
const MAX_FINDINGS = 500;
const MAX_SHOT = 16_000; // px: a compare shot stops there (and says so)
const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

/** maxPages: how many pages an import takes from the sitemap (discover.mjs's 500 unless set). */
export function createWpCapture({ maxPages } = {}) {
  let ses = null;
  const inflight = new Map(); // webContents id → ids of its requests in flight
  const probing = new Set(); // webContents ids whose clicks are being probed: they may only read the site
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
    // A probed click must not change the live site (an order, a vote, a sign-up): anything but a read is cancelled.
    ses.webRequest.onBeforeRequest(({ method, webContentsId }, callback) =>
      callback({ cancel: probing.has(webContentsId) && !/^(GET|HEAD|OPTIONS)$/.test(method) }));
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
  // or stalls the call keeps its pins), then steady() in ours. Returns what the overlays it removed said.
  const rest = async win => {
    await withTimeout(win.webContents.executeJavaScript(`(${unpin})();0`), 2000).catch(() => {});
    return run(win, steady);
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

  // What the copy won't do, observed after the samples: a still wait (`still`: the importer skips it on later pages of a
  // long URL group — one template), what changed, then clicks at the widest and narrowest width (`skip`: click
  // signatures probed on earlier pages). A step that fails keeps what the others saw; the capture never fails for it.
  async function observe(win, ranges, { skip, still }, popups, consent) {
    const findings = [];
    const step = async (what, act) => { // each on its own: one failing keeps what the others saw
      try { await act(); } catch (error) { console.warn(`[wp-import] ${what} not observed`, error?.message); }
    };
    if (still) await step('motion', async () => {
      await run(win, watch, 'still', WATCHED);
      await delay(STILL_MS);
      await run(win, watch, 'off', WATCHED);
    });
    await step('changes', async () => { findings.push(...await run(win, collect)); });
    await step('clicks', async () => {
      const known = [...skip];
      probing.add(win.webContents.id);
      try {
        // The window is at the widest width after the samples: probe there first.
        for (const [k, width] of [...new Set([ranges.at(-1).width, ranges[0].width])].entries()) {
          if (k > 0) {
            win.setContentSize(width, 900);
            await delay(400);
            (await rest(win)).forEach(p => popups.add(p));
          }
          const clicks = await withTimeout(run(win, probeClicks, known, CLICKS.max, CLICKS.wait, WATCHED), 30_000);
          clicks.forEach(c => { if (c.probed) known.push(c.sig); });
          findings.push(...clicks);
        }
      } finally { probing.delete(win.webContents.id); }
    });
    return [
      ...[...popups].map(what => ({ kind: 'popup', what, source: 'overlay' })),
      ...consent.found().map(what => ({ kind: 'popup', what, source: 'consent' })),
      ...findings,
    ].slice(0, MAX_FINDINGS);
  }

  function hiddenWindow() {
    const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: {
      session: captureSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
    } });
    const contents = win.webContents;
    inflight.set(contents.id, new Set());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault()); // the page can't leave mid-capture
    contents.setAudioMuted(true);
    contents.setUserAgent(contents.getUserAgent().replace(/ (Electron|Starquix|starquix-desktop)\/\S+/gi, ''));
    return win;
  }
  const close = win => { inflight.delete(win.webContents.id); win.destroy(); };

  async function capture(url, options) {
    const win = hiddenWindow();
    const contents = win.webContents;
    try {
      await withTimeout(win.loadURL(url), 60_000);
      const consent = answerConsent(contents, WORLD);
      await run(win, watch, 'scroll', WATCHED);
      await withTimeout(run(win, settle), 30_000);
      await run(win, watch, 'quiet', WATCHED);
      await quiet(win, consent);
      await run(win, watch, 'off', WATCHED);
      await consent.stop();
      await run(win, loops); // before steady() stops them
      const popups = new Set(await rest(win));
      const structure = await run(win, extractStructure, NOT_VISUAL.source, SHORTHANDS, INHERITED, RESOLVED);
      const ranges = captureRanges(structure.breakpoints);
      const perWidth = [];
      for (const { width } of ranges) {
        win.setContentSize(width, 900);
        await delay(400); // shortcut: fixed settle time after a resize; wait on a layout signal if captures come out mixed
        (await rest(win)).forEach(p => popups.add(p));
        perWidth.push(await run(win, extractStyles, RESOLVED));
      }
      const findings = await observe(win, ranges, options, popups, consent);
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
        followsColor: structure.followsColor, assets: structure.assets, nodes, findings,
        fontSources: { pageUrl: finalUrl, sheets: structure.sheets, inlineCss: structure.inlineCss, families: structure.fonts },
      };
    } finally {
      close(win);
    }
  }

  // A page ready for a shot at this width, one CSS pixel per pixel (the display's scale left out): resized, scrolled
  // through (images at this width) and at rest. Opened at 1440, a window shot first there isn't scrolled through again.
  async function prepare(win, width, opened) {
    const dbg = win.webContents.debugger;
    if (!dbg.isAttached()) dbg.attach('1.3');
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    if (width !== opened) {
      await delay(400);
      await withTimeout(run(win, settle), 30_000);
    }
    await rest(win);
  }
  // The shot, at most MAX_SHOT tall. One at a time: two pages painting at once slow each other's shots.
  async function shoot(win, width) {
    const full = await run(win, () => document.documentElement.scrollHeight);
    const height = Math.min(full, MAX_SHOT);
    const { data } = await win.webContents.debugger.sendCommand('Page.captureScreenshot',
      { format: 'png', optimizeForSpeed: true, captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
    const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
    return { ...image.getSize(), data: image.toBitmap(), capped: full > height };
  }

  // "Compare with live site" (needs-ai ledger cases 24–31): the live page and the copy, loaded, answered (live),
  // scrolled through and at rest the way a capture does it — side by side — then shot in turn at each width (widest
  // first) and diffed; each area that differs is named by the copy's element there.
  async function compare(liveUrl, copyUrl, widths) {
    const OPENED = 1440; // hiddenWindow's width
    const wins = [];
    const open = async (url, live) => {
      const win = hiddenWindow();
      wins.push(win);
      await withTimeout(win.loadURL(url), 60_000);
      const consent = live ? answerConsent(win.webContents, WORLD) : { busy: () => false, stop: async () => {} };
      await withTimeout(run(win, settle), 30_000);
      await quiet(win, consent);
      await consent.stop();
      return win;
    };
    try {
      const [live, copy] = await Promise.all([open(liveUrl, true), open(copyUrl, false)]);
      const out = [];
      for (const [k, width] of [...widths].sort((p, q) => q - p).entries()) {
        const opened = k === 0 ? OPENED : null;
        await Promise.all([prepare(live, width, opened), prepare(copy, width, opened)]);
        const a = await shoot(live, width), b = await shoot(copy, width);
        const d = diffBitmaps(a, b);
        out.push({ width, mismatch: d.mismatch, capped: a.capped || b.capped, areas: d.areas.length ? await run(copy, nameAreas, d.areas) : [] });
      }
      return out.sort((p, q) => p.width - q.width);
    } finally {
      wins.forEach(close);
    }
  }

  return {
    discover: url => discoverPages(url, fetchText, maxPages),
    capture,
    compare,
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
