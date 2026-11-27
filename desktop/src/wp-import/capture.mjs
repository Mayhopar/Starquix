// WordPress import, main side: render a page in a hidden sandboxed window of its own in-memory session, sample
// computed styles at each editor breakpoint, return the IR. Sites are untrusted: no preload, no node, no permissions, no downloads,
// no popups, no navigating away; our scripts run in an isolated world the page's scripts can't patch. Then what the copy
// won't do is observed (behavior.mjs) into the IR's `findings`; that part never costs the page its capture.
import { BrowserWindow, nativeImage, session } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';
import { responseBytes } from '../ipc.mjs';
import { RESOLVED, INHERITED, NOT_VISUAL, SHORTHANDS, extractStructure, extractStyles, hoverLooks, hoverRules, hoverTargets, layoutStarts, movedLengths, settle, steady, unpin } from './extract.mjs';
import { twinRules } from './hover.mjs';
import { compact } from './compact.mjs';
import { sampleWidths } from './widths.mjs';
import { discoverPages } from './discover.mjs';
import { collectFonts } from './fonts.mjs';
import { answerConsent } from './consent.mjs';
import { WATCHED, watch, loops, probeClicks, openLooks, collect, nameAreas } from './behavior.mjs';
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
  const capturing = new Set(); // the windows of captures under way
  // Click signatures the copy replays or whose hidden content it keeps: clicked on every page (never skipped as "probed
  // on an earlier page"), so the copy is the same everywhere — a header whose menu opens on one page only would split it.
  const opening = new Set();
  let stop = new AbortController(); // cancels this import's downloads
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
  // A file for the copy, or why it has none: over the size limit (`large`: said by its length, or cut off while reading —
  // never read past the limit), else the download failed.
  async function fetchAsset(url) {
    try {
      const response = await captureSession().fetch(url, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(30_000)]) });
      if (!response.ok) return { bytes: null };
      if (Number(response.headers.get('content-length')) > MAX_ASSET) { await response.body?.cancel(); return { bytes: null, why: 'large' }; }
      return { bytes: new Uint8Array(await responseBytes(response, MAX_ASSET)) };
    } catch (error) { return { bytes: null, ...(/too large/.test(error?.message) ? { why: 'large' } : {}) }; }
  }
  const fetchBytes = async url => (await fetchAsset(url)).bytes;
  const run = (win, fn, ...args) =>
    win.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(${fn})(...${JSON.stringify(args)})` }]);
  // The page at rest before a sample: scroll pins let go (in the page's world: its library is there; a page that breaks
  // or stalls the call keeps its pins), then steady() in ours. Returns what the overlays it removed said.
  const rest = async win => {
    await withTimeout(win.webContents.executeJavaScript(`(${unpin})();0`), 2000).catch(() => {});
    return run(win, steady);
  };
  // The page as a plain screen of this size sees it: one CSS pixel per pixel, the screen as wide as the page — never
  // this computer's own display (a site that zooms its body to 90 % on retina laptops, `min-device-width … and
  // (-webkit-min-device-pixel-ratio: 2)`, was copied zoomed at every width, phones included). After the load: attached
  // before it, Electron crashed.
  const widths = new WeakMap(); // window → the width it is at
  async function resize(win, width, height = 900) {
    const dbg = win.webContents.debugger;
    if (!dbg.isAttached()) dbg.attach('1.3');
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    widths.set(win, width);
  }
  // The window at another width, at rest. → what the overlays removed there said.
  // shortcut: fixed settle time after a resize; wait on a layout signal if captures come out mixed.
  const sized = async (win, width) => { await resize(win, width); await delay(400); return rest(win); };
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

  // What a page-side reader of the stylesheets found (hoverRules, layoutStarts) — the sheets the page can't read itself
  // (another origin's) fetched for it, once a capture: `texts`, address → the fetch.
  async function sheetsRead(win, reader, texts) {
    const found = await run(win, reader);
    const urls = [...new Set(found.blocked)].filter(u => /^https?:/.test(u ?? '')).slice(0, 20);
    if (!urls.length) return found;
    for (const u of urls) if (!texts.has(u)) texts.set(u, fetchText(u).catch(() => null));
    const read = await Promise.all(urls.map(u => texts.get(u)));
    return run(win, reader, Object.fromEntries(urls.map((u, i) => [u, read[i] ?? ''])));
  }
  // Hover looks (hover.mjs; growth ledger, J): the page's hover rules — fetched for the stylesheets it can't read
  // itself — as twins that are always on; null when nothing in the page hovers.
  async function hoverTwins(win, texts) {
    const twins = twinRules((await sheetsRead(win, hoverRules, texts)).rules);
    return twins.table.length && await run(win, hoverTargets, twins.table) ? twins.css : null;
  }
  /** The page with every hover rule on: what differs from the sample just taken. */
  async function hovered(win, css) {
    const key = await win.webContents.insertCSS(css, { cssOrigin: 'author' });
    try { return await run(win, hoverLooks); } finally { await win.webContents.removeInsertedCSS(key); }
  }

  // Lengths that follow the viewport (5vw, 80vh, calc(1rem + 2vw)) arrive as the px they came to at this width and a
  // 900 px tall window. One more look a little wider (twice: a media query's step is no slope) and one shorter: a px
  // length that moved in line with the width or the height is written back as that line — `5vw`, `calc(10px + 2vw)`.
  async function fluid(win, sample, width) {
    const look = async (w, h) => { await resize(win, w, h); await delay(120); return new Map((await run(win, movedLengths)).map(([n, k, v]) => [`${n} ${k}`, { n, k, v }])); };
    const round = x => Math.round(x * 1000) / 1000;
    const line = (at0, slope, unit) => (Math.abs(at0) < 0.05 ? `${round(slope)}${unit}` : `calc(${round(at0)}px + ${round(slope)}${unit})`);
    const wider = await look(width + 8, 900);
    const widest = wider.size ? await look(width + 16, 900) : wider;
    const shorter = await look(width, 800);
    for (const [key, { n, k, v }] of wider) {
      const v0 = parseFloat(sample[n].s[k]);
      const twice = widest.get(key)?.v;
      if (shorter.has(key) || twice === undefined || Math.abs((twice - v0) - 2 * (v - v0)) > 0.02) continue; // both, or a step
      const slope = (v - v0) / 8 * 100;
      if (Math.abs(slope) <= 200) sample[n].s[k] = line(v0 - slope * width / 100, slope, 'vw');
    }
    for (const [key, { n, k, v }] of shorter) {
      if (wider.has(key)) continue;
      const v0 = parseFloat(sample[n].s[k]);
      const slope = v0 - v; // per 100 px of height
      if (Math.abs(slope) <= 200) sample[n].s[k] = line(v0 - slope * 9, slope, 'vh');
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
      const known = [...skip].filter(sig => !opening.has(sig));
      probing.add(win.webContents.id); // until the window closes: a click that answers late still only reads
      // The window is at the widest width after the samples: probe there first.
      for (const [k, width] of [...new Set([ranges.at(-1).width, ranges[0].width])].entries()) {
        if (k > 0) (await sized(win, width)).forEach(p => popups.add(p));
        const clicks = await withTimeout(run(win, probeClicks, known, CLICKS.max, CLICKS.wait, WATCHED), 45_000); // the probe stops itself at 25 s
        clicks.forEach(c => { if (c.probed) known.push(c.sig); if (c.sets) opening.add(c.sig); });
        findings.push(...clicks);
      }
    });
    return [
      ...[...popups].map(what => ({ kind: 'popup', what, source: 'overlay' })),
      ...consent.found().map(what => ({ kind: 'popup', what, source: 'consent' })),
      ...findings,
    ].slice(0, MAX_FINDINGS);
  }

  // What a click opens, as a look (growth ledger, L). A control is clicked once (at the widest width it shows at); at
  // each breakpoint where it shows, the attributes that click set are set again and the look is read there
  // (behavior.mjs openLooks). → per range, the looks; and the controls: [node, how it closes].
  // shortcut: a script that works out px per width (a mega menu's left) keeps the probed width's value elsewhere.
  async function opened(win, ranges, perWidth, findings, transitions) {
    const recs = new Map();
    for (const f of findings) {
      if (!f.sets) continue;
      if (!recs.has(f.node)) recs.set(f.node, { sets: f.sets, pick: f.pick, back: f.back });
      for (const k of ['sets', 'pick', 'back']) delete f[k]; // the capture's own: not part of the finding
    }
    const open = ranges.map(() => []);
    for (const [s, { width }] of ranges.entries()) {
      const here = [...recs].filter(([by]) => perWidth[s][by]?.w > 0 && perWidth[s][by].h > 0).map(([by, { sets }]) => ({ by, sets }));
      if (!here.length) continue;
      if (width !== widths.get(win)) await sized(win, width);
      const got = await withTimeout(run(win, openLooks, here), 20_000);
      open[s] = got.looks;
      for (const [n, text] of got.transitions) if (!transitions.has(n)) transitions.set(n, text);
    }
    return { open, controls: [...recs].map(([by, { pick, back }]) => [by, { pick, back }]) };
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
  const close = win => { if (win.isDestroyed()) return; inflight.delete(win.webContents.id); probing.delete(win.webContents.id); win.destroy(); };

  async function capture(url, options) {
    const win = hiddenWindow();
    capturing.add(win);
    const contents = win.webContents;
    try {
      // A page the site refuses (404, 403, a 5xx, a challenge) isn't the page: its error text is never imported as one.
      let status = 0;
      contents.on('did-navigate', (_event, _url, code) => { status = code; });
      await withTimeout(win.loadURL(url), 60_000);
      if (status >= 400) throw new Error(`HTTP ${status}`);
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
      const texts = new Map();
      const ranges = sampleWidths((await sheetsRead(win, layoutStarts, texts)).starts); // growth ledger, O
      const twins = await hoverTwins(win, texts);
      const perWidth = [], hover = [], transitions = new Map();
      for (const { width } of ranges) {
        (await sized(win, width)).forEach(p => popups.add(p));
        perWidth.push(await run(win, extractStyles));
        if (twins) {
          const under = await hovered(win, twins);
          hover.push(under.looks);
          for (const [n, text] of under.transitions) if (!transitions.has(n)) transitions.set(n, text);
        }
        await fluid(win, perWidth.at(-1), width); // its first look also ends the transitions back to rest
      }
      await resize(win, ranges.at(-1).width); // the size the last sample had (clicks are probed there first)
      await delay(200);
      const findings = await observe(win, ranges, options, popups, consent);
      const { open, controls } = await opened(win, ranges, perWidth, findings, transitions).catch(error => {
        console.warn('[wp-import] open looks not read', error?.message); // the copy without them: never the capture lost
        return { open: [], controls: [] };
      });
      // behavior.mjs probeClicks: the hidden content clicks opened, and the controls that opened it.
      const revealed = await run(win, () => { const r = globalThis.__sq.revealed; return { nodes: [...(r?.nodes ?? [])], by: [...(r?.by ?? [])] }; });
      revealed.by.forEach(sig => opening.add(sig));
      const finalUrl = contents.getURL();
      const nodes = compact({ nodes: structure.nodes, defaults: structure.defaults, uaSets: structure.uaSets,
        followsColor: structure.followsColor, perWidth, props: structure.props, inherited: INHERITED, hover, open, controls,
        transitions: [...transitions], revealed: revealed.nodes });
      // Defaults only for what the IR uses: the props nodes carry, and what decoding reads off any node.
      const used = new Set(['display', 'position', 'color', 'outline-style', ...['top', 'right', 'bottom', 'left'].map(s => `border-${s}-width`),
        ...nodes.flatMap(n => (n ? Object.keys(n.style) : []))]);
      const defaults = Object.fromEntries(Object.entries(structure.defaults)
        .map(([k, d]) => [k, Object.fromEntries(Object.entries(d).filter(([p]) => used.has(p)))]));
      return {
        url: finalUrl, head: structure.head, ranges, defaults, uaSets: structure.uaSets, inherited: INHERITED,
        followsColor: structure.followsColor, assets: structure.assets, assetSizes: structure.assetSizes, nodes, findings,
        fontSources: { pageUrl: finalUrl, sheets: structure.sheets, inlineCss: structure.inlineCss, families: structure.fonts },
      };
    } finally {
      capturing.delete(win);
      close(win);
    }
  }

  // A page ready for a shot at this width, one CSS pixel per pixel (the display's scale left out): resized, scrolled
  // through (images at this width) and at rest. Opened at 1440, a window shot first there isn't scrolled through again.
  async function prepare(win, width, opened) {
    await resize(win, width);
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
    // Where the address leads first: example.com → www.example.com, http → https.
    discover: url => discoverPages(url, fetchText, maxPages, async u => (await captureSession().fetch(u, { signal: AbortSignal.timeout(15_000) })).url),
    capture,
    compare,
    // `maxBytes`: the project's size limit. Once the files in hand reach it, the rest of the list (the least wanted) is
    // not fetched (`cap`) — never half a gigabyte more than the project can take, read and handed to the editor.
    async assets(urls, maxBytes = Infinity) {
      const out = new Array(urls.length);
      let next = 0;
      let total = 0;
      const { signal } = stop;
      const worker = async () => {
        while (next < urls.length && !signal.aborted) {
          const k = next++;
          const got = total < maxBytes ? await fetchAsset(urls[k]) : { bytes: null, why: 'cap' };
          total += got.bytes?.length ?? 0;
          out[k] = { url: urls[k], ...got };
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      return out;
    },
    fonts: sources => collectFonts(sources, fetchText, fetchBytes),
    // The import was cancelled: its captures end with their windows, its downloads stop. The next import starts clean.
    cancel() { stop.abort(); stop = new AbortController(); capturing.forEach(close); },
  };
}
