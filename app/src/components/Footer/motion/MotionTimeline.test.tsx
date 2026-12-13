import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  selected: null as string | null,
  scanned: [] as Array<{ key: string; tagName: string; classes: string }>,
  store: {} as Record<string, string>,
  setClasses: vi.fn(),
  select: vi.fn(),
  localFetch: vi.fn(),
}));

vi.mock('@/context/SelectionContext', () => ({
  useSelectedElement: () => ({ key: h.selected, classes: '' }),
  useSelectionContext: () => ({ select: h.select }),
  useScannedElements: () => ({ scannedElements: h.scanned, scannedByKey: new Map(h.scanned.map(e => [e.key, e])) }),
}));
vi.mock('@/context/ClassStoreContext', () => ({
  useClassStore: () => ({ state: h.store, setClasses: h.setClasses, getStoredClasses: (k: string) => h.store[k] ?? null }),
}));
vi.mock('@/store/hooks', () => ({ useProjectId: () => 'p1' }));
vi.mock('@/utils/localMode', () => ({ findLocalProjectEntry: () => ({ path: '/site' }), PROJECT_NOT_READY: 'not ready' }));
vi.mock('@/utils/sqLocalBase', () => ({ localFetch: h.localFetch }));

import { MotionTimeline, snap, spanOf, timelineLength } from './MotionTimeline';
import { readMotion } from './motionClasses';

const LOAD = 'animate-in fill-mode-both fade-in duration-500 delay-200 ease-out motion-reduce:animate-none';
const SCROLL = 'animate-in fill-mode-both fade-in ease-out [animation-timeline:view()] [animation-range:entry] motion-reduce:animate-none';
let posted: Array<{ type: string; payload: Record<string, unknown> }>;

beforeEach(() => {
  vi.clearAllMocks();
  h.selected = null;
  h.store = {};
  h.scanned = [
    { key: 'a', tagName: 'H1', classes: `text-4xl ${LOAD}` },
    { key: 'b', tagName: 'P', classes: 'text-base' },
    { key: 'c', tagName: 'IMG', classes: SCROLL },
    { key: 'd', tagName: 'DIV', classes: 'lg:motion-safe:animate-edm-scene' },
  ];
  h.setClasses.mockResolvedValue(true);
  h.localFetch.mockImplementation(() => Promise.resolve(new Response('{"status":"ready","files":[]}', { status: 200 })));
  posted = [];
  vi.spyOn(window, 'postMessage').mockImplementation((m: unknown) => { posted.push(m as (typeof posted)[number]); });
  // jsdom has no layout: the ruler is 1000px wide from x=0; a bar's box is its % of it.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const left = parseFloat(this.style.left) * 10 || 0; const width = parseFloat(this.style.width) * 10 || 1000;
    return { left, width, right: left + width, top: 0, bottom: 28, height: 28, x: left, y: 0, toJSON() {} } as DOMRect;
  });
  Object.assign(Element.prototype, { setPointerCapture() {}, hasPointerCapture: () => true });
});
afterEach(() => vi.restoreAllMocks());

describe('timeline math', () => {
  it('snaps to the nearest scale value', () => {
    expect(snap(260, [0, 75, 100, 150, 200, 300])).toBe(300);
    expect(snap(-40, [0, 75])).toBe(0);
  });
  it('spans a load entrance by delay and duration; a scroll one by the default duration', () => {
    expect(spanOf(readMotion(LOAD).state)).toEqual({ delay: 200, duration: 500 });
    expect(spanOf(readMotion(SCROLL).state)).toEqual({ delay: 0, duration: 700 });
  });
  it('is at least 1 s long, in 0.5 s steps', () => {
    expect(timelineLength([])).toBe(1000);
    expect(timelineLength([700, 1200])).toBe(1500);
  });
});

describe('MotionTimeline', () => {
  it('has a row per animated element: a timed bar, a scroll bar, a custom bar', () => {
    render(<MotionTimeline />);
    expect(screen.getByText('<h1>')).toBeInTheDocument();
    expect(screen.queryByText('<p>')).toBeNull();
    const bar = screen.getByTestId('motion-bar-a');
    expect(bar.style.left).toBe('20%');
    expect(bar.style.width).toBe('50%');
    expect(bar).toHaveTextContent('Fade · 500ms');
    expect(screen.getByTestId('motion-bar-c')).toHaveTextContent('while scrolling into view');
    expect(screen.getByTestId('motion-bar-d')).toHaveTextContent('Custom: lg:motion-safe:animate-edm-scene');
  });

  it('a row label selects its element', () => {
    render(<MotionTimeline />);
    fireEvent.click(screen.getByText('<h1>'));
    expect(h.select).toHaveBeenCalledWith('a', expect.objectContaining({ classes: `text-4xl ${LOAD}` }));
  });

  it('Play all plays every non-custom entrance; Stop stops them all', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    render(<MotionTimeline />);
    fireEvent.click(screen.getByLabelText('Play all'));
    const plays = posted.filter(m => m.payload.action === 'play').map(m => m.payload.key);
    expect(plays).toEqual(['a', 'c']);
    fireEvent.click(screen.getByLabelText('Stop'));
    expect(posted.at(-1)?.payload).toEqual({ action: 'stop' });
  });

  it('scrubbing the ruler seeks every entrance to its own progress', () => {
    render(<MotionTimeline />);
    fireEvent.pointerDown(screen.getByTestId('motion-ruler'), { clientX: 450, pointerId: 1 });
    const seeks = Object.fromEntries(posted.filter(m => m.payload.action === 'seek').map(m => [m.payload.key, m.payload.progress]));
    expect(seeks.a).toBeCloseTo(0.5); // (450 - 200) / 500
    expect(seeks.c).toBeCloseTo(450 / 700);
    expect(seeks.d).toBeUndefined();
  });

  it('dragging a bar moves its delay along Tailwind\'s scale', async () => {
    render(<MotionTimeline />);
    const bar = screen.getByTestId('motion-bar-a');
    fireEvent.pointerDown(bar, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(bar, { clientX: 390, pointerId: 1 }); // +90 ms → 290 → 300
    fireEvent.pointerUp(bar, { clientX: 390, pointerId: 1 });
    await waitFor(() => expect(h.setClasses).toHaveBeenCalledWith('a', 'text-4xl animate-in fill-mode-both fade-in duration-500 delay-300 ease-out motion-reduce:animate-none'));
  });

  it('dragging a bar\'s right edge changes its duration', async () => {
    render(<MotionTimeline />);
    const bar = screen.getByTestId('motion-bar-a');
    fireEvent.pointerDown(bar, { clientX: 698, pointerId: 1 }); // bar ends at 700
    fireEvent.pointerMove(bar, { clientX: 898, pointerId: 1 }); // +200 ms → 700
    fireEvent.pointerUp(bar, { clientX: 898, pointerId: 1 });
    await waitFor(() => expect(h.setClasses).toHaveBeenCalledWith('a', 'text-4xl animate-in fill-mode-both fade-in duration-700 delay-200 ease-out motion-reduce:animate-none'));
  });

  it('a click on a bar selects its element and writes nothing', () => {
    render(<MotionTimeline />);
    const bar = screen.getByTestId('motion-bar-a');
    fireEvent.pointerDown(bar, { clientX: 300, pointerId: 1 });
    fireEvent.pointerUp(bar, { clientX: 300, pointerId: 1 });
    expect(h.select).toHaveBeenCalledWith('a', expect.anything());
    expect(h.setClasses).not.toHaveBeenCalled();
  });

  it('with no entrances, says how to add one', () => {
    h.scanned = [{ key: 'b', tagName: 'P', classes: 'text-base' }];
    render(<MotionTimeline />);
    expect(screen.getByText(/No entrances on this page/)).toBeInTheDocument();
  });
});
