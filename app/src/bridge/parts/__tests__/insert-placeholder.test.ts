/**
 * Insert placeholder (2026-12-03): a component insert's stand-in until its render arrives
 * (handleShowInsertPlaceholder / handleClearInsertPlaceholder in dom-updates.ts).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mountBridgeForTest, resetHarnessDom, type HarnessBridge } from './harness';

type B = HarnessBridge & {
  handleShowInsertPlaceholder: (p: unknown) => void;
  handleClearInsertPlaceholder: (p: unknown) => void;
  handleClick: (e: unknown) => void;
  applySourceHtml: (h: string) => Promise<void>;
  stopMutationObserver: () => void;
  startMutationObserver: () => void;
  mutationObserverStarted: boolean;
};

const PAGE = 'src/pages/index.astro';
const HERO = `${PAGE}:9:3`;
// Height reports and real observers run on rAF, which jsdom lacks: not what these tests are about.
const mount = (): B => {
  const bridge = mountBridgeForTest() as B;
  (bridge as unknown as { reportContentHeight: () => void }).reportContentHeight = vi.fn();
  return bridge;
};
const placeholders = () => Array.from(document.querySelectorAll('[data-sq-insert-placeholder]'));
const sent = (bridge: HarnessBridge, type: string) => (bridge.sendToParent as unknown as ReturnType<typeof vi.fn>).mock.calls
  .filter((c) => (c[0] as { type: string }).type === type);

beforeEach(() => {
  resetHarnessDom();
  document.body.innerHTML = `<main data-sq-source="${PAGE}:5:1">` +
    `<section data-sq-source="${HERO}" data-key="${HERO}"><h1>Hero</h1></section>` +
    `<footer data-sq-source="${PAGE}:12:3" data-key="${PAGE}:12:3">Footer</footer></main>`;
});

describe('SHOW_INSERT_PLACEHOLDER (handleShowInsertPlaceholder)', () => {
  it('lands where the insert will: after, before or inside the anchor, or at the end of the page', () => {
    const bridge = mount();
    bridge.handleShowInsertPlaceholder({ id: 'a', key: HERO, position: 'after', label: 'Feature' });
    expect(Array.from(document.querySelector('main')!.children).map((k) => k.tagName)).toEqual(['SECTION', 'DIV', 'FOOTER']);
    bridge.handleShowInsertPlaceholder({ id: 'b', key: HERO, position: 'before', label: 'Feature' });
    expect(document.querySelector('main')!.firstElementChild!.getAttribute('data-sq-insert-placeholder')).toBe('b');
    bridge.handleShowInsertPlaceholder({ id: 'c', key: HERO, position: 'inside-end', label: 'Feature' });
    expect(document.querySelector('section')!.lastElementChild!.getAttribute('data-sq-insert-placeholder')).toBe('c');
    bridge.handleShowInsertPlaceholder({ id: 'd', key: null, position: 'inside-end', label: 'Feature' });
    expect(document.querySelector('main')!.lastElementChild!.getAttribute('data-sq-insert-placeholder')).toBe('d');
  });

  it('is a loading block of a fixed height with "Adding <name>…", with no key or source on it', () => {
    const bridge = mount();
    bridge.handleShowInsertPlaceholder({ id: 'a', key: HERO, position: 'after', label: 'Feature' });
    const [ph] = placeholders() as HTMLElement[];
    expect(ph.textContent).toBe('Adding Feature…');
    expect(ph.style.height).toBe('240px');
    expect(ph.querySelector('img')).toBeNull();
    expect(ph.querySelector('[data-key],[data-sq-source]')).toBeNull();
    expect(ph.getAttribute('aria-hidden')).toBe('true');
  });

  it('an anchor that is gone shows nothing; the same id again replaces it', () => {
    const bridge = mount();
    bridge.handleShowInsertPlaceholder({ id: 'a', key: `${PAGE}:99:1`, position: 'after', label: 'Feature' });
    expect(placeholders()).toEqual([]);
    bridge.handleShowInsertPlaceholder({ id: 'a', key: HERO, position: 'after', label: 'Feature' });
    bridge.handleShowInsertPlaceholder({ id: 'a', key: HERO, position: 'after', label: 'Feature' });
    expect(placeholders()).toHaveLength(1);
  });

  it('is added with the scan observer paused: no rescan of it', () => {
    const bridge = mount();
    const order: string[] = [];
    bridge.mutationObserverStarted = true;
    bridge.stopMutationObserver = vi.fn(() => { order.push(`stop:${placeholders().length}`); });
    bridge.startMutationObserver = vi.fn(() => { order.push(`start:${placeholders().length}`); });
    bridge.handleShowInsertPlaceholder({ id: 'a', key: HERO, position: 'after', label: 'Feature' });
    bridge.handleClearInsertPlaceholder({ id: 'a' });
    expect(order).toEqual(['stop:0', 'start:1', 'stop:1', 'start:0']);
  });

  it('is not scanned, and a click on it selects nothing', () => {
    const bridge = mount();
    bridge.handleShowInsertPlaceholder({ id: 'a', key: HERO, position: 'after', label: 'Feature' });
    delete (bridge as unknown as { scanElements?: unknown }).scanElements;
    bridge.mutationObserverStarted = true;
    bridge.scanElements();
    const scanned = sent(bridge, 'ELEMENTS_SCANNED')[0][0] as { payload: { elements: Array<{ key: string; tagName: string }> } };
    expect(scanned.payload.elements.map((e) => e.tagName.toLowerCase())).not.toContain('div');
    const target = placeholders()[0].querySelector('div')!;
    const e = { target, metaKey: true, ctrlKey: false, altKey: false, detail: 1, clientX: 1, clientY: 1, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    bridge.handleClick(e);
    expect(sent(bridge, 'ELEMENT_CLICK')).toEqual([]);
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('survives a refresh that does not carry the component yet (the morph leaves editor nodes alone)', async () => {
    const bridge = mount();
    bridge.scanElements = vi.fn();
    bridge.handleShowInsertPlaceholder({ id: 'a', key: HERO, position: 'after', label: 'Feature' });
    await bridge.applySourceHtml(`<html><head></head><body><main data-sq-source="${PAGE}:5:1">` +
      `<section data-sq-source="${HERO}"><h1>Hero!</h1></section>` +
      `<footer data-sq-source="${PAGE}:12:3">Footer</footer></main></body></html>`);
    expect(document.querySelector('h1')!.textContent).toBe('Hero!');
    expect(placeholders()).toHaveLength(1);
    expect(document.querySelector('section')!.nextElementSibling).toBe(placeholders()[0]);
  });
});

describe('CLEAR_INSERT_PLACEHOLDER (handleClearInsertPlaceholder)', () => {
  it('removes its own placeholder; without an id, every one', () => {
    const bridge = mount();
    bridge.handleShowInsertPlaceholder({ id: 'a', key: HERO, position: 'after', label: 'Feature' });
    bridge.handleShowInsertPlaceholder({ id: 'b', key: null, position: 'inside-end', label: 'CTA' });
    bridge.handleClearInsertPlaceholder({ id: 'a' });
    expect(placeholders().map((p) => p.getAttribute('data-sq-insert-placeholder'))).toEqual(['b']);
    bridge.handleClearInsertPlaceholder({});
    expect(placeholders()).toEqual([]);
    expect(document.querySelector('main')!.children).toHaveLength(2);
  });
});
