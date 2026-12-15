import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  web: true, count: 0, existing: new Set<string>(),
  imported: [] as Array<{ entries: Array<{ path: string; content: Uint8Array }>; name: string }>,
  events: [] as Array<[string, unknown]>,
}));
vi.mock('../webDesktop', () => ({ isWebDemo: () => state.web }));
vi.mock('../desktopApp', () => ({ trackDemo: (e: string, p: unknown) => state.events.push([e, p]) }));
vi.mock('@/db', () => ({ db: { projects: {
  count: async () => state.count,
  get: async (id: string) => (state.existing.has(id) ? { id } : undefined),
} } }));
vi.mock('../projectImport/createFilesTruthProject', () => ({
  importFilesTruthProject: async (entries: Array<{ path: string; content: Uint8Array }>, name: string) => {
    state.imported.push({ entries, name });
    return { projectId: `browser_tour${state.imported.length}`, fileCount: entries.length, skipped: 0 };
  },
}));

const pack = { version: 1, name: 'Starquix Tour', files: [
  { path: 'package.json', base64: btoa('{"dependencies":{"astro":"7"}}') },
  { path: 'public/a.png', base64: btoa(String.fromCharCode(0, 255)) },
] };
const fetchMock = vi.fn(async () => new Response(JSON.stringify(pack), { status: 200 }));

async function load() {
  vi.resetModules(); // the first-visit check is once per page load
  return import('../webTour');
}

beforeEach(() => {
  Object.assign(state, { web: true, count: 0, existing: new Set(), imported: [], events: [] });
  localStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

describe('webTour', () => {
  it('a first visit imports the tour, binary-safe, and remembers it', async () => {
    const { tourForFirstVisit, TOUR_KEY } = await load();
    expect(await tourForFirstVisit()).toBe('browser_tour1');
    expect(fetchMock).toHaveBeenCalledWith('/api/tour', expect.anything());
    expect(state.imported[0].name).toBe('Starquix Tour');
    expect([...state.imported[0].entries[1].content]).toEqual([0, 255]);
    expect(localStorage.getItem(TOUR_KEY)).toBe('browser_tour1');
    expect(state.events).toEqual([['Tour opened', { how: 'first-visit' }]]);
  });

  it('callers in one page load share one check: one tour, not two', async () => {
    const { tourForFirstVisit } = await load();
    const [a, b] = await Promise.all([tourForFirstVisit(), tourForFirstVisit()]);
    expect([a, b]).toEqual(['browser_tour1', 'browser_tour1']);
    expect(state.imported).toHaveLength(1);
  });

  it('nothing happens outside the demo, with projects already there, or once a tour was made', async () => {
    state.web = false;
    expect(await (await load()).tourForFirstVisit()).toBeNull();
    state.web = true; state.count = 1;
    expect(await (await load()).tourForFirstVisit()).toBeNull();
    state.count = 0; localStorage.setItem('sq-web-tour', 'browser_deleted');
    expect(await (await load()).tourForFirstVisit()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Open the tour reopens the tour project, or makes a fresh one once it is gone', async () => {
    const { openTour } = await load();
    localStorage.setItem('sq-web-tour', 'browser_kept'); state.existing.add('browser_kept');
    expect(await openTour()).toBe('browser_kept');
    state.existing.clear();
    expect(await openTour()).toBe('browser_tour1');
    expect(state.events.map(([, p]) => p)).toEqual([{ how: 'reopen' }, { how: 'button' }]);
  });

  it('Open the tour asked twice at once (the sample guide\'s button, double-clicked) makes one tour, not two', async () => {
    const { openTour } = await load();
    const [a, b] = await Promise.all([openTour(), openTour()]);
    expect([a, b]).toEqual(['browser_tour1', 'browser_tour1']);
    expect(state.imported).toHaveLength(1);
    expect(await openTour()).toBe('browser_tour2'); // once it is over, a click checks again (this db never has it)
  });

  it('a failed download throws and remembers nothing', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    const { tourForFirstVisit } = await load();
    await expect(tourForFirstVisit()).rejects.toThrow('(404)');
    expect(localStorage.getItem('sq-web-tour')).toBeNull();
  });

  it('?sample=1 opens a fresh sample on a first visit, and no tour is made', async () => {
    const { projectForVisit, SAMPLE_KEY, TOUR_KEY } = await load();
    expect(await projectForVisit('?sample=1')).toBe('browser_tour1');
    expect(fetchMock).toHaveBeenCalledWith('/api/sample', expect.anything());
    expect(state.imported).toHaveLength(1);
    expect(localStorage.getItem(SAMPLE_KEY)).toBe('browser_tour1');
    expect(localStorage.getItem(TOUR_KEY)).toBeNull();
    expect(state.events).toEqual([['Sample opened', { how: 'link' }]]);
  });

  it('?sample=1: one sample per page load, even when asked twice (StrictMode)', async () => {
    const { projectForVisit } = await load();
    const [a, b] = await Promise.all([projectForVisit('?sample=1'), projectForVisit('?sample=1')]);
    expect([a, b]).toEqual(['browser_tour1', 'browser_tour1']);
    expect(state.imported).toHaveLength(1);
  });

  it('?sample=1 reopens the visitor\'s own sample, or makes a fresh one once it is gone', async () => {
    localStorage.setItem('sq-web-sample', 'browser_mine'); state.existing.add('browser_mine'); state.count = 2;
    expect(await (await load()).projectForVisit('?sample=1')).toBe('browser_mine');
    expect(state.imported).toHaveLength(0);
    state.existing.clear();
    expect(await (await load()).projectForVisit('?x=1&sample=1')).toBe('browser_tour1');
    expect(state.events).toEqual([['Sample opened', { how: 'reopen' }], ['Sample opened', { how: 'link' }]]);
  });

  it('?sample=1 is ignored outside the demo, and without it a first visit gets the tour', async () => {
    state.web = false;
    expect(await (await load()).projectForVisit('?sample=1')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    state.web = true;
    expect(await (await load()).projectForVisit('?sample=0')).toBe('browser_tour1');
    expect(fetchMock).toHaveBeenCalledWith('/api/tour', expect.anything());
  });

  it('a sample that fails to load throws, remembers nothing, and can be tried again', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const { projectForVisit } = await load();
    await expect(projectForVisit('?sample=1')).rejects.toThrow('The sample could not be loaded (503)');
    expect(localStorage.getItem('sq-web-sample')).toBeNull();
    expect(await projectForVisit('?sample=1')).toBe('browser_tour1');
  });
});
