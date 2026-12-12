import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { count, countOnce, countWeekly, hasCollector, isoWeek, setShare, sharing, shouldAsk, startNumbers } from '../numbers';

const isForget = (call: unknown[]) => String(call[0]).endsWith('/forget');
const sent = () => vi.mocked(fetch).mock.calls.filter(c => !isForget(c)).map(c => JSON.parse(String(c[1]?.body)));
const forgets = () => vi.mocked(fetch).mock.calls.filter(isForget).map(c => JSON.parse(String(c[1]?.body)).install);
const stored = () => JSON.parse(localStorage.getItem('sq:numbers') ?? 'null');
const settle = () => new Promise(r => setTimeout(r, 0));
const everything = () => { startNumbers(); count('Publish Failed'); countOnce('First Project'); countWeekly('Used AI'); };

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.stubEnv('VITE_SQ_NUMBERS_URL', 'https://numbers.test/e');
  vi.stubEnv('VITE_SQ_VERSION', '0.4.0');
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(null, { status: 204 }))));
});

describe('numbers (opt-in only, owner 12 December)', () => {
  it('names the ISO week of a date', () => {
    expect(isoWeek(Date.UTC(2026, 11, 11))).toBe('2026-W50');
    expect(isoWeek(Date.UTC(2027, 0, 1))).toBe('2026-W53');
  });
  it('sends nothing, stores nothing and never asks when the build names no collector (dev, tests, e2e)', () => {
    vi.stubEnv('VITE_SQ_NUMBERS_URL', '');
    everything();
    expect(fetch).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(shouldAsk()).toBe(false);
  });
  it('sends and stores nothing before an answer', () => {
    everything();
    expect(fetch).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(shouldAsk()).toBe(true);
  });
  it('sends nothing after a no, keeps no number and never asks again', () => {
    setShare(false); everything();
    expect(fetch).not.toHaveBeenCalled();
    expect(stored().id).toBeUndefined();
    expect(shouldAsk()).toBe(false);
  });
  it('a yes sends First Run and Still Here, both with one random install number', () => {
    setShare(true);
    expect(sent().map(e => e.name)).toEqual(['First Run', 'Still Here']);
    const [id] = new Set(sent().map(e => e.install));
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(sent().every(e => e.install === id)).toBe(true);
    expect(sharing()).toBe(true);
  });
  it('sends a once-event one time per install', () => {
    setShare(true); countOnce('First Project'); countOnce('First Project');
    expect(sent().filter(e => e.name === 'First Project')).toHaveLength(1);
  });
  it('sends a weekly event one time per week since install', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 11) });
    setShare(true); countWeekly('Used AI'); countWeekly('Used AI');
    vi.setSystemTime(Date.UTC(2026, 11, 19));
    countWeekly('Used AI');
    expect(sent().filter(e => e.name === 'Used AI').map(e => [e.cohort, e.week])).toEqual([['2026-W50', 0], ['2026-W50', 1]]);
  });
  it('sends only the listed fields', () => {
    setShare(true);
    expect(Object.keys(sent()[0]).sort()).toEqual(['cohort', 'install', 'name', 'os', 'surface', 'version', 'week']);
  });
  it('switching off sends one forget, then nothing, and drops the number after a 204', async () => {
    setShare(true); const id = sent()[0].install; vi.mocked(fetch).mockClear();
    setShare(false); count('Publish Failed'); await settle();
    expect(sent()).toEqual([]);
    expect(forgets()).toEqual([id]);
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toBe('https://numbers.test/forget');
    await settle();
    expect(stored()).toEqual({ share: false, copy: 1, forget: [] }); // the answer only: nothing kept for counting
  });
  it('switching off waits for counts still on their way, so the forget deletes them too', async () => {
    let land = () => {};
    vi.mocked(fetch).mockImplementationOnce(() => new Promise(r => { land = () => r(new Response(null, { status: 204 })); }));
    setShare(true); setShare(false); await settle(); // First Run is still on its way
    expect(forgets()).toEqual([]);
    land(); await settle();
    expect(forgets()).toHaveLength(1);
  });
  it('a failed forget is retried at the next start, with no events', async () => {
    setShare(true); const id = sent()[0].install;
    vi.mocked(fetch).mockImplementation(() => Promise.reject(new TypeError('offline')));
    setShare(false); await settle();
    expect(stored().forget).toEqual([id]);
    vi.mocked(fetch).mockReset().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
    startNumbers(); await settle();
    expect(sent()).toEqual([]);
    expect(forgets()).toEqual([id]);
    expect(stored().forget).toEqual([]);
  });
  it('switching on again makes a new number and never sends the old one', async () => {
    setShare(true); const old = sent()[0].install;
    setShare(false); await settle(); vi.mocked(fetch).mockClear();
    setShare(true);
    const fresh = sent()[0].install;
    expect(fresh).not.toBe(old);
    expect(sent().every(e => e.install === fresh)).toBe(true);
  });
  it('a yes to an older copy asks again and sends nothing until answered', () => {
    const id = 'a'.repeat(32);
    localStorage.setItem('sq:numbers', JSON.stringify({ installedAt: Date.now(), share: true, copy: 0, id, once: ['First Run'], weekly: {} }));
    everything();
    expect(fetch).not.toHaveBeenCalled();
    expect(shouldAsk()).toBe(true);
    setShare(true); countOnce('First Project');
    expect(sent().map(e => e.install)).toEqual([id, id]); // Still Here, First Project: the number is kept
  });
  it('a full storage never breaks the caller (a publish, an AI run) and sends nothing it cannot remember', () => {
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    try {
      expect(() => { setShare(true); everything(); setShare(false); }).not.toThrow();
      expect(fetch).not.toHaveBeenCalled();
    } finally { full.mockRestore(); }
  });
  it('sends nothing and never asks when the desktop app runs with SQ_NUMBERS=off (e2e)', () => {
    vi.stubGlobal('sqDesktop', { numbersOff: true });
    everything();
    expect(fetch).not.toHaveBeenCalled();
    expect(shouldAsk()).toBe(false);
    expect(hasCollector()).toBe(false);
  });
});

describe('TELEMETRY.md lists exactly the events the app sends', () => {
  it('every count / countOnce / countWeekly name in app/src is a row of its table, and every row is sent', () => {
    const src = resolve(__dirname, '../..');
    const files = (readdirSync(src, { recursive: true }) as string[])
      .filter(f => /\.tsx?$/.test(f) && !/(__tests__|\.test\.)/.test(f));
    const sentNames = new Set(files.flatMap(f => [...readFileSync(resolve(src, f), 'utf8').matchAll(/\bcount(?:Once|Weekly)?\('([^']+)'/g)].map(m => m[1])));
    const table = readFileSync(resolve(src, '../../TELEMETRY.md'), 'utf8').split('\n').filter(l => /^\| [A-Z]/.test(l) && !l.startsWith('| Event'));
    const listed = new Set(table.flatMap(l => {
      const [prefix, ...rest] = l.split('|')[1].trim().split(' / '); // "WordPress Import Started / Finished / Failed"
      const stem = prefix.split(' ').slice(0, -1).join(' ');
      return [prefix, ...rest.map(r => `${stem} ${r}`)];
    }));
    expect([...sentNames].sort(), 'Update TELEMETRY.md and the question, then bump COPY in numbers.ts so everyone is asked again')
      .toEqual([...listed].sort());
    expect(sentNames.size).toBe(10);
  });
});
