import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  key: 'src/pages/index.astro:5:3' as string | null,
  classes: 'p-4',
  store: null as string | null,
  projectId: 'p1',
  setClasses: vi.fn(),
  setPreview: vi.fn(),
  localFetch: vi.fn(),
}));

vi.mock('@/context/SelectionContext', () => ({
  useSelectedElement: () => ({ key: h.key, classes: h.classes }),
  useScannedElements: () => ({ scannedElements: [], scannedByKey: new Map() }),
}));
vi.mock('@/context/ClassStoreContext', () => ({
  useClassStore: () => ({ setClasses: h.setClasses, getStoredClasses: () => h.store }),
  useElementClasses: () => h.store,
}));
vi.mock('@/context/ToolContext', () => ({ useTool: () => ({ setPreview: h.setPreview }) }));
vi.mock('@/store/hooks', () => ({ useProjectId: () => h.projectId }));
vi.mock('@/utils/localMode', () => ({ findLocalProjectEntry: () => ({ path: '/Users/me/Starquix/site' }), PROJECT_NOT_READY: 'not ready' }));
vi.mock('@/utils/sqLocalBase', () => ({ localFetch: h.localFetch }));

import { AnimationsSection } from '../AnimationsBlock';

const ok = () => Promise.resolve(new Response(JSON.stringify({ status: 'added', files: [] }), { status: 200 }));
const ENTRANCE = 'animate-in fill-mode-both fade-in duration-700 ease-out motion-reduce:animate-none';
let project = 0;
let posted: Array<{ type: string; payload: Record<string, unknown> }>;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(h, { key: 'src/pages/index.astro:5:3', classes: 'p-4', store: null, projectId: `p${++project}` });
  h.localFetch.mockImplementation(ok);
  h.setClasses.mockResolvedValue(true);
  posted = [];
  vi.spyOn(window, 'postMessage').mockImplementation((m: unknown) => { posted.push(m as (typeof posted)[number]); });
});

describe('Animations section', () => {
  it('+ checks setup, writes the default entrance (fade + move), then edits the config, and plays it', async () => {
    const order: string[] = [];
    h.localFetch.mockImplementation((_: string, init: RequestInit) => { order.push(JSON.parse(String(init.body)).dryRun ? 'check' : 'setup'); return ok(); });
    h.setClasses.mockImplementation(() => { order.push('classes'); return Promise.resolve(true); });
    render(<AnimationsSection />);
    fireEvent.click(screen.getByLabelText('Add animation'));
    await waitFor(() => expect(order).toEqual(['check', 'classes', 'setup']));
    expect(h.localFetch).toHaveBeenLastCalledWith('/__sq/local/motion-setup', expect.objectContaining({ body: JSON.stringify({ path: '/Users/me/Starquix/site', dryRun: false }) }));
    expect(h.setClasses).toHaveBeenCalledWith(h.key, 'p-4 animate-in fill-mode-both fade-in slide-in-from-bottom-6 duration-700 ease-out motion-reduce:animate-none');
    expect(posted.at(-1)).toEqual({ type: 'SYNC_MOTION_PREVIEW', payload: expect.objectContaining({ key: h.key, action: 'play', duration: 700 }) });
  });

  it('a change writes onto the store\'s fresh classes; setup runs once per project', async () => {
    h.store = `p-4 text-lg ${ENTRANCE}`;
    render(<AnimationsSection />);
    fireEvent.change(screen.getByLabelText('Fade from'), { target: { value: '50' } });
    await waitFor(() => expect(h.setClasses).toHaveBeenCalledTimes(1));
    expect(h.setClasses).toHaveBeenLastCalledWith(h.key, 'p-4 text-lg animate-in fill-mode-both fade-in-50 duration-700 ease-out motion-reduce:animate-none');
    fireEvent.change(screen.getByLabelText('Delay'), { target: { value: '200' } });
    await waitFor(() => expect(h.setClasses).toHaveBeenCalledTimes(2));
    expect(h.localFetch).toHaveBeenCalledTimes(2); // the check and the setup, once
  });

  it('a class write that fails leaves the config alone', async () => {
    h.setClasses.mockResolvedValue(false);
    render(<AnimationsSection />);
    fireEvent.click(screen.getByLabelText('Add animation'));
    await waitFor(() => expect(h.setClasses).toHaveBeenCalledTimes(1));
    expect(h.localFetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(h.localFetch.mock.calls[0][1].body).dryRun).toBe(true);
  });

  it('a refused setup shows the reason and the lines to copy, and writes nothing', async () => {
    h.localFetch.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ error: 'Starquix could not edit tailwind.config.mjs.', manual: 'plugins: [sqMotion]' }), { status: 422 })));
    render(<AnimationsSection />);
    fireEvent.click(screen.getByLabelText('Add animation'));
    expect(await screen.findByText('Starquix could not edit tailwind.config.mjs.')).toBeInTheDocument();
    expect(screen.getByText('Copy lines')).toBeInTheDocument();
    expect(h.setClasses).not.toHaveBeenCalled();
  });

  it('+ on an entrance lists the effects it lacks and stacks the picked one', async () => {
    h.store = `p-4 ${ENTRANCE}`;
    render(<AnimationsSection />);
    fireEvent.click(screen.getByLabelText('Add animation'));
    expect(screen.queryByText('Fade', { selector: '[role=menuitem] *, [role=menuitem]' })).toBeNull();
    fireEvent.click(await screen.findByText('Scale'));
    await waitFor(() => expect(h.setClasses).toHaveBeenCalledWith(h.key, 'p-4 animate-in fill-mode-both fade-in zoom-in-95 duration-700 ease-out motion-reduce:animate-none'));
  });

  it('removing the last effect removes the entrance without setup, and stops the preview', async () => {
    h.store = `p-4 ${ENTRANCE}`;
    render(<AnimationsSection />);
    fireEvent.click(screen.getByLabelText('Remove fade'));
    await waitFor(() => expect(h.setClasses).toHaveBeenCalledWith(h.key, 'p-4'));
    expect(h.localFetch).not.toHaveBeenCalled();
    expect(posted.at(-1)?.payload).toEqual({ key: h.key, action: 'stop' });
  });

  it('easing offers Figma\'s curves, the back ones as arbitrary values', async () => {
    h.store = `p-4 ${ENTRANCE}`;
    render(<AnimationsSection />);
    fireEvent.change(screen.getByLabelText('Easing'), { target: { value: 'out-back' } });
    await waitFor(() => expect(h.setClasses).toHaveBeenCalledWith(h.key, 'p-4 animate-in fill-mode-both fade-in duration-700 ease-[cubic-bezier(0.34,1.56,0.64,1)] motion-reduce:animate-none'));
  });

  it('scroll hides duration and delay', () => {
    h.store = 'animate-in fill-mode-both fade-in ease-out [animation-timeline:view()] [animation-range:entry] motion-reduce:animate-none';
    render(<AnimationsSection />);
    expect(screen.queryByLabelText('Duration')).toBeNull();
    expect(screen.getByText(/Scrolling sets the timing/)).toBeInTheDocument();
  });

  it('a hand-coded animation is "Custom animation from code" with a preview button and no +', () => {
    h.store = 'lg:motion-safe:animate-edm-scene p-4';
    render(<AnimationsSection />);
    expect(screen.getByText(/Custom animation from code: lg:motion-safe:animate-edm-scene/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Add animation')).toBeNull();
    fireEvent.click(screen.getByText('Open preview'));
    expect(h.setPreview).toHaveBeenCalledWith(true);
  });

  it('warns when the element has its own transform or transitions', () => {
    h.store = '-translate-x-1/2 transition-opacity animate-in fade-in duration-700 ease-out';
    render(<AnimationsSection />);
    expect(screen.getByText(/own transform/)).toBeInTheDocument();
    expect(screen.getByText(/also time this element/)).toBeInTheDocument();
  });

  it('renders nothing with no selection', () => {
    h.key = null;
    const { container } = render(<AnimationsSection />);
    expect(container).toBeEmptyDOMElement();
  });
});
