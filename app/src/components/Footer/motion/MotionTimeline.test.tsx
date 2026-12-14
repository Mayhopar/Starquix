import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const h = vi.hoisted(() => ({
  selected: null as string | null,
  scanned: [] as Array<{ key: string; tagName: string; classes: string }>,
  store: {} as Record<string, string>,
  file: '',
  setClasses: vi.fn(),
  select: vi.fn(),
}));

vi.mock('@/context/SelectionContext', () => ({
  useSelectedElement: () => ({ key: h.selected }),
  useSelectionContext: () => ({ select: h.select }),
  useScannedElements: () => ({ scannedElements: h.scanned }),
}));
vi.mock('@/context/ClassStoreContext', () => ({
  useClassStore: () => ({ state: h.store, setClasses: h.setClasses, getStoredClasses: (k: string) => h.store[k] ?? null }),
}));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: vi.fn(), claimSnapshot: () => undefined }) }));
// The page runs no CSS animations of its own (motion v3 reads them from the canvas frame).
vi.mock('@/components/Footer/motion/motionQuery', () => ({ askFrames: async () => [] }));
vi.mock('@/utils/localElementSource', () => ({
  readLocalFile: async () => h.file,
  rewriteLocalFile: async (_f: string, compute: (before: string | null) => string) => { h.file = compute(h.file); return { created: false, changed: true }; },
}));

import { MotionTimeline, snapTo, timelineLength } from './MotionTimeline';
import { setMotionUi } from './useMotion';
import { findKeyframes } from './motionKeyframes';
import { motionDragStore } from '@/components/Canvas/motionDragStore';

const F = 'src/pages/index.astro';
const H1 = `${F}:6:5`, P = `${F}:7:5`, IMG = `${F}:8:5`, DIV = `${F}:9:5`;
// The elements' classes are in the file text: a write prunes keyframes nothing in the file uses.
const FILE = `---\n---\n<h1 class="animate-[sq-h1-aa11_1000ms_linear_0ms_both]"/>\n<img class="animate-[sq-img-bb22_auto_linear_both]"/>\n<style is:global>
  /* Starquix motion: edit in the Motion tab */
  @keyframes sq-h1-aa11 {
    0% { translate: 0px 40px; opacity: 0 }
    100% { translate: 0px 0px; opacity: 1 }
  }
  @keyframes sq-img-bb22 {
    0% { opacity: 0 }
    100% { opacity: 1 }
  }
</style>\n`;
let posted: Array<{ type: string; payload: Record<string, unknown> }>;
const seeks = (key: string) => posted.filter(m => m.payload.key === key && m.payload.action === 'seek').map(m => m.payload);

beforeEach(() => {
  vi.clearAllMocks();
  setMotionUi({ axis: 'time', at: 0, open: false });
  h.selected = null;
  h.store = {};
  h.file = FILE;
  h.scanned = [
    { key: H1, tagName: 'H1', classes: 'text-4xl animate-[sq-h1-aa11_1000ms_linear_0ms_both] motion-reduce:animate-none' },
    { key: P, tagName: 'P', classes: 'text-base' },
    { key: IMG, tagName: 'IMG', classes: 'animate-[sq-img-bb22_auto_linear_both] [animation-timeline:view()] [animation-range:cover_0%_cover_50%]' },
    { key: DIV, tagName: 'DIV', classes: 'lg:motion-safe:animate-edm-scene' },
  ];
  h.setClasses.mockImplementation((k: string, c: string) => { h.store[k] = c; return Promise.resolve(true); });
  posted = [];
  vi.spyOn(window, 'postMessage').mockImplementation((m: unknown) => { posted.push(m as (typeof posted)[number]); });
  // jsdom has no layout: the ruler is 1000px wide from x=0.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 1000, right: 1000, top: 0, bottom: 28, height: 28, x: 0, y: 0, toJSON() {} } as DOMRect);
  Object.assign(Element.prototype, { setPointerCapture() {}, hasPointerCapture: () => true });
});
afterEach(() => vi.restoreAllMocks());

const ready = () => screen.findByTestId(`motion-point-${H1}-1`);
/** A canvas drag on the selected element, as SelectionOverlay reports it. */
const dragBy = (dx: number, dy: number) => act(() => { motionDragStore.get()!.move(dx, dy); motionDragStore.get()!.end(dx, dy); });

describe('timeline math', () => {
  it('fits every animation plus 0.5 s, at least 3 s; scroll is 0 to 100%', () => {
    expect(timelineLength('time', [1000])).toBe(3000);
    expect(timelineLength('time', [3200])).toBe(4000);
    expect(timelineLength('scroll', [40])).toBe(100);
    expect(snapTo('time', 1234)).toBe(1250);
    expect(snapTo('scroll', 33.4)).toBe(33);
  });
});

describe('Motion timeline', () => {
  it('Time shows time animations and custom code; Scroll shows scroll animations', async () => {
    render(<MotionTimeline />);
    await ready();
    expect(screen.getByText('<h1>')).toBeInTheDocument();
    expect(screen.getByText(/Custom: lg:motion-safe:animate-edm-scene/)).toBeInTheDocument();
    expect(screen.queryByText('<img>')).toBeNull();
    fireEvent.click(screen.getByText('Scroll'));
    expect(screen.getByText('<img>')).toBeInTheDocument();
    expect(screen.queryByText('<h1>')).toBeNull();
  });

  it('holds every row at the playhead; only a selected element is draggable', async () => {
    const { unmount } = render(<MotionTimeline />);
    await ready();
    expect(motionDragStore.get()).toBeNull();
    unmount();
    h.selected = H1;
    render(<MotionTimeline />);
    await ready();
    expect(seeks(H1).at(-1)).toMatchObject({ time: 0, duration: 1000 });
    expect(motionDragStore.get()).not.toBeNull();
    act(() => setMotionUi({ at: 500 }));
    expect(seeks(H1).at(-1)).toMatchObject({ time: 500 });
    expect(seeks(DIV)).toEqual([]);
  });

  it('a click on a ◆ selects the element and moves the playhead to it', async () => {
    render(<MotionTimeline />);
    const end = await ready();
    fireEvent.pointerDown(end, { clientX: 333 });
    fireEvent.pointerUp(end, { clientX: 333 });
    expect(h.select).toHaveBeenCalledWith(H1, expect.anything());
    expect(screen.getByText('1.00s / 3.00s')).toBeInTheDocument();
  });

  it('dragging the last ◆ later stretches the animation', async () => {
    render(<MotionTimeline />);
    const end = await ready();
    fireEvent.pointerDown(end, { clientX: 333 });
    fireEvent.pointerMove(end, { clientX: 500 });
    fireEvent.pointerUp(end, { clientX: 500 });
    await waitFor(() => expect(h.store[H1]).toContain('animate-[sq-h1-aa11_1500ms_linear_0ms_both]'));
  });

  it('dragging on the ruler scrubs the playhead in 50 ms steps', async () => {
    render(<MotionTimeline />);
    await ready();
    const ruler = screen.getByTestId('motion-ruler');
    fireEvent.pointerDown(ruler, { clientX: 412 });
    expect(screen.getByText('1.25s / 3.00s')).toBeInTheDocument();
  });

  it('auto-key: a drag on the canvas offsets the pose at the playhead and writes a key point there', async () => {
    h.selected = H1;
    setMotionUi({ at: 500 });
    render(<MotionTimeline />);
    await ready();
    dragBy(120, -30); // the pose at 0.5 s is y 20, opacity 50%
    expect(seeks(H1).at(-1)!.keyframes).toContainEqual(expect.objectContaining({ offset: 0.5, translate: '120px -10px', opacity: '0.5' }));
    await waitFor(() => expect(h.file).toContain('50% { translate: 120px -10px; opacity: 0.5 }'));
    expect(findKeyframes(h.file).get('sq-h1-aa11')!.stops).toHaveLength(3);
  });

  it('auto-key on an element with no animation creates one from its own look', async () => {
    h.selected = P;
    setMotionUi({ at: 1000 });
    render(<MotionTimeline />);
    expect(await screen.findByText(/Drag it on the canvas to add a key point at 1.00s/)).toBeInTheDocument();
    dragBy(0, -60);
    await waitFor(() => expect(h.store[P]).toMatch(/^text-base animate-\[sq-p-[0-9a-f]{4}_1000ms_linear_0ms_both\] motion-reduce:animate-none$/));
    const name = /sq-p-[0-9a-f]{4}/.exec(h.store[P])![0];
    expect(h.file).toContain(`@keyframes ${name} {\n    0% { translate: 0px 0px; animation-timing-function: cubic-bezier(0, 0, 0.2, 1) }\n    100% { translate: 0px -60px }\n  }`);
    // The other elements' keyframes stay: their classes use them.
    expect([...findKeyframes(h.file).keys()]).toEqual(['sq-h1-aa11', 'sq-img-bb22', name]);
  });

  it('closing the tab stops every preview', async () => {
    const { unmount } = render(<MotionTimeline />);
    await ready();
    unmount();
    expect(posted.at(-1)).toEqual({ type: 'SYNC_MOTION_PREVIEW', payload: { action: 'stop' } });
  });
});
