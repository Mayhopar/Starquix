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
  { kind: 'motion', what: 'div "Slide one"', detail: { changes: ['class'] }, pages: ['/'] },
  { kind: 'click', what: 'button "Menu"', detail: {}, content: 'About → /about/', pages: ['/', '/about/'] },
] };
const { handOff } = vi.hoisted(() => ({ handOff: vi.fn(async (_t: string, _p: string, _id: string) => 'started') }));
vi.mock('./handOff', async (original) => ({ ...(await original<typeof import('./handOff')>()), handOff }));

const panel = (props: Partial<React.ComponentProps<typeof ImportReportPanel>> = {}) =>
  render(<ImportReportPanel report={report} projectId="p1" previewUrl="http://127.0.0.1:4321" onCompare={vi.fn()} progress={null}
    failure={null} agents={{ claude: true, codex: false }} {...props} />);
let clipboard = '';
beforeEach(() => {
  handOff.mockClear(); clipboard = '';
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async (t: string) => { clipboard = t; }) } });
});

describe('ImportReportPanel', () => {
  it('lists the items under what they do, with where they are', () => {
    panel();
    expect(screen.getByText('ex.com')).toBeTruthy();
    expect(screen.getByText('Moves by itself')).toBeTruthy();
    expect(screen.getByText('Reacts to clicks')).toBeTruthy();
    expect(screen.queryByText('Forms')).toBeNull(); // a kind with no items has no header
    expect(screen.getByText('button "Menu"')).toBeTruthy();
    expect(screen.getByText('2 pages')).toBeTruthy();
  });

  it('Copy puts the prompt for everything on the clipboard', async () => {
    panel();
    fireEvent.click(screen.getByRole('button', { name: 'Copy the prompt for all' }));
    await waitFor(() => expect(clipboard).toBe(promptFor(report.items, report)));
    expect(screen.getByText('Copied')).toBeTruthy();
  });

  it('Send offers Starquix AI and the agents the user is signed in to, and hands everything to the one picked', async () => {
    panel();
    fireEvent.click(screen.getByRole('button', { name: 'Send all to an AI agent' }));
    expect(screen.getByText('Fix with Starquix AI')).toBeTruthy();
    expect(screen.getByText('Send to Claude Code')).toBeTruthy();
    expect(screen.queryByText('Send to Codex')).toBeNull(); // not signed in
    fireEvent.click(screen.getByText('Send to Claude Code'));
    await waitFor(() => expect(handOff).toHaveBeenCalledWith('claude', promptFor(report.items, report), 'p1'));
    expect(await screen.findByText('Claude Code started in the Terminal.')).toBeTruthy();
  });

  it('one item: its menu copies its prompt or hands it over', async () => {
    panel();
    fireEvent.click(screen.getByRole('button', { name: 'Fix with AI: button "Menu"' }));
    fireEvent.click(screen.getByText('Copy prompt'));
    await waitFor(() => expect(clipboard).toBe(promptFor([report.items[1]], report)));
    fireEvent.click(screen.getByRole('button', { name: 'Fix with AI: button "Menu"' }));
    fireEvent.click(screen.getByText('Fix with Starquix AI'));
    await waitFor(() => expect(handOff).toHaveBeenCalledWith('starquix', promptFor([report.items[1]], report), 'p1'));
  });

  it('a busy Terminal says what to do instead', async () => {
    handOff.mockResolvedValueOnce('copied');
    panel();
    fireEvent.click(screen.getByRole('button', { name: 'Send all to an AI agent' }));
    fireEvent.click(screen.getByText('Send to Claude Code'));
    expect(await screen.findByText('The Terminal is busy.')).toBeTruthy();
  });

  it('compares once the preview runs; shows progress, a failure, and each page’s result', () => {
    const onCompare = vi.fn();
    const props = { report, projectId: 'p1', onCompare, agents: { claude: false, codex: false } };
    const { rerender } = render(<ImportReportPanel {...props} previewUrl={null} progress={null} failure={null} />);
    expect((screen.getByRole('button', { name: 'Compare with live site' }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<ImportReportPanel {...props} previewUrl="http://127.0.0.1:4321" progress={null} failure={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare with live site' }));
    expect(onCompare).toHaveBeenCalledWith('http://127.0.0.1:4321');
    rerender(<ImportReportPanel {...props} previewUrl="http://127.0.0.1:4321" progress={[1, 3]} failure="Comparing needs the desktop app." />);
    expect(screen.getByText('1 / 3')).toBeTruthy();
    expect(screen.getByText('Couldn’t compare with the live site.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Compare with live site' }) as HTMLButtonElement).disabled).toBe(true); // one run at a time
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
    expect(screen.queryByText('Fix all with AI')).toBeNull();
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
});
