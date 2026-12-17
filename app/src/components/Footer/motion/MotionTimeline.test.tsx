import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const h = vi.hoisted(() => ({
  selected: null as string | null,
  scanned: [] as Array<{ key: string; tagName: string; classes: string }>,
  store: {} as Record<string, string>,
  file: '',
  setClasses: vi.fn(),
  select: vi.fn(),
  /** The page's CSS animations (motion v3) and the Tailwind files by path. */
  animations: [] as unknown[],
  parts: {} as Record<string, string>,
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
// The page's own CSS animations (motion v3 reads them from the canvas frame): none unless a test sets them.
vi.mock('@/components/Footer/motion/motionQuery', () => ({ askFrames: async () => h.animations }));
vi.mock('@/utils/localElementSource', () => ({
  readLocalFile: async (f: string) => {
    if (f in h.parts) return h.parts[f];
    if (f.endsWith('.astro')) return h.file;
    throw new Error(`Could not read ${f} (404)`);
  },
  rewriteLocalFile: async (f: string, compute: (before: string | null) => string) => {
    if (f in h.parts) h.parts[f] = compute(h.parts[f]); else h.file = compute(h.file);
    return { created: false, changed: true };
  },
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
  h.animations = [];
  h.parts = {};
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

  it('a click on a ◆ records that key point; Esc and the ruler end it', async () => {
    h.selected = H1;
    render(<MotionTimeline />);
    const end = await ready();
    fireEvent.pointerDown(end, { clientX: 333 });
    fireEvent.pointerUp(end, { clientX: 333 });
    expect(await screen.findByText('Recording key point 2. Design bar edits go into it. Esc ends.')).toBeInTheDocument();
    expect(end.className).toContain('ring-2');
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(screen.queryByText(/Recording key point/)).toBeNull();
    fireEvent.pointerDown(end, { clientX: 333 });
    fireEvent.pointerUp(end, { clientX: 333 });
    expect(screen.getByText(/Recording key point 2/)).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByTestId('motion-ruler'), { clientX: 333 });
    expect(screen.queryByText(/Recording key point/)).toBeNull();
  });

  describe('a found motion (keyframes in a Tailwind part, run by the page)', () => {
    const SPAN = `${F}:10:5`;
    beforeEach(() => {
      h.scanned.push({ key: SPAN, tagName: 'SPAN', classes: 'animate-spin1' });
      h.parts = {
        'tailwind.config.mjs': `import mocks from './tailwind/mocks.mjs';\nconst parts = [mocks];\n`,
        'tailwind/mocks.mjs': `export default { keyframes: {\n  "spin1": {\n    "0%": { "opacity": "0" },\n    "26.407%": { "opacity": "0" },\n    "26.417%": { "opacity": "1" },\n    "100%": { "opacity": "1" },\n  },\n} };\n`,
      };
      h.animations = [{ key: SPAN, name: 'spin1', pseudo: null, axis: 'time', start: 0, end: 10000, loop: true }];
    });

    it('shows its key points on the page\'s span; dragging its bar only selects', async () => {
      render(<MotionTimeline />);
      const bar = await screen.findByTestId(`motion-bar-${SPAN}`);
      expect(screen.getByTestId(`motion-point-${SPAN}-2`)).toBeInTheDocument();
      expect(screen.queryByTestId(`motion-point-${SPAN}-3`)).toBeNull();
      const before = h.parts['tailwind/mocks.mjs'];
      fireEvent.pointerDown(bar, { clientX: 100 });
      fireEvent.pointerMove(bar, { clientX: 400 });
      fireEvent.pointerUp(bar, { clientX: 400 });
      expect(h.select).toHaveBeenCalledWith(SPAN, expect.anything());
      expect(h.parts['tailwind/mocks.mjs']).toBe(before);
      expect(h.setClasses).not.toHaveBeenCalled();
    });

    it('labels a pseudo-element row', async () => {
      h.animations = [{ ...(h.animations[0] as object), pseudo: '::before' }];
      render(<MotionTimeline />);
      expect(await screen.findByText('<span>::before')).toBeInTheDocument();
    });
  });

  it('closing the tab stops every preview', async () => {
    const { unmount } = render(<MotionTimeline />);
    await ready();
    unmount();
    expect(posted.at(-1)).toEqual({ type: 'SYNC_MOTION_PREVIEW', payload: { action: 'stop' } });
  });
});

describe('zoom', () => {
  it('clips the track horizontally so the end ticks do not spill into a sideways scrollbar', async () => {
    render(<MotionTimeline />); await ready();
    expect(screen.getByTestId('motion-track').className).toContain('overflow-x-clip');
  });
  it('+ widens the track by one level, Fit puts it back', async () => {
    render(<MotionTimeline />); await ready();
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').style.width).toBe('125%');
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').style.width).toBe('150%');
    fireEvent.click(screen.getByTestId('motion-zoom-out'));
    expect(screen.getByTestId('motion-track').style.width).toBe('125%');
    fireEvent.click(screen.getByTestId('motion-zoom-fit'));
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
  });
  it('− is disabled at Fit and + at the deepest zoom', async () => {
    render(<MotionTimeline />); await ready();
    expect(screen.getByTestId('motion-zoom-out')).toBeDisabled();
    for (let i = 0; i < 12; i++) fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').style.width).toBe('1000%');
    expect(screen.getByTestId('motion-zoom-in')).toBeDisabled();
  });
  it('⌘/Ctrl + wheel zooms; a plain wheel does not', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    const plain = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    scroller.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
    const zoomIn = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, clientX: 300, bubbles: true, cancelable: true });
    act(() => { scroller.dispatchEvent(zoomIn); });
    expect(zoomIn.defaultPrevented).toBe(true);
    expect(screen.getByTestId('motion-track').style.width).toBe('125%');
    act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, metaKey: true, bubbles: true, cancelable: true })); });
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
  });
  it('a trackpad pinch steps once per 50px of scroll', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    const pinch = () => new WheelEvent('wheel', { deltaY: -20, ctrlKey: true, clientX: 300, bubbles: true, cancelable: true });
    const first = pinch();
    act(() => { scroller.dispatchEvent(first); });
    expect(first.defaultPrevented).toBe(true);
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
    act(() => { scroller.dispatchEvent(pinch()); });
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
    act(() => { scroller.dispatchEvent(pinch()); });
    expect(screen.getByTestId('motion-track').style.width).toBe('125%');
  });
  it('zooms on Scroll too; switching axis resets zoom to Fit', async () => {
    render(<MotionTimeline />); await ready();
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').style.width).toBe('125%');
    fireEvent.click(screen.getByText('Scroll'));
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').style.width).toBe('125%');
    const scroller = screen.getByTestId('motion-scroller');
    act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true })); });
    expect(screen.getByTestId('motion-track').style.width).toBe('150%');
    fireEvent.click(screen.getByText('Time'));
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
  });
  it("scrubbing while zoomed in maps the pointer through the track's on-screen box", async () => {
    render(<MotionTimeline />); await ready();
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    // A zoomed track scrolled 500px to the left: its box starts at -500 and is 2000px wide.
    vi.spyOn(screen.getByTestId('motion-ruler'), 'getBoundingClientRect').mockReturnValue({ left: -500, width: 2000, right: 1500, top: 0, bottom: 24, height: 24, x: -500, y: 0, toJSON() {} } as DOMRect);
    fireEvent.pointerDown(screen.getByTestId('motion-ruler'), { clientX: 500, pointerId: 1 });
    // (500 + 500) / 2000 of 3000 ms = 1500 ms; the header shows the playhead as "<at> / <total>".
    expect(screen.getByText('1.50s / 3.00s')).toBeInTheDocument();
  });
});
