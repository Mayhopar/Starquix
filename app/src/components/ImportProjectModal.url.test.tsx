import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ImportProjectModal } from './ImportProjectModal';

vi.mock('@/services/wpImport/importFromUrl', () => ({
  desktopWpImport: () => ({}),
  normalizeSiteUrl: (u: string) => (u.startsWith('http') ? u : `https://${u}/`),
  importFromUrl: vi.fn(async (_u: string, _n: string, progress: (d: number, t: number) => void) => {
    progress(1, 2);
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
});
