import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NumbersQuestion, NumbersSettings } from '../NumbersQuestion';

beforeEach(() => {
  localStorage.clear();
  vi.stubEnv('VITE_SQ_NUMBERS_URL', 'https://numbers.test/e');
  vi.stubEnv('VITE_SQ_VERSION', '0.4.0');
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(null, { status: 204 }))));
});
const state = () => JSON.parse(localStorage.getItem('sq:numbers')!);
const sent = () => vi.mocked(fetch).mock.calls.filter(c => !String(c[0]).endsWith('/forget')).map(c => JSON.parse(String(c[1]?.body)).name);
const forgets = () => vi.mocked(fetch).mock.calls.filter(c => String(c[0]).endsWith('/forget'));

describe('NumbersQuestion', () => {
  it('asks once on a fresh install, names everything a yes sends, and sends nothing while shown', () => {
    render(<NumbersQuestion />);
    expect(screen.getByText('Help us fix the bugs')).toBeTruthy();
    expect(screen.queryByText('You opened the app')).toBeNull(); // both lists start closed (owner, 12 December)
    fireEvent.click(screen.getByText('What you can share'));
    fireEvent.click(screen.getByText('What you never share'));
    for (const line of ['You opened the app', 'You made a project', 'You used AI', 'You published a site, or a publish failed',
      'You imported a website by its address, and if it worked', "The desktop app's version, and Mac, Windows, Linux or other",
      'The week you said yes, how many weeks ago that was, and a random ID (not your name)', 'Who you are: we never ask your name or email', 'Your AI chats and keys']) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.getByText(/If you say no, nothing is sent\. If you say yes, we keep what you share for 12 months.*Cloudflare in the EU\..*we delete it/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('a yes stores a random install number and closes', () => {
    render(<NumbersQuestion />);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, help out' }));
    expect(state().share).toBe(true);
    expect(state().id).toMatch(/^[0-9a-f]{32}$/);
    expect(sent()).toEqual(['First Run', 'Still Here']);
    expect(screen.queryByText('Help us fix the bugs')).toBeNull();
  });
  it('a no stores no number and is never asked again', () => {
    const first = render(<NumbersQuestion />);
    fireEvent.click(screen.getByRole('button', { name: 'No thanks' }));
    expect(state().share).toBe(false);
    expect(state().id).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    first.unmount(); render(<NumbersQuestion />);
    expect(screen.queryByText('Help us fix the bugs')).toBeNull();
  });
  it('closing the window counts as a no', () => {
    render(<NumbersQuestion />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(state().share).toBe(false);
    expect(screen.queryByText('Help us fix the bugs')).toBeNull();
  });
  it('Yes is the yellow button, No the plain one, both the same size (owner, 12 December)', () => {
    render(<NumbersQuestion />);
    const no = screen.getByRole('button', { name: 'No thanks' }).className, yes = screen.getByRole('button', { name: 'Yes, help out' }).className;
    expect(yes).toContain('bg-btn-primary-fill-default');
    expect(no).toContain('bg-btn-plain-fill-default');
    for (const c of [no, yes]) expect(c).toContain('h-10');
  });
  it("hovering Oleg's pill lights up the Discord button", () => {
    render(<NumbersQuestion />);
    const discord = () => screen.getByRole('button', { name: "Join Starquix's Discord" }).className;
    const pill = screen.getByText('Oleg');
    expect(discord()).not.toContain('ring-accent');
    fireEvent.mouseEnter(pill);
    expect(discord()).toContain('ring-accent');
    fireEvent.mouseLeave(pill);
    expect(discord()).not.toContain('ring-accent');
  });
  it('does not appear when the build names no collector', () => {
    vi.stubEnv('VITE_SQ_NUMBERS_URL', '');
    render(<NumbersQuestion />);
    expect(screen.queryByText('Help us fix the bugs')).toBeNull();
  });
});

describe('NumbersSettings', () => {
  it('one row: the switch, 16px, "Share usage counts", and on the right a link with the new-tab arrow (owner, 12 December)', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<NumbersSettings isOpen onClose={() => {}} />);
    const share = screen.getByRole('switch', { name: 'Share usage counts' });
    const title = screen.getByText('Share usage counts');
    const link = screen.getByRole('button', { name: "See everything that's sent (opens in a new tab)" });
    expect(share.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // switch first
    expect(title.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // the link is on the right of the same line
    expect(title.closest('.flex-1')!.className).toContain('ml-4'); // 16px from the switch, from the spacing scale
    expect(title).toHaveClass('text-sm'); // body size, as in the buttons; the link stays small
    expect(link).toHaveClass('text-xs');
    expect(link.querySelector('svg')).toBeTruthy(); // the arrow
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
    fireEvent.click(link);
    expect(open).toHaveBeenCalledWith('https://starquix.app/privacy/#app', '_blank', 'noopener,noreferrer');
    open.mockRestore();
  });
  it('one switch: on makes a number and starts counting, off asks the collector to delete it and stops', async () => {
    render(<NumbersSettings isOpen onClose={() => {}} />);
    const share = () => screen.getByRole('switch', { name: 'Share usage counts' });
    expect(screen.getAllByRole('switch')).toHaveLength(1);
    expect(share().getAttribute('aria-checked')).toBe('false');
    fireEvent.click(share());
    expect(state().id).toMatch(/^[0-9a-f]{32}$/);
    expect(share().getAttribute('aria-checked')).toBe('true');
    fireEvent.click(share());
    expect(state().share).toBe(false);
    expect(state().id).toBeUndefined();
    await waitFor(() => expect(forgets()).toHaveLength(1)); // the forget waits for the counts still on their way
  });
});
