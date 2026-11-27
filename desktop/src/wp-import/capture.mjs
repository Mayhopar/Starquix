// WordPress import, main side: render a page in a hidden sandboxed window of its own in-memory session, sample
// computed styles at each editor breakpoint, return the IR. Sites are untrusted: no preload, no node, no permissions, no downloads,
// no popups, no navigating away; our scripts run in an isolated world the page's scripts can't patch. Then what the copy
// won't do is observed (behavior.mjs) into the IR's `findings`; that part never costs the page its capture.
import { BrowserWindow, nativeImage, session } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';
import { responseBytes } from '../ipc.mjs';
import { RESOLVED, INHERITED, NOT_VISUAL, SHORTHANDS, extractStructure, extractStyles, hoverLooks, hoverRules, hoverTargets, imageFiles, latePseudos, layoutStarts, movedLengths, scriptState, settle, steady, tracks, unpin } from './extract.mjs';
import { twinRules } from './hover.mjs';
import { compact, gone } from './compact.mjs';
import { END, sampleWidths, sampledAt } from './widths.mjs';
import { fitLengths, rewrite } from './fluid.mjs';
import { atRest } from './tracks.mjs';
import { discoverPages } from './discover.mjs';
import { collectFonts } from './fonts.mjs';
import { answerConsent } from './consent.mjs';
import { WATCHED, watch, loops, selfTurns, probeClicks, openLooks, collect, nameAreas } from './behavior.mjs';
import { diffBitmaps } from './diff.mjs';

const WORLD = 1999;
const MAX_ASSET = 25 * 1024 * 1024;
const MAX_JSON = 64 * 1024 * 1024; // a page of 100 posts with their content is a few megabytes
const STILL_MS = 5500; // the last wait with no input: common slider autoplay is 3–5 s
const TURN_MS = 14_000; // …and as long as this for a slider seen to turn once: its next turn says how often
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
  // The window at another width, once the page has answered the resize and is at rest. A script may answer late (a
  // header that swaps its class in a delayed handler would be sampled a breakpoint late), and some
  // sites load their images anew for the new width (themeisle.com: an 80 px icon was sampled while still its 228 × 150
  // placeholder): quiet() — nothing in flight, nothing changed — 600 ms at least, 3 s at most. A page that never comes to
  // rest (a ticker) is waited for once, then only the 600 ms. → what the overlays cleared there said.
  const RESIZE = { least: 600, still: 250, most: 3000, attributes: true };
  const IDLE = { busy: () => false };
  const unresting = new WeakSet();
  const answered = async win => {
    if (unresting.has(win)) await delay(RESIZE.least);
    else if (!await quiet(win, IDLE, RESIZE)) unresting.add(win);
  };
  const sized = async (win, width) => { await resize(win, width); await answered(win); return rest(win); };
  // Content that comes after load (related posts, comments, embeds by XHR) is in before sampling: wait until no request is in
  // flight, no consent popup is being answered and the DOM hasn't changed for `still` ms — `least` ms at least, `most` at
  // most (a page that polls or rewrites itself forever is taken as it is). → whether it came to rest. `attributes`: a
  // changed attribute counts too (after a resize a script may only swap a class).
  async function quiet(win, consent, { still = 500, least = 0, most = 8000, attributes = false } = {}) {
    const id = win.webContents.id, start = Date.now();
    let changes = -1, since = start;
    while (Date.now() - start < most) {
      if (inflight.get(id)?.size || consent.busy()) since = Date.now();
      else {
        const now = await run(win, attrs => {
          const seen = globalThis.__sqObserver;
          if (seen?.attrs === attrs) return seen.count.n;
          seen?.mo.disconnect();
          const count = { n: 0 };
          const mo = new MutationObserver(list => { count.n += list.length; });
          mo.observe(document, { childList: true, subtree: true, characterData: true, attributes: attrs });
          globalThis.__sqObserver = { mo, attrs, count };
          return 0;
        }, attributes);
        if (now !== changes) { changes = now; since = Date.now(); } else if (Date.now() - since >= still && Date.now() - start >= least) return true;
      }
      await delay(100);
    }
    return false;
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

  // Lengths that follow the viewport (fluid.mjs) arrive as the px they came to at this width and a 900 px tall window.
  // More looks say what they follow: a little wider (twice: a media query's step is no slope), a little shorter, and —
  // where this sample's layout holds long enough to bend in — at its end (`next`: where the next sample starts; clear of
  // the few px before it, where a start too close to get a sample of its own may already hold) and 8 px before that.
  async function fluid(win, sample, width, next) {
    const look = async (w, h = 900) => {
      await resize(win, w, h);
      await delay(120);
      return new Map((await run(win, movedLengths)).map(([n, k, v, v0, part]) => [`${n} ${k} ${part}`, { v, v0 }]));
    };
    const wider = await look(width + 8);
    const widest = wider.size ? await look(width + 16) : wider;
    const shorter = await look(width, 800);
    const end = next - 9 - width >= 32 ? next - 9 : undefined;
    const far = end ? await look(end) : new Map();
    const near = far.size ? await look(end - 8) : far;
    const fits = new Map(); // node and prop → the px parts of its value that follow the window
    for (const [key, css] of fitLengths({ width, end, wider, widest, shorter, far, near })) {
      const [n, k, part] = key.split(' ').map(Number);
      const at = `${n} ${k}`;
      (fits.get(at) ?? fits.set(at, new Map()).get(at)).set(part, css);
    }
    for (const [at, parts] of fits) {
      const [n, k] = at.split(' ').map(Number);
      sample[n].s[k] = sample[n].s[k] === undefined ? parts.get(0) : rewrite(sample[n].s[k], parts); // not in the sample: a default (one px)
    }
  }

  // Where a script lays the page out anew at a width no stylesheet names (growth ledger, R19): Elementor's carousel shows
  // three slides from 1024 px, its CSS turns to desktop at 1025. Two neighbouring samples that differ in what the
  // scripts made of the page (extract.mjs scriptState) have a flip between them. The lower sample's state a pixel before
  // the start between them: that start is the place (O14). The lower sample's own width looked at again says what
  // only changed with time (a picture's "loaded" class): those parts say nothing from then on. What is left is looked
  // for a pixel further down — most such starts are a pixel before a stylesheet's — then by halving the stretch, down
  // to the first width with another state: a start of its own. `most` of them, in half a minute at most.
  async function scriptStarts(win, { ranges, sampled, states }, most) {
    const found = [], calm = new Set(), until = Date.now() + 30_000;
    let away = false; // the window was taken to another stretch
    const state = async width => { away = true; await sized(win, width); return run(win, scriptState); };
    // The parts whose state differs between two looks (a part in one look only differs too).
    const changed = (a, b) => Array.from({ length: Math.max(a.parts.length, b.parts.length) }, (_, n) => n).filter(n => (a.parts[n] ?? null) !== (b.parts[n] ?? null));
    const differ = (a, b) => a.per.join() !== b.per.join() || changed(a, b).some(n => !calm.has(n));
    for (let k = 0; k + 1 < ranges.length && found.length < most && Date.now() < until; k++) {
      let lo = sampled[k].width, hi = ranges[k + 1].width - 1;
      if (hi <= lo || !differ(states[k], states[k + 1])) continue;
      const before = await state(hi);
      if (!differ(states[k], before)) continue;
      changed(states[k], await state(lo)).forEach(n => calm.add(n));
      if (!differ(states[k], before)) continue;
      const narrow = async width => { if (width > lo && width < hi) { if (differ(states[k], await state(width))) hi = width; else lo = width; } };
      await narrow(hi - 1);
      while (hi - lo > 1 && Date.now() < until) await narrow((lo + hi) >> 1);
      if (hi - lo === 1) found.push(hi);
    }
    // Back where the last sample was taken, and waited for: what comes next (the click probe) must not start while the
    // page still answers the resize — a class a late handler sets would pass for a click's doing.
    if (away) await sized(win, sampled.at(-1).width);
    return found;
  }

  // What the copy won't do, observed after the samples: a still wait (`still`: the importer skips it on later pages of a
  // long URL group — one template), what changed, then clicks at the widest and narrowest width (`skip`: click
  // signatures probed on earlier pages). A step that fails keeps what the others saw; the capture never fails for it.
  // `turning`: a track's row → what the copy does with it (tracks.mjs) — one seen to turn by itself gets its interval
  // (`auto`); `kept`: per track, the slides the copy holds (for the click probe).
  async function observe(win, ranges, { skip, still }, popups, consent, turning, kept) {
    const findings = [];
    const step = async (what, act) => { // each on its own: one failing keeps what the others saw
      try { await act(); } catch (error) { console.warn(`[wp-import] ${what} not observed`, error?.message); }
    };
    if (still) await step('motion', async () => {
      await run(win, watch, 'still', WATCHED);
      for (const [row, every] of await withTimeout(run(win, selfTurns, STILL_MS, TURN_MS), TURN_MS + 5000)) if (every >= 500) turning.get(row).auto = every;
      await run(win, watch, 'off', WATCHED);
    });
    await step('changes', async () => { findings.push(...await run(win, collect)); });
    await step('clicks', async () => {
      const known = [...skip].filter(sig => !opening.has(sig));
      probing.add(win.webContents.id); // until the window closes: a click that answers late still only reads
      // The window is at the widest width after the samples: probe there first.
      for (const [k, width] of [...new Set([ranges.at(-1).width, ranges[0].width])].entries()) {
        if (k > 0) (await sized(win, width)).forEach(p => popups.add(p));
        const clicks = await withTimeout(run(win, probeClicks, known, CLICKS.max, CLICKS.wait, WATCHED, kept), 45_000); // the probe stops itself at 25 s
        clicks.forEach(c => { if (c.probed) known.push(c.sig); if (c.sets || c.turns) opening.add(c.sig); });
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
      if (!recs.has(f.node)) recs.set(f.node, { sets: f.sets, pick: f.pick, back: f.back, under: f.under });
      for (const k of ['sets', 'pick', 'back', 'under']) delete f[k]; // the capture's own: not part of the finding
    }
    const open = ranges.map(() => []);
    for (const [s, { width }] of ranges.entries()) {
      const box = n => perWidth[s][n]?.w > 0 && perWidth[s][n].h > 0;
      // A control shows where it has a box — one inside a panel (`under`: the panel's control) where that control has one.
      const here = [...recs].filter(([by, rec]) => box(by) || (rec.under !== undefined && box(rec.under))).map(([by, { sets }]) => ({ by, sets }));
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
      const sliders = await run(win, tracks); // read where the tree is: a resize may make their copies anew (growth ledger, R)
      const texts = new Map();
      const { starts } = await sheetsRead(win, layoutStarts, texts); // growth ledger, O
      const twins = await hoverTwins(win, texts);
      const transitions = new Map();
      // An image's file is the widest one it showed or named (extract.mjs imageFiles), now or at any sample: a site that
      // loads another file for another window (themeisle.com, Optimole) had the first look's 556 px file in the copy,
      // and a card shrank around it where the site shows 678 px.
      const files = new Map(); // image node → { src, wide }
      const filed = async () => { for (const [n, src, wide] of await run(win, imageFiles)) if (wide > (files.get(n)?.wide ?? 0)) files.set(n, { src, wide }); };
      await filed();
      // The page looked at over each of its stretches — the ones its stylesheets start, and those `own` (the starts its
      // scripts turned out to have): `sampled`, where (widths.mjs); `states`, what its scripts had made of it there. A
      // stretch looked at before (the same width, up to the same start) is not looked at again.
      const seen = new Map(); // where it was looked at and where the stretch ends → its sample, hover looks, script state
      const look = async own => {
        const ranges = sampleWidths(starts, own);
        const sampled = ranges.map((r, k) => ({ width: sampledAt(r.width, ranges[k + 1]?.width ?? END) }));
        for (const [k, { width }] of sampled.entries()) {
          const next = ranges[k + 1]?.width ?? END, stretch = `${width} ${next}`;
          if (seen.has(stretch)) continue;
          (await sized(win, width)).forEach(p => popups.add(p));
          const state = await run(win, scriptState);
          // A pseudo-element the tree lacks (the stylesheet makes it only at some widths): a node from here on — first or
          // last in its host, gone at every look before.
          for (const [n, host, which, text, image] of await run(win, latePseudos)) {
            if (image) structure.assets.push(image);
            structure.nodes[n] = { tag: 'span', parent: host, attrs: {}, children: text ? [text] : [] };
            structure.nodes[host].children[which === '::before' ? 'unshift' : 'push'](n);
            for (const before of seen.values()) before.sample[n] = gone(structure.props);
          }
          const sample = await run(win, extractStyles);
          await filed();
          const under = twins ? await hovered(win, twins) : null;
          for (const [n, text] of under?.transitions ?? []) if (!transitions.has(n)) transitions.set(n, text);
          await fluid(win, sample, width, next); // its first look also ends the transitions back to rest
          seen.set(stretch, { sample, hover: under?.looks, state });
        }
        const looks = sampled.map(({ width }, k) => seen.get(`${width} ${ranges[k + 1]?.width ?? END}`));
        return { ranges, sampled, perWidth: looks.map(l => l.sample), hover: twins ? looks.map(l => l.hover) : [], states: looks.map(l => l.state) };
      };
      // …and again with what scriptStarts found, twice at most: a look with a new start may show another. Six such
      // starts a page.
      let own = [], looked = await look(own);
      for (let again = 0; again < 2 && own.length < 6; again++) {
        const found = await scriptStarts(win, looked, 6 - own.length);
        if (!found.length) break;
        looked = await look(own = [...own, ...found]);
      }
      const { ranges, sampled, perWidth, hover } = looked;
      for (const [n, { src }] of files) {
        const node = structure.nodes[n], shown = node.attrs.src;
        if (shown === src) continue;
        node.attrs.src = src;
        if (!structure.assets.includes(src)) structure.assets.splice(structure.assets.indexOf(shown) + 1, 0, src); // in its place: the cap on files keeps the first ones
      }
      const rested = atRest(sliders, perWidth, structure.props), turning = new Map(rested.map(([row, does]) => [row, does]));
      await resize(win, sampled.at(-1).width); // the size the last sample had (clicks are probed there first)
      await delay(200);
      const findings = await observe(win, sampled, options, popups, consent, turning, rested.map(([row, , kept]) => [row, kept]));
      // What turns a track (behavior.mjs probeClicks): the control says so in the copy, the finding doesn't carry it.
      const turns = findings.filter(f => f.turns).map(f => [f.node, f.turns]);
      for (const f of findings) delete f.turns;
      const { open, controls } = await opened(win, sampled, perWidth, findings, transitions).catch(error => {
        console.warn('[wp-import] open looks not read', error?.message); // the copy without them: never the capture lost
        return { open: [], controls: [] };
      });
      // behavior.mjs probeClicks: the hidden content clicks opened, and the controls that opened it.
      const revealed = await run(win, () => { const r = globalThis.__sq.revealed; return { nodes: [...(r?.nodes ?? [])], by: [...(r?.by ?? [])] }; });
      revealed.by.forEach(sig => opening.add(sig));
      const finalUrl = contents.getURL();
      const nodes = compact({ nodes: structure.nodes, defaults: structure.defaults, uaSets: structure.uaSets,
        followsColor: structure.followsColor, perWidth, props: structure.props, inherited: INHERITED, hover, open, controls,
        transitions: [...transitions], revealed: revealed.nodes, tracks: turning, turns });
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

  // The shot, at most MAX_SHOT tall. One at a time: two pages painting at once slow each other's shots.
  async function shoot(win, width) {
    const full = await run(win, () => document.documentElement.scrollHeight);
    const height = Math.min(full, MAX_SHOT);
    const { data } = await win.webContents.debugger.sendCommand('Page.captureScreenshot',
      { format: 'png', optimizeForSpeed: true, captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
    const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
    return { ...image.getSize(), data: image.toBitmap(), capped: full > height };
  }

  // "Compare with live site" (needs-ai ledger cases 24–31): the live page and the copy side by side, shot at each
  // width and diffed; each area that differs is named by the copy's element there. Both are loaded anew at each width
  // — what a visitor with that window gets — one CSS pixel per pixel, answered (live), scrolled through and at rest
  // the way a capture does it. Resized instead, a page may sit in a state no visitor sees: themeisle.com's image CDN
  // picks each file by the size its image had before the resize (a card stayed small), and a browser keeps the larger
  // file of a `srcset` it has already loaded.
  async function compare(liveUrl, copyUrl, widths) {
    const wins = [];
    const open = async () => { const win = hiddenWindow(); wins.push(win); await win.loadURL('about:blank'); return win; }; // a first load: the size is set after one (resize)
    const shown = async (win, url, width, live) => {
      await resize(win, width);
      await withTimeout(win.loadURL(url), 60_000);
      const consent = live ? answerConsent(win.webContents, WORLD) : { ...IDLE, stop: async () => {} };
      await withTimeout(run(win, settle), 30_000);
      await quiet(win, consent);
      await consent.stop();
      await rest(win);
    };
    try {
      const [live, copy] = await Promise.all([open(), open()]);
      const out = [];
      for (const width of [...widths].sort((p, q) => p - q)) {
        await Promise.all([shown(live, liveUrl, width, true), shown(copy, copyUrl, width, false)]);
        const a = await shoot(live, width), b = await shoot(copy, width);
        const d = diffBitmaps(a, b);
        out.push({ width, mismatch: d.mismatch, capped: a.capped || b.capped, areas: d.areas.length ? await run(copy, nameAreas, d.areas) : [] });
      }
      return out;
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
    // One GET of the site's data API (app: siteContent.ts) with the capture session — the site's cookies, a browser's
    // headers: the answer as JSON (null: it isn't), and WordPress's paging headers. Stops with the import.
    async json(url) {
      const response = await captureSession().fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(60_000)]) });
      const text = new TextDecoder().decode(await responseBytes(response, MAX_JSON));
      let body = null;
      try { body = JSON.parse(text); } catch { /* a login wall, a challenge page */ }
      const header = name => Number(response.headers.get(name)) || undefined;
      return { status: response.status, body, total: header('x-wp-total'), pages: header('x-wp-totalpages') };
    },
    // The import was cancelled: its captures end with their windows, its downloads stop. The next import starts clean.
    cancel() { stop.abort(); stop = new AbortController(); capturing.forEach(close); },
  };
}
