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

/** Clicks what a script answers to — ARIA toggles, buttons outside forms, `href="#"` links, and whatever else the page
 *  marks as clickable (`cursor: pointer` of its own) that is no link to a page and no form's control: a menu button is
 *  often a plain <div> — at this width, one at a time, and reports what each click changed. A signature in `skip` was
 *  probed on an earlier page: reported (`probed: false`), not clicked. An element that changes by itself or with
 *  scrolling (seen while capture waited and scrolled, or in a look before the first click) is never a click's doing: a
 *  slider ticking, or a sticky header reacting to the scroll a click caused, isn't its effect. */
export async function probeClicks(skip, max, wait, attrs, budget = 25_000) {
  const began = performance.now();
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
  const all = outermost([...document.body.querySelectorAll('*')].filter(isControl)).slice(0, max);
  const known = new Set(all); // every control seen so far, at rest or inside something open
  const sig = el => [el.tagName, el.id, [...el.classList].slice(0, 4).join('.'), text(el).slice(0, 40)].join('|');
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
  const restless = new Set([...(globalThis.__sqWatch?.seen ?? [])] // moving by itself, or with scrolling (a click may scroll)
    .filter(([, r]) => r.still || (r.quiet && r.quiet.last - r.quiet.first >= 1000) || r.scroll?.at.length >= 2).map(([el]) => el));
  // Is the attribute back as it was? By what it does, not how it is written: a script that closes a panel leaves
  // `style="display: none;"` where the stylesheet alone hid it before, or a class it marks things with once. So where
  // the text differs, the element is looked at with the old value put in for a moment: the same look is the same state.
  const put = (t, attr, v) => (v === null ? t.removeAttribute(attr) : t.setAttribute(attr, v));
  const look = t => { const cs = getComputedStyle(t); return [...cs].map(p => cs.getPropertyValue(p)).join('|'); };
  const rested = x => {
    const now = x.t.getAttribute(x.attr);
    if (now === x.before) return true;
    const mine = look(x.t);
    put(x.t, x.attr, x.before);
    const then = look(x.t);
    put(x.t, x.attr, now);
    return mine === then;
  };
  /** Every watched attribute a click touched: on which element, what it was, what it is now. */
  const setsOf = did => [...did.was].flatMap(([t, old]) => [...old].map(([attr, before]) => ({ t, attr, before, now: t.getAttribute(attr) })));
  let looked = false;
  const probes = [];
  const idle = []; // clicked, and nothing changed
  const click = c => { try { c.click(); } catch { /* the page's handler failed: nothing to rebuild */ } };
  for (const el of all) {
    if (performance.now() - began > budget) break; // out of time: what was clicked so far is the answer (no click outlives the probe)
    if (!el.isConnected || !shown(el)) continue; // an earlier click hid it
    const s = sig(el), node = +el.closest('[data-sq-n]').getAttribute('data-sq-n');
    if (skip.includes(s)) { out.push({ kind: 'click', node, sig: s, probed: false }); continue; }
    if (!looked) { (await changes(() => {}, false)).changed.forEach(t => restless.add(t)); looked = true; }
    // Each element that moved by itself was seen doing so: only those are left out (a sticky header is restless; the
    // menu inside it that the click opens is not).
    const did = await changes(() => click(el), true);
    const changed = [...did.changed];
    // What the click set: each watched attribute that ended other than it was. Set again, it is the click's look
    // (openLooks).
    let sets = setsOf(did).filter(x => !rested(x));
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
    const around = () => { let scope = el; while (scope.parentElement && !sets.every(x => scope.contains(x.t))) scope = scope.parentElement; return scope; };
    const inner = [];
    let closer;
    if (sets.length) {
      const mine = new Set(sets.map(x => x.t));
      for (const c of outermost([...around().querySelectorAll('*')].filter(c => !known.has(c) && !el.contains(c) && isControl(c))).slice(0, 4)) {
        if (performance.now() - began > budget) break;
        known.add(c);
        if (sets.every(rested)) { await changes(() => click(el), true); if (sets.every(rested)) break; } // closed meanwhile: open it for this one
        const then = await changes(() => click(c), true);
        if (sets.every(rested)) { closer ??= c; continue; }
        let its = setsOf(then).filter(x => !mine.has(x.t) && !rested(x));
        if (!its.length) continue;
        await changes(() => click(c), true);
        const undone = its.filter(rested);
        if (undone.length) its = undone; else for (const x of its) put(x.t, x.attr, x.before);
        let scope = c;
        while (scope.parentElement && !its.every(x => scope.contains(x.t))) scope = scope.parentElement;
        if ([...then.grown].some(t => scope.contains(t))) continue;
        inner.push({ el: c, node: +c.closest('[data-sq-n]').getAttribute('data-sq-n'), s: sig(c), changed: [], seen: [], sets: its, pick: !undone.length, back: undefined, under: node });
      }
    }
    // Put it back: most toggles close on a second click or Escape — and what the second click undid is what the first
    // one did: anything else that changed meanwhile (a widget loading elsewhere on the page) was not the click's. One
    // that undoes nothing is a pick (a tab): the way back is another control — tried: the ones around it that did
    // nothing at rest (the tab already picked), three at most. No way back found: the attributes are set back as they
    // were, so the next click starts from rest.
    const atRest = () => sets.every(rested);
    let pick = false, back = closer;
    if (changed.length || sets.length) {
      if (!sets.length || !atRest()) await changes(() => { click(el); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }, true); // (its own close button may have closed it already)
      const undone = sets.filter(rested);
      if (undone.length) sets = undone;
      else if (sets.length) {
        pick = true;
        const scope = around();
        for (const c of idle.filter(c => scope.contains(c) && c.isConnected && shown(c)).slice(0, 3)) {
          await changes(() => click(c), true);
          if (atRest()) { back = c; break; }
        }
        if (!atRest()) for (const x of sets) put(x.t, x.attr, x.before);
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
  for (const { el, node, s, changed, seen, sets, pick, back, under } of probes) {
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
    // `sets`: [node (-1: <html>), attribute, its value after the click (null: gone)] — for openLooks; `pick`, `back`: how it closes.
    const record = sets.map(x => [number(x.t), x.attr, x.now]).filter(([n]) => n !== null);
    const way = back?.closest('[data-sq-n]')?.getAttribute('data-sq-n');
    out.push({ kind: 'click', node, sig: s, probed: true, changed: changed.filter(own).length, ...(content ? { content } : {}),
      ...(record.length ? { sets: record, pick, ...(way ? { back: +way } : {}), ...(under === undefined ? {} : { under }) } : {}) });
  }
  return out;
}

/** What each control's click looks like at this width (growth ledger, L): the attributes it set (probeClicks `sets`) are
 *  set again — no click, none of the page's scripts — and what then differs from the page at rest is read on the parts
 *  the change can reach (the changed elements, their siblings and everything under those: `.open + .panel`), as
 *  [node, prop, value, the control], with each such part's transition. Then the attributes are put back. */
export function openLooks(recs) {
  const { props, value } = globalThis.__sq;
  const find = n => (n < 0 ? document.documentElement : document.querySelector(`[data-sq-n="${n}"]`));
  const finish = () => { void document.body.offsetWidth; for (const a of document.getAnimations()) { try { a.finish(); } catch { a.cancel(); } } }; // a transition is read where it ends
  const read = el => { const cs = getComputedStyle(el), map = el.computedStyleMap(); return props.map(p => value(p, cs, map)); };
  const put = (el, attr, v) => (v === null ? el.removeAttribute(attr) : el.setAttribute(attr, v));
  const rest = new Map();
  const looks = [], transitions = [];
  for (const { by, sets } of recs) {
    const targets = sets.map(([n, attr, v]) => ({ el: find(n), attr, v })).filter(x => x.el);
    const parts = new Set(targets.flatMap(x => [...(x.el.parentElement ?? x.el).querySelectorAll('[data-sq-n]')]));
    for (const el of parts) if (!rest.has(el)) rest.set(el, read(el));
    const before = targets.map(x => x.el.getAttribute(x.attr));
    targets.forEach(x => put(x.el, x.attr, x.v));
    finish();
    for (const el of parts) {
      const was = rest.get(el), cs = getComputedStyle(el), map = el.computedStyleMap(), n = +el.getAttribute('data-sq-n');
      let any = false;
      props.forEach((p, k) => { const v = value(p, cs, map); if (v !== was[k]) { looks.push([n, k, v, by]); any = true; } });
      if (any) transitions.push([n, cs.transition]);
    }
    targets.forEach((x, j) => put(x.el, x.attr, before[j]));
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
