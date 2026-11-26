import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ImportProjectModal } from './ImportProjectModal';

vi.mock('@/services/wpImport/importFromUrl', async (original) => ({
  ...(await original<typeof import('@/services/wpImport/importFromUrl')>()), // its pure helpers (the page count, the minutes)
  desktopWpImport: () => ({}),
  normalizeSiteUrl: (u: string) => (u.startsWith('http') ? u : `https://${u}/`),
  progressLabel: (p: { phase: string; done?: number; total?: number }) => (p.phase === 'capturing' ? `Capturing ${p.done} of ${p.total}…` : 'Working…'),
  importFromUrl: vi.fn(async (url: string, _n: string, { onProgress, signal, choose }: { onProgress: (p: unknown) => void; signal: AbortSignal; choose: (groups: unknown[]) => Promise<string[]> }) => {
    onProgress({ phase: 'capturing', done: 1, total: 2 });
    if (url.includes('big')) { // a big site: it asks which groups to take
      const keys = await choose([{ key: '', name: 'Pages', pages: 12, home: true }, { key: 'type:post', name: 'Post', pages: 340 }, { key: 'url:shop', name: '/shop/…', pages: 80 }]);
      return { projectId: `browser_${keys.join('+')}`, fileCount: 1, skipped: 0 };
    }
    if (url.includes('slow')) await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Import cancelled', 'AbortError'))));
    return { projectId: 'browser_w', fileCount: 1, skipped: 0 };
  }),
}));

describe('ImportProjectModal — website URL (desktop)', () => {
  it('names the project after the host and imports the site', async () => {
    const onImported = vi.fn();
    render(<ImportProjectModal isOpen onClose={() => {}} onImported={onImported} />);
    fireEvent.change(screen.getByLabelText('Website URL'), { target: { value: 'ex.com' } });
    expect((screen.getByLabelText('Project name') as HTMLInputElement).value).toBe('ex.com');
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(onImported).toHaveBeenCalledWith('browser_w'));
  });

  it('is the window for both ways in; Cancel while a website is being imported stops it: nothing is created, nothing is said', async () => {
    const [onImported, onClose] = [vi.fn(), vi.fn()];
    render(<ImportProjectModal isOpen onClose={onClose} onImported={onImported} />);
    expect(screen.getByText('Import project')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Website URL'), { target: { value: 'slow.example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Capturing 1 of 2…/ })).toBeTruthy()); // it says what it is doing
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onImported).not.toHaveBeenCalled();
    expect(screen.queryByText('Could not import this website')).toBeNull();
  });

  it('a big site: the window lists what was found, group by group with its count, all ticked; unticking takes a group out; the primary says how many pages', async () => {
    const onImported = vi.fn();
    render(<ImportProjectModal isOpen onClose={() => {}} onImported={onImported} />);
    fireEvent.change(screen.getByLabelText('Website URL'), { target: { value: 'big.example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import 432 pages' })).toBeTruthy());
    expect(['Pages', 'Post', '/shop/…'].map((name) => (screen.getByRole('checkbox', { name }) as HTMLInputElement).checked)).toEqual([true, true, true]);
    expect(screen.getByText('340')).toBeTruthy();
    expect(screen.getByText('About 50 min')).toBeTruthy();
    expect(screen.queryByLabelText('Website URL')).toBeNull(); // the form is settled: the list takes its place
    fireEvent.click(screen.getByRole('checkbox', { name: 'Post' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pages' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import 81 pages' })); // the shop, and the home page: it always comes
    await waitFor(() => expect(onImported).toHaveBeenCalledWith('browser_url:shop'));
  });
});
