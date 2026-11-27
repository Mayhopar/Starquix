// What the copy won't do (docs/plans/2026-11-25-wordpress-import-needs-ai-ledger.md): observed on the live page, never
// recognised by library. Like extract.mjs, page-side functions run in our isolated world: no imports, no closures —
// everything arrives as arguments. One MutationObserver records which element changed in which phase (and, while
// scrolling, at which scroll positions); capture.mjs sets the phase around its own steps.

/** The attributes whose changes are behavior (class and style toggles, disclosure state). */
export const WATCHED = ['class', 'style', 'hidden', 'open', 'aria-expanded', 'aria-hidden', 'aria-selected'];

/** Sets the phase: 'scroll' (capture scrolls through), 'quiet' (waiting for the page to settle, no input), 'still' (the
 *  last wait, no input), 'off' (resizes, clicks and our own changes: not observed at all). */
export function watch(phase, attrs) {
  const w = (globalThis.__sqWatch ??= { phase: 'off', seen: new Map(), loops: [] });
  if (w.observer) { // the changes not yet delivered belong to the phase they happened in
    w.record(w.observer.takeRecords());
    if (phase === 'off') w.observer.disconnect();
  }
  w.phase = phase;
  if (phase === 'off') return;
  const MEDIA = new Set(['IMG', 'PICTURE', 'SOURCE', 'VIDEO', 'AUDIO', 'IFRAME', 'CANVAS']); // loading, not behavior
  const QUIET_NODES = new Set(['SCRIPT', 'STYLE', 'LINK', 'NOSCRIPT', 'META', 'IFRAME']);
  const visible = n => (n.nodeType === 1 ? !QUIET_NODES.has(n.tagName) : n.nodeType === 3 && n.nodeValue.trim() !== '');
  w.record ??= list => {
    const now = performance.now(), at = Math.round(scrollY);
    for (const m of list) {
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (!el || el === document.documentElement || el === document.body || MEDIA.has(el.tagName) || el.closest('head')) continue;
      if (m.type === 'childList' && ![...m.addedNodes, ...m.removedNodes].some(visible)) continue;
      const what = m.type === 'attributes' ? m.attributeName : m.type === 'childList' ? 'content' : 'text';
      let rec = w.seen.get(el);
      if (!rec) w.seen.set(el, (rec = {}));
      const p = (rec[w.phase] ??= { first: now, last: now, changes: [], at: [], added: 0 });
      p.last = now;
      if (!p.changes.includes(what)) p.changes.push(what);
      if (p.at.length < 4 && !p.at.includes(at)) p.at.push(at);
      // How tall what arrived is: a screen or more is a page loaded at the end (infinite scroll), not a box filled in
      // once (related posts). The next page often lands just after the scroll-through, while capture waits.
      if (m.type === 'childList') for (const n of m.addedNodes) if (n.nodeType === 1) p.added += n.getBoundingClientRect().height;
    }
  };
  // What moves by itself, or with scrolling: changed in the last wait, more than once (≥ 1 s apart) while waiting to
  // settle, or at two scroll positions.
  w.restless ??= () => new Set([...w.seen].filter(([, r]) => r.still || (r.quiet && r.quiet.last - r.quiet.first >= 1000) || r.scroll?.at.length >= 2).map(([el]) => el));
  // An attribute written whole (null: taken off) — and one change of it, made on top of what the element says now: for
  // `class` the names that came and went, for `style` the declarations set and dropped. Never the whole value, which
  // also holds what belongs to the width it was read at (a theme's class on <body> by window size). Any other attribute
  // says one thing; so does a style a declaration of which can't be read back alone (a shorthand written with var()).
  w.put ??= (el, attr, value) => (value === null ? el.removeAttribute(attr) : el.setAttribute(attr, value));
  w.change ??= (el, attr, from, to) => {
    if (attr === 'class') {
      const names = v => new Set((v ?? '').split(/\s+/).filter(Boolean)), was = names(from), is = names(to);
      for (const c of was) if (!is.has(c)) el.classList.remove(c);
      for (const c of is) if (!was.has(c)) el.classList.add(c);
      return;
    }
    const read = v => { const probe = document.createElement('i'); if (v !== null) probe.setAttribute('style', v); return probe.style; };
    const was = read(from), is = read(to);
    if (attr !== 'style' || [was, is].some(style => [...style].some(p => !style.getPropertyValue(p)))) return w.put(el, attr, to);
    for (const p of was) if (!is.getPropertyValue(p)) el.style.removeProperty(p);
    for (const p of is) if (is.getPropertyValue(p) !== was.getPropertyValue(p) || is.getPropertyPriority(p) !== was.getPropertyPriority(p)) el.style.setProperty(p, is.getPropertyValue(p), is.getPropertyPriority(p));
  };
  w.observer ??= new MutationObserver(w.record);
  w.observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attrs });
}

/** Animations that loop forever (a spinner, a marquee): steady() stops them, so they're noted first. */
export function loops() {
  const w = globalThis.__sqWatch;
  for (const a of document.getAnimations()) {
    const el = a.effect?.target;
    if (el && a.playState === 'running' && a.effect.getTiming().iterations === Infinity) w.loops.push({ el, name: a.animationName || '' });
  }
}

/** The wait with no input, `least` ms of it: which tracks (extract.mjs tracks) turn by themselves, and how often (growth
 *  ledger, R29) — as [row, ms between two turns]. A track seen to turn once is waited for until it turns again, `most`
 *  ms in all: one turn says nothing of how often. */
export async function selfTurns(least, most) {
  const { rows = [], rest } = globalThis.__sq ?? {};
  const began = performance.now(), last = rows.map(t => rest(t).at), seen = rows.map(() => []);
  while (performance.now() - began < least || (seen.some(times => times.length === 1) && performance.now() - began < most)) {
    await new Promise(r => setTimeout(r, 100));
    rows.forEach((t, k) => { const at = rest(t).at; if (at !== last[k]) { last[k] = at; seen[k].push(performance.now()); } });
  }
  return rows.flatMap((t, k) => (seen[k].length > 1 ? [[t.n, Math.round((seen[k][1] - seen[k][0]) / 100) * 100]] : []));
}

/** Clicks what a script answers to — ARIA toggles, buttons outside forms, `href="#"` links, and whatever else the page
 *  marks as clickable (`cursor: pointer` of its own) that is no link to a page and no form's control: a menu button is
 *  often a plain <div> — at this width, one at a time, and reports what each click changed. A signature in `skip` was
 *  probed on an earlier page: reported (`probed: false`), not clicked. An element that changes by itself or with
 *  scrolling (seen while capture waited and scrolled, or in a look before the first click) is never a click's doing: a
 *  slider ticking, or a sticky header reacting to the scroll a click caused, isn't its effect.
 *  A click after which a track (extract.mjs tracks) rests on another slide turns that track (growth ledger, R20–R23):
 *  pressed once more, it says whether it steps (`turns: '+1'`) or goes to one slide (`'2'`) — in the copy the layout's
 *  script does that, so nothing else of the click is kept. `kept`: per track, [its row, the slides the copy holds, in
 *  the copy's order] (tracks.mjs). `max`: controls, not counting a dot told from its sibling. */
export async function probeClicks(skip, max, wait, attrs, kept = [], budget = 25_000) {
  const began = performance.now();
  globalThis.__sq?.adopt(); // what a script made anew since the last look is what it took out (extract.mjs)
  const SEL = '[aria-expanded], [aria-controls], [aria-haspopup], [role="tab"], button, a[href="#"], a[href^="javascript:"]';
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }); };
  const text = el => (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
  const outermost = els => { // the ones no other one contains
    const set = new Set(els);
    return els.filter(el => { for (let p = el.parentElement; p; p = p.parentElement) if (set.has(p)) return false; return true; });
  };
  const NOT = 'a[href]:not([href="#"]):not([href^="javascript:"]), form, label, summary, video, audio, iframe';
  const marked = el => getComputedStyle(el).cursor === 'pointer' && getComputedStyle(el.parentElement).cursor !== 'pointer' && !el.closest(NOT);
  const isControl = el => (el.matches(SEL) ? !el.form : marked(el)) && el.closest('[data-sq-n]') && shown(el);
  const all = outermost([...document.body.querySelectorAll('*')].filter(isControl));
  const known = new Set(all); // every control seen so far, at rest or inside something open
  const sig = el => [el.tagName, el.id, [...el.classList].slice(0, 4).join('.'), text(el).slice(0, 40)].join('|');
  const numbered = el => +el.closest('[data-sq-n]').getAttribute('data-sq-n');
  const out = [];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const built = n => n.nodeType === 1 && !/^(SCRIPT|STYLE|LINK|NOSCRIPT|META)$/.test(n.tagName); // an <iframe> that arrives is content (a video in a lightbox)
  // What changed while act() ran and after: the elements (`changed`), what each watched attribute was before (`was`) and
  // where elements came or went (`grown`). `settle`: wait on until the page has been still for 150 ms (a panel that
  // slides open for 400 ms), 1.2 s at most. What moves by itself is never a click's doing.
  const changes = async (act, settle) => {
    const changed = new Set(), was = new Map(), grown = new Set();
    let last = 0;
    const record = list => { for (const m of list) {
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (!t || restless.has(t)) continue;
      last = performance.now();
      if (m.type === 'attributes') { const old = was.get(t) ?? was.set(t, new Map()).get(t); if (!old.has(m.attributeName)) old.set(m.attributeName, m.oldValue); }
      else if (m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].some(built)) grown.add(t);
      if (t !== document.documentElement && !(t === document.body && m.type === 'attributes')) changed.add(t);
    } };
    const mo = new MutationObserver(record);
    mo.observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attrs, attributeOldValue: true });
    const start = performance.now();
    act();
    await sleep(wait);
    while (settle && performance.now() - last < 150 && performance.now() - start < 1200) await sleep(50);
    record(mo.takeRecords());
    mo.disconnect();
    return { changed, was, grown };
  };
  const { change, put } = globalThis.__sqWatch;
  const restless = globalThis.__sqWatch.restless(); // moving by itself, or with scrolling (a click may scroll)
  /** Every watched attribute a click left written differently: on which element, what it was, what it is now. */
  const setsOf = did => [...did.was].flatMap(([t, old]) => [...old].map(([attr, before]) => ({ t, attr, before, now: t.getAttribute(attr) })))
    .filter(x => x.now !== x.before);
  const undo = sets => sets.forEach(x => change(x.t, x.attr, x.now, x.before));
  // Is the page back as it was before these attributes changed (ledger L22)? By what shows, not how it is written: a
  // script that closes a panel leaves `style="display: none;"` where the stylesheet alone hid it. And by the page as a
  // whole, not each attribute on its own element: a class on <body> changes only what is under it, and a state written
  // twice (Astra's phone menu: a class on <body>, and the same inline on the menu) makes each redundant alone.
  // `moved(sets)`: the parts that look different with all the changes taken back for a moment — read where a
  // transition they start ends (at its first instant a panel that slides shut still looks open). The elements that
  // hold the attributes are looked at whole; everything else the changes can reach (the holders' siblings and all
  // under those: the whole page, for <body>) only when no holder differs, or when `all` are asked for.
  // shortcut: those other parts are compared by SHOWS, not by every property — it stands in for them at a sixteenth of
  // the cost; a part that only changes otherwise (a border, a shadow) under a holder that looks the same is not seen.
  const SHOWS = ['display', 'visibility', 'opacity', 'transform', 'height', 'max-height', 'width', 'top', 'right', 'bottom', 'left', 'position', 'overflow-y', 'clip-path', 'color', 'background-color'];
  const moved = (sets, all) => {
    const held = sets.map(x => x.t.getAttribute(x.attr));
    if (held.every((v, k) => v === sets[k].before)) return [];
    const holders = new Set(sets.map(x => x.t)), running = new Set(document.getAnimations());
    const settle = () => { void document.body.offsetWidth; for (const a of document.getAnimations()) if (!running.has(a)) { try { a.finish(); } catch { a.cancel(); } } };
    // A part that doesn't show (no box, hidden, see-through, or off the side of the window — a shut drawer and all in it)
    // looks the same whatever is written on it: Astra picks its drawer's content inline on the first opening and leaves it.
    // Nor do its custom properties count: a variable shows nothing by itself, only on the parts that use it — GeneratePress
    // leaves `--gb-menu-offset` on its menu bar for good, and its shut menu counted as never shut.
    const look = (t, which) => {
      const r = t.getBoundingClientRect();
      if (!shown(t) || r.right <= 0 || r.left >= innerWidth) return '';
      const cs = getComputedStyle(t); return (which ?? [...cs].filter(p => !p.startsWith('--'))).map(p => cs.getPropertyValue(p)).join('|');
    };
    const whole = [...holders].map(t => look(t));
    undo(sets);
    settle();
    const out = [...holders].filter((t, k) => look(t) !== whole[k]);
    const others = all || !out.length ? [...new Set(sets.map(x => x.t.parentElement ?? x.t))].flatMap(root => [...root.querySelectorAll('[data-sq-n]')]).filter(t => !holders.has(t)) : [];
    const back = others.map(t => look(t, SHOWS));
    sets.forEach((x, k) => put(x.t, x.attr, held[k]));
    settle();
    return [...out, ...new Set(others.filter((t, k) => look(t, SHOWS) !== back[k]))];
  };
  const atRest = sets => !moved(sets).length;
  // Where a click acts: the innermost of the parts it changed the look of — not the ones that only grew around them,
  // nor an element that merely holds the state (<body>).
  const innermost = parts => {
    const around = new Set();
    for (const t of parts) for (let p = t.parentElement; p && !around.has(p); p = p.parentElement) around.add(p);
    return parts.filter(t => !around.has(t));
  };
  let looked = false;
  const probes = [];
  const idle = []; // clicked, and nothing changed
  const click = c => { try { c.click(); } catch { /* the page's handler failed: nothing to rebuild */ } };
  // Tracks: where each rests, a turn read where it ends — just before a click and at once after it, with nothing in
  // between: a row that turns by itself is on another slide a moment later whatever was clicked. (A slider whose
  // script only starts its turn later isn't told: its controls stay clicks to rebuild.)
  const { rows = [], rest, said } = globalThis.__sq ?? {};
  const slides = new Map(kept), tracks = rows.filter(t => slides.has(t.n));
  const places = () => tracks.map(t => {
    for (const a of rest(t).row?.getAnimations({ subtree: true }) ?? []) { try { a.finish(); } catch { a.cancel(); } }
    return rest(t);
  });
  const press = async c => { let from, to; const did = await changes(() => { from = places(); click(c); to = places(); }, true); return { did, from, to }; };
  // A control turns the track nearest to it, as the copy's script will take it: the first one inside the smallest
  // part around the control that has one.
  const nearest = el => {
    const here = tracks.map(t => rest(t).row);
    for (let p = el.parentElement; p; p = p.parentElement) { const k = here.findIndex(row => row && p.contains(row)); if (k >= 0) return tracks[k]; }
  };
  // How far a turn went, in slides. A row with copies of its slides turns endlessly: every place is one of `period`,
  // and the nearer way round is the way it went.
  const mod = (x, m) => ((x % m) + m) % m;
  const way = (t, d) => { if (slides.get(t.n).length === t.count) return d; const m = mod(d, t.period); return m > t.period / 2 ? m - t.period : m; };
  const step = d => (d > 0 ? '+' : '') + d;
  // Which of the copy's slides the one in front is: itself, or — a copy a script made of one — the slide that says the same.
  const slideOf = (t, front) => {
    const own = slides.get(t.n).indexOf(+(front?.getAttribute('data-sq-n') ?? -1)), says = own < 0 && front ? said(front) : '';
    return own >= 0 || !front ? own : slides.get(t.n).findIndex(n => { const el = document.querySelector(`[data-sq-n="${n}"]`); return el && said(el) === says; });
  };
  const measured = new Set(); // the controls a press of their own told about
  const told = new Map(); // control → what it turns its track to, known without one
  let tried = 0;
  for (const el of all) {
    if (performance.now() - began > budget || tried >= max) break; // out of time or controls: what was clicked so far is the answer (no click outlives the probe)
    if (!el.isConnected || !shown(el) || told.has(el)) continue; // an earlier click hid it, or told what it does
    tried++;
    const s = sig(el), node = numbered(el);
    if (skip.includes(s)) { out.push({ kind: 'click', node, sig: s, probed: false }); continue; }
    if (!looked) { (await changes(() => {}, false)).changed.forEach(t => restless.add(t)); looked = true; }
    // Each element that moved by itself was seen doing so: only those are left out (a sticky header is restless; the
    // menu inside it that the click opens is not).
    const first = await press(el), did = first.did;
    const j = first.to.findIndex((now, k) => now.at !== first.from[k].at);
    if (j >= 0) { // it turned a track: pressed once more, to tell an arrow from a dot
      const t = tracks[j], went = p => way(t, p.to[j].at - p.from[j].at);
      const again = await press(el);
      let turns; // (none: not the track the copy's script would take, or neither a step nor a slide — a click to rebuild)
      if (nearest(el) === t && !went(again)) {
        // The same slide both times: its dot — and its same-tag siblings are the other slides' dots, in step with it.
        const to = slideOf(t, again.to[j].front);
        const dots = [...(el.parentElement?.children ?? [])].filter(c => c.tagName === el.tagName && isControl(c)), k = dots.indexOf(el);
        if (k > 0 && to > 0 && to % k === 0) dots.forEach((c, n) => { if (!measured.has(c) && c !== el && n * to / k < slides.get(t.n).length) told.set(c, String(n * to / k)); });
        if (to >= 0) turns = String(to);
      } else if (nearest(el) === t && went(again) === went(first)) {
        // Another step of the same size: an arrow — and a control around it that did nothing at rest (back, at the
        // start of a row that ends) is tried again now that the row is turned.
        turns = step(went(first));
        for (const c of idle.filter(c => nearest(c) === t && !told.has(c) && c.isConnected && shown(c)).slice(0, 3)) {
          if (performance.now() - began > budget) break;
          const back = went(await press(c));
          if (back && went(await press(c)) === back) told.set(c, step(back));
        }
      }
      measured.add(el);
      out.push({ kind: 'click', node, sig: s, probed: true, changed: did.changed.size, ...(turns ? { turns } : {}) });
      continue;
    }
    const changed = [...did.changed];
    // What the click set: each watched attribute it left written differently — when that shows anywhere. Set again,
    // it is the click's look (openLooks). `acts`: where.
    let sets = setsOf(did);
    const acts = innermost(moved(sets, true));
    if (!acts.length) sets = [];
    // What is on screen now, read before the click is put back (a click that re-renders much: the first 200).
    const seen = changed.filter(t => t !== el && t.isConnected && shown(t)).slice(0, 200).map(t => ({ t, words: text(t),
      links: [...t.querySelectorAll('a[href]')].slice(0, 20).map(a => `${text(a).slice(0, 60)} → ${a.getAttribute('href').slice(0, 200)}`) }));
    // What the click opened that the page at rest hides (`display: none` in the last sample) would not be in the copy
    // at all — a menu's panel, an FAQ's answer. Their numbers, so compact keeps them: hidden there, but not lost.
    const { sample, props } = globalThis.__sq ?? {};
    const di = props?.indexOf('display');
    for (const t of changed) {
      if (!t.isConnected || !sample) continue;
      for (const d of [t, ...[...t.querySelectorAll('[data-sq-n]')].slice(0, 2000)]) {
        const n = d.getAttribute('data-sq-n');
        if (n === null || sample[n]?.s[di] !== 'none' || getComputedStyle(d).display === 'none') continue;
        (globalThis.__sq.revealed ??= { nodes: new Set(), by: new Set() }).nodes.add(+n);
        globalThis.__sq.revealed.by.add(s); // this control opens content: capture.mjs clicks it on every page
      }
    }
    // What shows only now — the open panel's own controls: its close button, the submenus inside a phone menu. Each is
    // clicked while the panel is open (four at most). One that puts the panel back is its way back; one that changes
    // something of its own is a control like any other, clickable wherever its panel's control is (`under`).
    const around = () => { let scope = el; while (scope.parentElement && !acts.every(t => scope.contains(t))) scope = scope.parentElement; return scope; };
    const inner = [];
    let closer;
    if (sets.length) {
      const mine = new Set(sets.map(x => x.t));
      for (const c of outermost([...around().querySelectorAll('*')].filter(c => !known.has(c) && !el.contains(c) && isControl(c))).slice(0, 4)) {
        if (performance.now() - began > budget) break;
        known.add(c);
        if (atRest(sets)) { await changes(() => click(el), true); if (atRest(sets)) break; } // closed meanwhile: open it for this one
        const then = await changes(() => click(c), true);
        if (atRest(sets)) { closer ??= c; continue; }
        const its = setsOf(then).filter(x => !mine.has(x.t));
        if (atRest(its)) continue;
        await changes(() => click(c), true);
        const undone = atRest(its);
        if (!undone) undo(its);
        let scope = c;
        while (scope.parentElement && !its.every(x => scope.contains(x.t))) scope = scope.parentElement;
        if ([...then.grown].some(t => scope.contains(t))) continue;
        inner.push({ el: c, node: numbered(c), s: sig(c), changed: [], seen: [], sets: its, pick: !undone, back: undefined, under: node });
      }
    }
    // Put it back: most toggles close on a second click or Escape. One the second click doesn't bring back to rest is
    // a pick (a tab): the way back is another control — tried: the ones around it that did nothing at rest (the tab
    // already picked), three at most. No way back found: what the click changed is taken back, so the next click starts
    // from rest.
    // shortcut: something else that changed while the click settled and stayed changed (a widget loading elsewhere)
    // makes a toggle look like a pick; told apart again when a site shows it.
    let pick = false, back = closer;
    if (changed.length || sets.length) {
      if (!sets.length || !atRest(sets)) await changes(() => { click(el); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }, true); // (its own close button may have closed it already)
      if (!atRest(sets)) {
        pick = true;
        const scope = around();
        let rested = false;
        for (const c of idle.filter(c => scope.contains(c) && c.isConnected && shown(c)).slice(0, 3)) {
          if (performance.now() - began > budget) break;
          await changes(() => click(c), true);
          if ((rested = atRest(sets))) { back = c; break; }
        }
        if (!rested) undo(sets);
      }
    } else idle.push(el);
    // A click that also built or removed elements where it acts can't be set again: nothing to replay.
    const scope = around();
    if ([...did.grown].some(t => scope.contains(t))) sets = [];
    probes.push({ el, node, s, changed, seen, sets, pick, back }, ...inner);
  }
  // An element that changed after clicks on two or more controls wasn't one click's doing: a carousel that started
  // ticking, a header following the page. What's left is each click's own.
  const times = new Map();
  for (const p of probes) for (const t of new Set(p.changed)) times.set(t, (times.get(t) ?? 0) + 1);
  const own = t => times.get(t) === 1;
  const number = t => (t === document.documentElement ? -1 : t.hasAttribute('data-sq-n') ? +t.getAttribute('data-sq-n') : null);
  for (const [el, turns] of told) out.push({ kind: 'click', node: numbered(el), sig: sig(el), probed: true, changed: 0, turns });
  for (const { el, node, s, changed, seen, sets, pick, back, under } of probes) {
    if (told.has(el)) continue;
    // What the click showed: what was on screen after it inside the smallest ancestor holding all its own changes (an
    // FAQ item, the slider it turns, the tabs and their panels, the menu it opens), outermost first: their links, and
    // their words unless the links say it all (a menu).
    const mine = changed.filter(t => t !== el && own(t));
    let scope = el.parentElement;
    while (scope && !mine.every(t => scope.contains(t))) scope = scope.parentElement;
    const shownThen = mine.length ? seen.filter(x => scope?.contains(x.t)) : [];
    const top = new Set(outermost(shownThen.map(x => x.t)));
    const parts = shownThen.filter(x => top.has(x.t));
    const links = parts.flatMap(x => x.links).slice(0, 20);
    const words = parts.map(x => x.words).filter(Boolean).join(' / ');
    const rest = links.reduce((w, l) => w.replace(l.split(' → ')[0], ''), words).replace(/[\s/]+/g, '');
    const content = [rest ? words.slice(0, 1000) : '', ...links].filter(Boolean).join('\n').slice(0, 1500);
    // `sets`: [node (-1: <html>), attribute, its value after the click (null: gone), and before it] — for openLooks; `pick`, `back`: how it closes.
    const record = sets.map(x => [number(x.t), x.attr, x.now, x.before]).filter(([n]) => n !== null);
    const way = back?.closest('[data-sq-n]')?.getAttribute('data-sq-n');
    out.push({ kind: 'click', node, sig: s, probed: true, changed: changed.filter(own).length, ...(content ? { content } : {}),
      ...(record.length ? { sets: record, pick, ...(way ? { back: +way } : {}), ...(under === undefined ? {} : { under }) } : {}) });
  }
  return out;
}

/** What each control's click looks like at this width (growth ledger, L): what it changed in each attribute (probeClicks
 *  `sets`: [node, attribute, after, before]) is changed again — no click, none of the page's scripts — and what then
 *  differs from the page at rest is read on the parts the change can reach (the changed elements, their siblings and
 *  everything under those: `.open + .panel`), as [node, prop, value, the control], with each such part's transition.
 *  Then the attributes are written back as they were. */
export function openLooks(recs) {
  const { props, value, adopt } = globalThis.__sq, { change, put } = globalThis.__sqWatch;
  adopt();
  const find = n => (n < 0 ? document.documentElement : document.querySelector(`[data-sq-n="${n}"]`));
  const finish = () => { void document.body.offsetWidth; for (const a of document.getAnimations()) { try { a.finish(); } catch { a.cancel(); } } }; // a transition is read where it ends
  const read = el => { const cs = getComputedStyle(el), map = el.computedStyleMap(); return props.map(p => value(p, cs, map, el)); };
  const rest = new Map();
  const looks = [], transitions = [];
  for (const { by, sets } of recs) {
    const targets = sets.map(([n, attr, to, from]) => ({ el: find(n), attr, from, to })).filter(x => x.el);
    const parts = new Set(targets.flatMap(x => [...(x.el.parentElement ?? x.el).querySelectorAll('[data-sq-n]')]));
    for (const el of parts) if (!rest.has(el)) rest.set(el, read(el));
    const held = targets.map(x => x.el.getAttribute(x.attr));
    targets.forEach(x => change(x.el, x.attr, x.from, x.to));
    finish();
    for (const el of parts) {
      const was = rest.get(el), cs = getComputedStyle(el), map = el.computedStyleMap(), n = +el.getAttribute('data-sq-n');
      let any = false;
      props.forEach((p, k) => { const v = value(p, cs, map, el); if (v !== was[k]) { looks.push([n, k, v, by]); any = true; } });
      if (any) transitions.push([n, cs.transition]);
    }
    targets.forEach((x, j) => put(x.el, x.attr, held[j]));
    finish();
  }
  return { looks, transitions };
}

/** The findings so far: what changed by itself or with scrolling, endless animations, scroll pins, forms. Each points at
 *  its IR node (the nearest numbered element still in the page). */
export function collect() {
  const w = globalThis.__sqWatch;
  if (!w) return [];
  w.observer?.disconnect();
  const node = el => { const n = el?.isConnected ? el.closest('[data-sq-n]') : null; return n ? +n.getAttribute('data-sq-n') : -1; };
  const out = [];
  for (const [el, rec] of w.seen) {
    const n = node(el);
    if (n < 0) continue;
    // Motion: changed while nothing happened — in the last wait, or more than once (≥ 1 s apart) while waiting to
    // settle (once is content arriving late). Scroll: changed at two or more scroll positions, or got a screen of
    // content or more while capture scrolled through or just after (infinite scroll's next page lands either way).
    // Once and small is a lazy load or an entrance: the copy has its end state.
    const still = rec.still ?? (rec.quiet && rec.quiet.last - rec.quiet.first >= 1000 ? rec.quiet : null);
    if (still) out.push({ kind: 'motion', node: n, changes: still.changes });
    else if (rec.scroll?.at.length >= 2) out.push({ kind: 'scroll', node: n, changes: rec.scroll.changes });
    else if ((rec.scroll?.added ?? 0) + (rec.quiet?.added ?? 0) >= innerHeight) out.push({ kind: 'scroll', node: n, changes: ['content'] });
  }
  for (const { el, name } of w.loops) { const n = node(el); if (n >= 0) out.push({ kind: 'motion', node: n, loop: name }); }
  for (const el of document.querySelectorAll('[data-sq-pinned]')) { const n = node(el); if (n >= 0) out.push({ kind: 'scroll', node: n, pin: true }); }
  for (const f of document.forms) {
    const n = node(f);
    if (n < 0) continue;
    const fields = [...new Set([...f.elements].map(e => (e.tagName === 'INPUT' ? e.type : e.tagName.toLowerCase()))
      .filter(t => !/^(hidden|submit|button|reset|image|fieldset|object|output)$/.test(t)))].slice(0, 20);
    out.push({ kind: 'form', node: n, form: { method: (f.method || 'get').toUpperCase(), action: f.action.slice(0, 300), fields } });
  }
  return out;
}

/** Compare: the copy's element at each area's centre (scrolled into view) — the innermost one that covers half the
 *  area — as tag, id and name (aria-label, else its first words); the app names it the way it names every part. */
export function nameAreas(areas) {
  return areas.map(a => {
    scrollTo({ top: Math.max(0, a.y + a.h / 2 - innerHeight / 2), behavior: 'instant' }); // not a smooth theme's glide: scrollY is read next
    let el = document.elementFromPoint(Math.min(a.x + a.w / 2, innerWidth - 1), a.y + a.h / 2 - scrollY);
    for (; el && el !== document.body && el.parentElement; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      if (r.width * r.height >= 0.5 * a.w * a.h) break;
    }
    if (!el || el === document.body) return a;
    const name = (el.getAttribute('aria-label') || el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    return { ...a, part: { tag: el.tagName.toLowerCase(), id: el.id, name } };
  });
}
