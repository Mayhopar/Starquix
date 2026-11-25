import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { render, renderHook, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { db } from '@/db';
import { writeProjectFile } from '@/db/projectFiles';
import { promptFor, REPORT_FILE, type ImportReport } from '@/services/wpImport/report';
import { ImportReportPanel } from './ImportReportPanel';
import { useImportReport } from './useImportReport';

const { localFetch } = vi.hoisted(() => ({ localFetch: vi.fn(async (_route: string, _init?: RequestInit) => new Response('{}')) }));
vi.mock('@/utils/sqLocalBase', () => ({ localFetch }));

const report: ImportReport = { version: 1, site: 'https://ex.com/', pages: ['/', '/about/'], items: [
  { kind: 'motion', what: 'div "Slide one"', part: { tag: 'div', name: 'Slide one' }, detail: { changes: ['class'] }, pages: ['/'] },
  { kind: 'click', what: 'button "Menu"', part: { tag: 'button', name: 'Menu' }, detail: {}, content: 'About → /about/', pages: ['/', '/about/'] },
] };
const { reveal } = vi.hoisted(() => ({ reveal: vi.fn(async (_item: unknown): Promise<'shown' | 'page' | 'missing'> => 'shown') }));
vi.mock('./useRevealPart', () => ({ useRevealPart: () => reveal }));

const withPopup: ImportReport = { ...report, items: [...report.items, { kind: 'popup', what: 'Subscribe now', detail: { source: 'overlay' }, pages: ['/'], done: true }] };
const onDone = vi.fn();
const panel = (props: Partial<React.ComponentProps<typeof ImportReportPanel>> = {}) =>
  render(<ImportReportPanel report={withPopup} previewUrl="http://127.0.0.1:4321" onCompare={vi.fn()} onDone={onDone} progress={null} failure={null} {...props} />);
let clipboard = '';
beforeEach(() => {
  reveal.mockClear(); onDone.mockClear(); clipboard = '';
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async (t: string) => { clipboard = t; }) } });
});

describe('ImportReportPanel (a checklist)', () => {
  it('sections are headers you can fold, with what’s left; each part by name with where it is; done so far', () => {
    panel();
    expect(screen.getByText('ex.com')).toBeTruthy();
    expect(screen.getByText('1/3')).toBeTruthy();                // 1 of 3 ticked off
    expect(screen.getByText('Moves by itself')).toBeTruthy();
    expect(screen.getAllByText('1 left').length).toBe(2);
    expect(screen.getByText('Done')).toBeTruthy();                // Popups left out: all ticked
    expect(screen.queryByText('Forms')).toBeNull();
    expect(screen.getByText('Menu')).toBeTruthy();
    expect(screen.getByText('2 pages')).toBeTruthy();
    fireEvent.click(screen.getByText('Moves by itself'));        // folds it
    expect(screen.queryByText('Slide one')).toBeNull();
  });

  it('a tick marks a part done (or not); it doesn’t open anything', () => {
    panel();
    fireEvent.click(screen.getByLabelText('Done: Menu'));
    expect(onDone).toHaveBeenCalledWith(withPopup.items[1], true);
    fireEvent.click(screen.getByLabelText('Done: Subscribe now'));
    expect(onDone).toHaveBeenCalledWith(withPopup.items[2], false);
    expect(reveal).not.toHaveBeenCalled();
  });

  it('a click on a part opens its page with the part selected; one no longer there says so', async () => {
    panel();
    fireEvent.click(screen.getByText('Menu'));
    await waitFor(() => expect(reveal).toHaveBeenCalledWith(withPopup.items[1]));
    reveal.mockResolvedValueOnce('missing');
    fireEvent.click(screen.getByText('Slide one'));
    expect(await screen.findByText('“Slide one” isn’t on the page any more.')).toBeTruthy();
  });

  it('Copy prompt: a prompt for what’s left — ticked parts out; nothing left, nothing to copy', async () => {
    const { unmount } = panel();
    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));
    await waitFor(() => expect(clipboard).toBe(promptFor(withPopup.items.slice(0, 2), withPopup)));
    expect(screen.getByText('Copied')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /send|fix with/i })).toBeNull();
    unmount();
    panel({ report: { ...withPopup, items: withPopup.items.map((i) => ({ ...i, done: true })) } });
    expect((screen.getByRole('button', { name: 'Copy prompt' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('compares once the preview runs; shows progress, a failure, and each page’s result', () => {
    const onCompare = vi.fn();
    const props = { report, onCompare, onDone };
    const { rerender } = render(<ImportReportPanel {...props} previewUrl={null} progress={null} failure={null} />);
    expect((screen.getByRole('button', { name: 'Compare with live site' }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<ImportReportPanel {...props} previewUrl="http://127.0.0.1:4321" progress={null} failure={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare with live site' }));
    expect(onCompare).toHaveBeenCalledWith('http://127.0.0.1:4321');
    rerender(<ImportReportPanel {...props} previewUrl="http://127.0.0.1:4321" progress={[1, 3]} failure="Comparing with the live site needs the Starquix desktop app." />);
    expect(screen.getByText('1 / 3')).toBeTruthy();
    expect(screen.getByText('Comparing with the live site needs the Starquix desktop app.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Compare with live site' }) as HTMLButtonElement).disabled).toBe(true);
    const compared = { ...report, compare: { pages: [{ route: '/', widths: [{ width: 375, mismatch: 0.021 }, { width: 1440, mismatch: 0.004 }] },
      { route: '/about/', error: 'Couldn’t compare: timeout' }] } };
    rerender(<ImportReportPanel {...props} report={compared} previewUrl="http://127.0.0.1:4321" progress={null} failure={null} />);
    expect(screen.getByText('2.1 %')).toBeTruthy();
    expect(screen.getByText('Failed')).toBeTruthy();
  });

  it('nothing to rebuild: says so, and offers the comparison', () => {
    const onCompare = vi.fn();
    panel({ report: { ...report, items: [] }, onCompare });
    expect(screen.getByText('Nothing needs AI')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy prompt' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Compare with live site' })[1]);
    expect(onCompare).toHaveBeenCalled();
  });
});

describe('useImportReport', () => {
  beforeEach(async () => { await db.delete(); await db.open(); });
  afterEach(() => { delete (globalThis as { sqDesktop?: unknown }).sqDesktop; });
  const save = (text: string) => writeProjectFile('p1', REPORT_FILE, new TextEncoder().encode(text));

  it('none for a project without a report; unreadable for a file that isn’t one; ready otherwise', async () => {
    const none = renderHook(() => useImportReport('p1'));
    await waitFor(() => expect(none.result.current.state).toEqual({ status: 'none' }));
    await save('{oops');
    const bad = renderHook(() => useImportReport('p1'));
    await waitFor(() => expect(bad.result.current.state).toEqual({ status: 'unreadable' }));
    await save(JSON.stringify(report));
    const ok = renderHook(() => useImportReport('p1'));
    await waitFor(() => expect(ok.result.current.state).toEqual({ status: 'ready', report }));
  });

  it('a comparison is saved into the project’s report file, in the project folder', async () => {
    await save(JSON.stringify(report));
    (globalThis as { sqDesktop?: unknown }).sqDesktop = { wpImport: { compare: vi.fn(async () => [
      { width: 375, capped: false, mismatch: 0.5, areas: [{ x: 0, y: 0, w: 100, h: 100, part: { tag: 'footer', id: '', name: '' } }] }]) } };
    const { result } = renderHook(() => useImportReport('p1'));
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    await act(() => result.current.compare('http://127.0.0.1:4321'));
    const [route, init] = localFetch.mock.calls[0];
    expect(route).toBe('/__sq/local/import-report');
    const body = JSON.parse(String(init?.body));
    expect(body.path).toBe('wc://p1');
    const saved = JSON.parse(body.text);
    expect(saved.items.at(-1)).toMatchObject({ kind: 'differs', what: 'footer' });
    expect(result.current.state).toMatchObject({ status: 'ready', report: { compare: { pages: [{ route: '/' }, { route: '/about/' }] } } });
    expect(result.current.progress).toBeNull();
  });

  it('a tick is saved in the report file; a failed save puts it back and says so', async () => {
    await save(JSON.stringify(report));
    const { result } = renderHook(() => useImportReport('p1'));
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    localFetch.mockClear();
    await act(() => result.current.setDone(report.items[1], true));
    expect(JSON.parse(JSON.parse(String(localFetch.mock.calls[0][1]?.body)).text).items[1].done).toBe(true);
    expect(result.current.state).toMatchObject({ report: { items: [{}, { done: true }] } });
    localFetch.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    await act(() => result.current.setDone(report.items[0], true));
    expect(result.current.state).toMatchObject({ report: { items: [{ kind: 'motion' }, { done: true }] } });
    expect((result.current.state as { report: ImportReport }).report.items[0].done).toBeUndefined();
    expect(result.current.failure).toBe('The report couldn’t be saved in the project.');
  });
});
