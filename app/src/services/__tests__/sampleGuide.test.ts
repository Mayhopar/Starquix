import { describe, it, expect, vi, beforeEach } from 'vitest';

const events = vi.hoisted(() => [] as string[]);
vi.mock('../desktopApp', () => ({ trackDemo: (e: string) => events.push(e) }));

async function load() {
  vi.resetModules(); // a reload: only what was saved survives
  return import('../sampleGuide');
}

const ORIGINAL = 'Launch your next site this week';
const view = (v: Partial<{ selectedIsHeading: boolean; heading: string | null; sourceTab: boolean }> = {}) =>
  ({ selectedIsHeading: false, heading: ORIGINAL, sourceTab: false, ...v });

beforeEach(() => {
  events.length = 0;
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('sampleGuide', () => {
  it('walks the three steps in order, counting each once', async () => {
    const g = await load();
    expect(g.loadGuide().step).toBe(1);
    expect(g.advanceGuide(view()).step).toBe(1); // nothing selected yet
    expect(g.advanceGuide(view({ selectedIsHeading: true })).step).toBe(2);
    expect(g.advanceGuide(view({ selectedIsHeading: true })).step).toBe(2); // same view again: no second event
    expect(g.advanceGuide(view({ heading: 'My bakery' })).step).toBe(3); // wherever the selection is
    expect(g.advanceGuide(view({ heading: 'My bakery', sourceTab: true })).step).toBe(3); // Source, but not on the heading
    expect(g.advanceGuide(view({ selectedIsHeading: true, heading: 'My bakery', sourceTab: true })).step).toBe('done');
    expect(events).toEqual(['Guide heading clicked', 'Guide text changed', 'Guide source seen']);
  });

  it('steps only go forward: Source opened early counts nothing, nor does text being typed', async () => {
    const g = await load();
    expect(g.advanceGuide(view({ sourceTab: true })).step).toBe(1);
    g.advanceGuide(view({ selectedIsHeading: true }));
    expect(g.advanceGuide(view({ selectedIsHeading: true, sourceTab: true })).step).toBe(2); // text not changed yet
    expect(g.advanceGuide(view({ selectedIsHeading: true, heading: null })).step).toBe(2); // mid-typing
    expect(events).toEqual(['Guide heading clicked']);
  });

  it('a reload keeps the step and the original heading, and counts nothing again', async () => {
    (await load()).advanceGuide(view({ selectedIsHeading: true }));
    const g = await load();
    expect(g.loadGuide()).toEqual({ step: 2, heading: ORIGINAL });
    expect(g.advanceGuide(view({ selectedIsHeading: true })).step).toBe(2);
    expect(events).toEqual(['Guide heading clicked']);
  });

  it('× at any step closes it for good; nothing more is counted', async () => {
    const g = await load();
    expect(g.closeGuide().step).toBe('closed');
    expect(g.advanceGuide(view({ selectedIsHeading: true })).step).toBe('closed');
    expect((await load()).loadGuide().step).toBe('closed');
    expect(events).toEqual([]);
  });

  it('works for the page load when storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const g = await load();
    expect(g.advanceGuide(view({ selectedIsHeading: true })).step).toBe(2);
    expect(g.loadGuide().step).toBe(2);
  });

  it('a broken saved value starts over at step 1', async () => {
    localStorage.setItem('sq-web-guide', '{"step":7}');
    expect((await load()).loadGuide()).toEqual({ step: 1 });
    localStorage.setItem('sq-web-guide', 'not json');
    expect((await load()).loadGuide()).toEqual({ step: 1 });
  });

  it('the heading is the <h1> written in src/pages/index.astro, not one in a component', async () => {
    const { pageHeading, isPageHeading } = await load();
    const at = (file: string) => ({ file, line: 1, column: 1 });
    expect(pageHeading([
      { tagName: 'h1', sourceLocation: at('src/components/Hero.astro'), textContent: 'Not this' },
      { tagName: 'p', sourceLocation: at('src/pages/index.astro'), textContent: 'Nor this' },
      { tagName: 'H1', sourceLocation: at('/srv/p/src/pages/index.astro'), textContent: ORIGINAL },
    ])).toBe(ORIGINAL);
    expect(pageHeading([])).toBeNull();
    expect(isPageHeading('h1', at('src/pages/index.astro'))).toBe(true);
    expect(isPageHeading('h1', at('src/pages/about.astro'))).toBe(false);
    expect(isPageHeading(null, null)).toBe(false);
  });
});
