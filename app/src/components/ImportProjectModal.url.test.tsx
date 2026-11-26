import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ImportProjectModal } from './ImportProjectModal';

vi.mock('@/services/wpImport/importFromUrl', () => ({
  desktopWpImport: () => ({}),
  normalizeSiteUrl: (u: string) => (u.startsWith('http') ? u : `https://${u}/`),
  progressLabel: (p: { phase: string; done?: number; total?: number }) => (p.phase === 'capturing' ? `Capturing ${p.done} of ${p.total}…` : 'Working…'),
  importFromUrl: vi.fn(async (url: string, _n: string, { onProgress, signal }: { onProgress: (p: unknown) => void; signal: AbortSignal }) => {
    onProgress({ phase: 'capturing', done: 1, total: 2 });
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
});
