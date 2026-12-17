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
  it('the position readout stays on one line, so the timeline never jumps', async () => {
    render(<MotionTimeline />); await ready();
    const readout = screen.getByTestId('motion-readout');
    expect(readout.className).toMatch(/whitespace-nowrap/);
    expect(readout.className).toMatch(/shrink-0/);
    expect(readout.className).toMatch(/min-w-28/);
  });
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
  beforeEach(() => {
    // Run every frame at once; there is no live handle left to cancel.
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0; });
  });
  const zoomOf = () => Number(screen.getByTestId('motion-track').getAttribute('data-zoom'));
  /** Hold rAF callbacks so a test controls when the frame runs. */
  const deferRaf = () => {
    const frames: FrameRequestCallback[] = [];
    let id = 0;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { frames.push(cb); return ++id; });
    return frames;
  };
  const flush = (frames: FrameRequestCallback[]) => act(() => { frames.splice(0).forEach(cb => cb(0)); });
  const wheelOn = (scroller: HTMLElement, deltaY: number, extra: WheelEventInit = {}) => act(() => {
    scroller.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey: true, clientX: 300, bubbles: true, cancelable: true, ...extra }));
  });
  it('the names column is inside the scroll box and stays on the left', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    expect(scroller.className).toMatch(/overflow-auto/);
    expect(scroller.className).toMatch(/max-h-56/);
    const names = scroller.querySelector('.sticky.left-0');
    expect(names).not.toBeNull();
  });
  it('⌘ + wheel keeps the time under the pointer with the names column in the box', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    // Scroller 632px wide: 112px names + 520px of visible track.
    Object.defineProperty(scroller, 'clientWidth', { value: 632, configurable: true });
    const rect = (left: number, width: number) => ({ left, width, right: left + width, top: 0, bottom: 24, height: 24, x: left, y: 0, toJSON() {} } as DOMRect);
    Object.defineProperty(scroller, 'getBoundingClientRect', { configurable: true, value: () => rect(0, 632) });
    const ruler = screen.getByTestId('motion-ruler');
    Object.defineProperty(ruler, 'getBoundingClientRect', {
      configurable: true,
      value: () => {
        const z = Number(screen.getByTestId('motion-track').getAttribute('data-zoom'));
        return rect(112, 520 * z);
      },
    });
    // The pointer is at 112 + 390px = 75% of the 520px track at Fit.
    const wheel = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, clientX: 502, bubbles: true, cancelable: true });
    act(() => { scroller.dispatchEvent(wheel); });
    const z = Math.exp(0.5);
    expect(zoomOf()).toBeCloseTo(z);
    // At z× the track is 520*z px; 75% of it sits under the pointer at 502px (390px into the track).
    expect(scroller.scrollLeft).toBeCloseTo(520 * z * 0.75 - 390);
  });
  it('a pinch over the names column keeps the track\'s start in place', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    Object.defineProperty(scroller, 'clientWidth', { value: 632, configurable: true });
    const rect = (left: number, width: number) => ({ left, width, right: left + width, top: 0, bottom: 24, height: 24, x: left, y: 0, toJSON() {} } as DOMRect);
    Object.defineProperty(scroller, 'getBoundingClientRect', { configurable: true, value: () => rect(0, 632) });
    const ruler = screen.getByTestId('motion-ruler');
    Object.defineProperty(ruler, 'getBoundingClientRect', {
      configurable: true,
      value: () => {
        const z = Number(screen.getByTestId('motion-track').getAttribute('data-zoom'));
        return rect(112 - scroller.scrollLeft, 520 * z);
      },
    });
    expect(scroller.scrollLeft).toBe(0);
    act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, clientX: 50, bubbles: true, cancelable: true })); });
    expect(zoomOf()).toBeCloseTo(Math.exp(0.5));
    expect(scroller.scrollLeft).toBe(0);
    // With the track scrolled, the leftmost visible time is the anchor even over the sticky names.
    scroller.scrollLeft = 160;
    wheelOn(scroller, -4, { clientX: 50 });
    expect(scroller.scrollLeft).toBeCloseTo(160 * Math.exp(0.04));
  });
  it('clips the track horizontally so the end ticks do not spill into a sideways scrollbar', async () => {
    render(<MotionTimeline />); await ready();
    expect(screen.getByTestId('motion-track').className).toContain('overflow-x-clip');
  });
  it('+ widens the track by one level, Fit puts it back', async () => {
    render(<MotionTimeline />); await ready();
    expect(screen.getByTestId('motion-track').getAttribute('data-zoom')).toBe('1');
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').getAttribute('data-zoom')).toBe('1.25');
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').getAttribute('data-zoom')).toBe('1.5');
    fireEvent.click(screen.getByTestId('motion-zoom-out'));
    expect(screen.getByTestId('motion-track').getAttribute('data-zoom')).toBe('1.25');
    fireEvent.click(screen.getByTestId('motion-zoom-fit'));
    expect(screen.getByTestId('motion-track').getAttribute('data-zoom')).toBe('1');
  });
  it('− is disabled at Fit and + at the deepest zoom', async () => {
    render(<MotionTimeline />); await ready();
    expect(screen.getByTestId('motion-zoom-out')).toBeDisabled();
    for (let i = 0; i < 12; i++) fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').getAttribute('data-zoom')).toBe('10');
    expect(screen.getByTestId('motion-zoom-in')).toBeDisabled();
  });
  it('⌘/Ctrl + wheel zooms; a plain wheel does not', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    const plain = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    scroller.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    expect(zoomOf()).toBe(1);
    const zoomIn = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, clientX: 300, bubbles: true, cancelable: true });
    act(() => { scroller.dispatchEvent(zoomIn); });
    expect(zoomIn.defaultPrevented).toBe(true);
    expect(zoomOf()).toBeCloseTo(Math.exp(0.5));
    act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, metaKey: true, bubbles: true, cancelable: true })); });
    expect(zoomOf()).toBeCloseTo(1);
  });
  it('a pinch zooms a little on every event', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    const zoom = () => Number(screen.getByTestId('motion-track').getAttribute('data-zoom'));
    const pinch = () => act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -4, ctrlKey: true, bubbles: true, cancelable: true })); });
    pinch(); const a = zoom(); pinch(); const b = zoom();
    expect(a).toBeCloseTo(Math.exp(0.04)); expect(b).toBeCloseTo(Math.exp(0.08));
  });
  it('Fit drops a wheel frame still waiting for its turn', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    const frames = deferRaf();
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(zoomOf()).toBe(1.25);
    wheelOn(scroller, -100);
    expect(frames).toHaveLength(1);
    fireEvent.click(screen.getByTestId('motion-zoom-fit'));
    expect(zoomOf()).toBe(1);
    flush(frames);
    expect(zoomOf()).toBe(1);
  });
  it('an axis switch drops a wheel frame still waiting for its turn', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    const frames = deferRaf();
    wheelOn(scroller, -100);
    expect(frames).toHaveLength(1);
    fireEvent.click(screen.getByText('Scroll'));
    expect(zoomOf()).toBe(1);
    flush(frames);
    expect(zoomOf()).toBe(1);
  });
  it('folds a pinch into one frame', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    const frames = deferRaf();
    wheelOn(scroller, -4);
    wheelOn(scroller, -4);
    expect(frames).toHaveLength(1);
    flush(frames);
    expect(zoomOf()).toBeCloseTo(Math.exp(0.08));
  });
  it('+ steps to the next level from an in-between zoom', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -4, ctrlKey: true, bubbles: true, cancelable: true })); });
    expect(zoomOf()).toBeCloseTo(Math.exp(0.04));
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').getAttribute('data-zoom')).toBe('1.25');
  });
  it('zooms on Scroll too; switching axis resets zoom to Fit', async () => {
    render(<MotionTimeline />); await ready();
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').getAttribute('data-zoom')).toBe('1.25');
    fireEvent.click(screen.getByText('Scroll'));
    expect(screen.getByTestId('motion-track').getAttribute('data-zoom')).toBe('1');
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').getAttribute('data-zoom')).toBe('1.25');
    const scroller = screen.getByTestId('motion-scroller');
    act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true })); });
    expect(zoomOf()).toBeCloseTo(1.25 * Math.exp(0.5));
    fireEvent.click(screen.getByText('Time'));
    expect(screen.getByTestId('motion-track').getAttribute('data-zoom')).toBe('1');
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
