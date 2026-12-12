// Usage counts, sent to our own collector only after the user says yes (TELEMETRY.md lists every field). Does nothing
// unless the build names a collector, which only release builds do, so dev, tests and e2e never send or store anything.
// Opt-in only (owner, 2026-12-12): nothing is counted, stored for counting or sent before a yes.
const KEY = 'sq:numbers';
const WEEK = 7 * 86_400_000;
/** The question's copy version. Bump it when what is sent changes: everyone who said yes is asked again. */
const COPY = 1;

interface NumbersState {
  installedAt: number; share: boolean | null; copy?: number; id?: string; once: string[]; weekly: Record<string, number>;
  forget?: string[]; // install numbers the collector has not yet confirmed deleting
}

// SQ_NUMBERS=off (the desktop preload passes it on) turns everything off: e2e runs of a tagged build count nothing.
const collector = () => ((globalThis as { sqDesktop?: { numbersOff?: boolean } }).sqDesktop?.numbersOff ? null
  : (import.meta.env.VITE_SQ_NUMBERS_URL as string | undefined) || null);
/** This build counts: only then are the question and the switch shown. */
export const hasCollector = () => !!collector();

/** Only what is stored: after a no that is the answer and any numbers waiting to be deleted. */
function stored(): Partial<NumbersState> {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? ''); if (s && typeof s === 'object') return s; } catch { /* first run */ }
  return {};
}
const read = (): NumbersState => ({ installedAt: Date.now(), share: null, once: [], weekly: {}, ...stored() });
/** false when storage is full or blocked: a count must never break the publish or AI run that called it. */
const write = (s: Partial<NumbersState>) => { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } };
const on = (s: NumbersState) => !!collector() && s.share === true && s.copy === COPY && !!s.id;
/** The user said yes to the current copy: counts go out. */
export const sharing = () => on(read());
const weeksIn = (s: NumbersState) => Math.floor((Date.now() - s.installedAt) / WEEK);

/** ISO-8601 week, e.g. 2026-W50: the install week every event carries. */
export function isoWeek(ms: number): string {
  const d = new Date(ms); d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7)); // the Thursday decides the week's year
  const week = Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function os(): string {
  const ua = navigator.userAgent;
  return /Mac/.test(ua) ? 'mac' : /Win/.test(ua) ? 'windows' : /Linux|X11/.test(ua) ? 'linux' : 'other';
}

function send(s: NumbersState, name: string) {
  const url = collector();
  if (!url || !on(s)) return;
  const body = JSON.stringify({ name, install: s.id, cohort: isoWeek(s.installedAt), week: weeksIn(s), version: import.meta.env.VITE_SQ_VERSION,
    os: os(), surface: 'desktop' });
  // text/plain keeps it a simple request (no preflight). A failed send is dropped: these are counts, not records.
  const sending = fetch(url, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {});
  inFlight.add(sending); void sending.finally(() => inFlight.delete(sending));
}
/** Counts still on their way. A forget waits for them: sent first, it could land before them and miss their rows. */
const inFlight = new Set<Promise<unknown>>();

/** Every time it happens. */
export function count(name: string) { send(read(), name); }

/** Once per install. */
export function countOnce(name: string) {
  const s = read(); if (!on(s) || s.once.includes(name)) return;
  s.once.push(name); if (write(s)) send(s, name); // unremembered, it would be sent again
}

/** Once per install per week since install: counts installs, not clicks. */
export function countWeekly(name: string) {
  const s = read(); const week = weeksIn(s); if (!on(s) || s.weekly[name] === week) return;
  s.weekly[name] = week; if (write(s)) send(s, name);
}

/** Ask the collector to delete each waiting install number's rows; a number is dropped only after its 204. */
function forgetWaiting() {
  const url = collector(), waiting = read().forget ?? []; // read now: only counts sent before this call are waited for
  if (!url || !waiting.length) return;
  void Promise.allSettled([...inFlight]).then(() => { for (const install of waiting) {
    void fetch(new URL('/forget', url), { method: 'POST', body: JSON.stringify({ install }), headers: { 'Content-Type': 'text/plain' } })
      .then(r => { if (r.status === 204) { const s = stored(); write({ ...s, forget: (s.forget ?? []).filter(n => n !== install) }); } })
      .catch(() => {}); // retried at the next start
  } });
}

/** The question's answer, or the Settings switch. A yes keeps a number from an older copy or makes one; a no keeps only
 * the answer and asks the collector to delete what the old number sent. */
export function setShare(yes: boolean) {
  const prev = read();
  if (yes) {
    const s = prev.id ? { ...prev, share: true, copy: COPY }
      : { installedAt: Date.now(), share: true, copy: COPY, id: crypto.randomUUID().replace(/-/g, ''), once: [], weekly: {}, forget: prev.forget };
    if (write(s)) startNumbers();
  } else if (write({ share: false, copy: COPY, forget: [...(prev.forget ?? []), ...(prev.id ? [prev.id] : [])] })) forgetWaiting();
}
export const shouldAsk = () => { if (!collector()) return false; const s = read(); return s.share === null || (s.share === true && s.copy !== COPY); };

/** Call once at boot (and after a yes). */
export function startNumbers() { forgetWaiting(); countOnce('First Run'); countWeekly('Still Here'); }
