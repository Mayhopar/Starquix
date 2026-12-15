import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const h = vi.hoisted(() => ({
  key: 'src/pages/index.astro:5:3' as string | null,
  elements: [] as { key: string; tagName: string; classes: string }[],
  store: null as string | null,
  file: '' as string,
  order: [] as string[],
  setClasses: vi.fn(),
  setPreview: vi.fn(),
}));

vi.mock('@/context/SelectionContext', () => ({
  useSelectedElement: () => ({ key: h.key }),
  useScannedElements: () => ({ scannedElements: h.elements }),
}));
vi.mock('@/context/ClassStoreContext', () => ({
  useClassStore: () => ({ setClasses: h.setClasses, getStoredClasses: () => h.store, state: h.store }),
}));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: vi.fn(), claimSnapshot: () => undefined }) }));
// The page runs no CSS animations of its own (motion v3 reads them from the canvas frame).
vi.mock('@/components/Footer/motion/motionQuery', () => ({ askFrames: async () => [] }));
vi.mock('@/context/ToolContext', () => ({ useTool: () => ({ setPreview: h.setPreview }) }));
vi.mock('@/utils/localElementSource', () => ({
  readLocalFile: async () => h.file,
  rewriteLocalFile: async (_file: string, compute: (before: string | null) => string) => {
    h.order.push('keyframes');
    h.file = compute(h.file);
    return { created: false, changed: true };
  },
}));

import { AnimationsSection } from '../AnimationsBlock';
import { setMotionUi } from '@/components/Footer/motion/useMotion';
import { findKeyframes } from '@/components/Footer/motion/motionKeyframes';

const PAGE = '---\n---\n<h1 class="text-5xl">Hi</h1>\n';
const AGENT_CLASSES = 'text-5xl animate-[sq-h1-ab12_1000ms_linear_0ms_both] motion-reduce:animate-none';
const AGENT_FILE = `${PAGE}<style is:global>\n  /* Starquix motion: edit in the Motion tab */\n  @keyframes sq-h1-ab12 {\n    0% { translate: 0px 40px; opacity: 0; animation-timing-function: cubic-bezier(0, 0, 0.2, 1) }\n    100% { translate: 0px 0px; opacity: 1 }\n  }\n</style>\n`;
let posted: Array<{ type: string; payload: Record<string, unknown> }>;

function setElement(classes: string, file = PAGE, key = 'src/pages/index.astro:5:3') {
  h.key = key;
  h.elements = [{ key, tagName: 'H1', classes }];
  h.store = classes;
  h.file = file;
}

beforeEach(() => {
  vi.clearAllMocks();
  setMotionUi({ axis: 'time', at: 0, open: false });
  setElement('text-5xl');
  h.order = [];
  h.setClasses.mockImplementation((_k: string, c: string) => { h.order.push('class'); h.store = c; return Promise.resolve(true); });
  posted = [];
  vi.spyOn(window, 'postMessage').mockImplementation((m: unknown) => { posted.push(m as (typeof posted)[number]); });
});

describe('Animations section', () => {
  it('+ writes the class, then the keyframes into the same .astro file, and plays it', async () => {
    render(<AnimationsSection />);
    fireEvent.click(screen.getByLabelText('Add animation'));
    await waitFor(() => expect(h.order).toEqual(['class', 'keyframes']));
    const [name] = [...findKeyframes(h.file).keys()];
    expect(name).toMatch(/^sq-h1-[0-9a-f]{4}$/);
    expect(h.file).toContain('<style is:global>');
    expect(h.store).toBe(`text-5xl animate-[${name}_700ms_linear_0ms_both] motion-reduce:animate-none`);
    expect(posted[0]).toEqual({ type: 'SYNC_MOTION_PREVIEW', payload: expect.objectContaining({ action: 'play', duration: 700 }) });
  });

  it('an agent\'s animation shows its key points; the playhead\'s pose is in the fields', async () => {
    setElement(AGENT_CLASSES, AGENT_FILE);
    render(<AnimationsSection />);
    expect(await screen.findByText(/◆ 1 of 2 · 0.00s/)).toBeInTheDocument();
    expect(screen.getByLabelText('Y')).toHaveValue(40);
    expect(screen.getByLabelText('Opacity')).toHaveValue(0);
    expect(screen.getByLabelText('Easing')).toHaveValue('out');
    act(() => setMotionUi({ at: 500 }));
    expect(screen.getByText(/No key point at 0.50s/)).toBeInTheDocument();
    expect(screen.getByLabelText('Y')).toHaveValue(20);
  });

  it('a value changed between key points adds one there; only the keyframes change', async () => {
    setElement(AGENT_CLASSES, AGENT_FILE);
    setMotionUi({ at: 500 });
    render(<AnimationsSection />);
    await screen.findByText(/No key point/);
    fireEvent.change(screen.getByLabelText('X'), { target: { value: '120' } });
    await waitFor(() => expect(h.order).toEqual(['keyframes']));
    expect(h.file).toContain('50% { translate: 120px 20px; opacity: 0.5');
    expect(h.setClasses).not.toHaveBeenCalled();
  });

  it('a value changed after the last key point stretches the class\'s duration', async () => {
    setElement(AGENT_CLASSES, AGENT_FILE);
    setMotionUi({ at: 2000 });
    render(<AnimationsSection />);
    await screen.findByText(/No key point/);
    fireEvent.change(screen.getByLabelText('Rotation'), { target: { value: '90' } });
    await waitFor(() => expect(h.order).toEqual(['class', 'keyframes']));
    expect(h.store).toBe('text-5xl animate-[sq-h1-ab12_2000ms_linear_0ms_both] motion-reduce:animate-none');
  });

  it('Plays: loop adds infinite, while scrolling moves it to the element\'s trip', async () => {
    setElement(AGENT_CLASSES, AGENT_FILE);
    render(<AnimationsSection />);
    await screen.findByText(/◆ 1 of 2/);
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'loop' } });
    await waitFor(() => expect(h.store).toContain('_infinite_both]'));
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'scroll' } });
    await waitFor(() => expect(h.store).toBe('text-5xl animate-[sq-h1-ab12_auto_linear_both] [animation-timeline:view()] [animation-range:cover_0%_cover_50%] motion-reduce:animate-none'));
  });

  it('remove writes the class first, then deletes the keyframes and the empty block', async () => {
    setElement(AGENT_CLASSES, AGENT_FILE);
    render(<AnimationsSection />);
    await screen.findByText(/◆ 1 of 2/);
    fireEvent.click(screen.getByLabelText('Remove animation'));
    await waitFor(() => expect(h.order).toEqual(['class', 'keyframes']));
    expect(h.store).toBe('text-5xl');
    expect(h.file).toBe(PAGE);
  });

  it('a hand-coded animation is "Custom animation from code" with a preview button and no +', () => {
    setElement('lg:motion-safe:animate-edm-scene p-4');
    render(<AnimationsSection />);
    expect(screen.getByText(/Custom animation from code: lg:motion-safe:animate-edm-scene/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Add animation')).toBeNull();
    fireEvent.click(screen.getByText('Open preview'));
    expect(h.setPreview).toHaveBeenCalledWith(true);
  });

  it('an element outside an .astro file gets a plain reason and nothing is written', async () => {
    setElement('p-4', '', 'src/components/Card.tsx:3:5');
    render(<AnimationsSection />);
    fireEvent.click(screen.getByLabelText('Add animation'));
    expect(await screen.findByText('Animations need an .astro file. This element is in src/components/Card.tsx.')).toBeInTheDocument();
    expect(h.order).toEqual([]);
  });

  it('renders nothing with no selection', () => {
    h.key = null;
    const { container } = render(<AnimationsSection />);
    expect(container).toBeEmptyDOMElement();
  });
});
