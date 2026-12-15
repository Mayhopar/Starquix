/** Scheduled posts (docs/plans/2026-12-13-scheduled-posts.md Task 5): the cadence preview and Apply. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';

const mockSchedule = vi.fn();
const mockTake = vi.fn();
const snapshot = { id: 'snap' };

vi.mock('@/core/collections/content-ops', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  contentOps: { schedulePosts: (...a: unknown[]) => mockSchedule(...a) },
}));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: mockTake, claimSnapshot: () => snapshot }) }));
let mockClient: { scheduleSetup: ReturnType<typeof vi.fn> } | null = null;
vi.mock('@/services/git/useGitClient', () => ({ useGitClient: () => mockClient }));

import { ScheduleDialog } from '../ScheduleDialog';

const post = (slug: string, body = '') => ({ slug, frontmatter: { title: slug, date: '2026-01-01' }, body, filePath: `src/content/blog/${slug}.mdx` });

function open(posts = ['a', 'b', 'c', 'd', 'e'].map((s) => post(s)), onDone = vi.fn()) {
  const view = render(<ScheduleDialog collection="blog" posts={posts as never} allPosts={posts as never} onClose={vi.fn()} onDone={onDone} />);
  fireEvent.change(view.getByLabelText('Start date'), { target: { value: '2026-12-14' } });
  for (const day of ['Sun', 'Tue', 'Wed', 'Fri', 'Sat']) fireEvent.click(view.getByText(day)); // leaves Mon + Thu
  fireEvent.change(view.getByLabelText('Posts per day'), { target: { value: '2' } });
  return view;
}

describe('ScheduleDialog', () => {
  beforeEach(() => { vi.clearAllMocks(); mockClient = null; mockSchedule.mockResolvedValue(undefined); });

  it('Mon+Thu, 2 a day from Dec 14: 5 posts end on Dec 21, each row shows its date', () => {
    const { getByText, getAllByText } = open();
    expect(getByText('Last post Dec 21')).toBeTruthy();
    expect(getAllByText('Dec 14')).toHaveLength(2);
    expect(getAllByText('Dec 17')).toHaveLength(2);
    expect(getAllByText('Dec 21')).toHaveLength(1);
  });

  it('Apply sends every date in list order with the claimed snapshot, then closes', async () => {
    const onDone = vi.fn();
    const { getByRole } = open(undefined, onDone);
    fireEvent.click(getByRole('button', { name: 'Schedule 5 posts' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockTake).toHaveBeenCalledTimes(1);
    expect(mockSchedule).toHaveBeenCalledWith('blog',
      { a: '2026-12-14', b: '2026-12-14', c: '2026-12-17', d: '2026-12-17', e: '2026-12-21' }, snapshot);
  });

  it('a refused batch shows the files that list posts early and stays open', async () => {
    mockSchedule.mockRejectedValue(new Error('These files list posts without the schedule filter: src/pages/rss.xml.js'));
    const onDone = vi.fn();
    const { getByRole, findByRole } = open(undefined, onDone);
    fireEvent.click(getByRole('button', { name: 'Schedule 5 posts' }));
    expect((await findByRole('alert')).textContent).toBe('These files list posts without the schedule filter: src/pages/rss.xml.js');
    expect(onDone).not.toHaveBeenCalled();
  });

  it('a post that links to a post going live later is listed; Apply stays enabled', () => {
    const { getByText, getByRole } = open([post('a', 'Read next: [B](/blog/b)'), post('x'), post('b')]); // a, x: Dec 14; b: Dec 17
    expect(getByText('a links to b, which goes live later')).toBeTruthy();
    expect((getByRole('button', { name: 'Schedule 3 posts' }) as HTMLButtonElement).disabled).toBe(false);
  });

  describe('the host section (desktop)', () => {
    const client = (...answers: object[]) => {
      const fn = vi.fn();
      for (const a of answers) fn.mockResolvedValueOnce(a);
      mockClient = { scheduleSetup: fn };
      return fn;
    };

    it('GitHub Pages: says when it rebuilds; Apply writes the workflow after the dates', async () => {
      const setup = client({ host: 'pages', public: true, wrote: false }, { host: 'pages', wrote: true });
      const onDone = vi.fn();
      const { findByText, getByText, getByRole } = open(undefined, onDone);
      expect(await findByText('GitHub rebuilds the site every day at 06:00 UTC.')).toBeTruthy();
      expect(getByText('Scheduled posts are readable in your public GitHub repo before their date.')).toBeTruthy();
      fireEvent.click(getByRole('button', { name: 'Schedule 5 posts' }));
      await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
      expect(setup.mock.calls).toEqual([[], [true]]);
      expect(mockSchedule.mock.invocationCallOrder[0]).toBeLessThan(setup.mock.invocationCallOrder[1]);
    });

    it('Vercel without the hook secret: 3 steps, Apply off; Check again finds the secret and turns Apply on', async () => {
      const setup = client({ host: 'vercel', wrote: false, secretUrl: 'https://github.com/o/r/settings/secrets/actions/new' }, { host: 'vercel', wrote: false });
      const { findByText, getByText, getByRole } = open();
      expect(await findByText('2. Open GitHub, name it STARQUIX_DEPLOY_HOOK, paste, Add secret.')).toBeTruthy();
      expect((getByRole('button', { name: 'Schedule 5 posts' }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(getByText('Check again'));
      expect(await findByText('Deploy hook saved in GitHub. GitHub calls it every day at 06:00 UTC.')).toBeTruthy();
      expect((getByRole('button', { name: 'Schedule 5 posts' }) as HTMLButtonElement).disabled).toBe(false);
      expect(setup).toHaveBeenCalledTimes(2);
    });

    it('Cloudflare: no workflow is written on Apply', async () => {
      const setup = client({ host: 'cloudflare', wrote: false });
      const onDone = vi.fn();
      const { findByText, getByRole } = open(undefined, onDone);
      expect(await findByText('Starquix publishes due posts while it runs. Turn on Open at login in Settings.')).toBeTruthy();
      fireEvent.click(getByRole('button', { name: 'Schedule 5 posts' }));
      await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
      expect(setup).toHaveBeenCalledTimes(1);
    });
  });
});

