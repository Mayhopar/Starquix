/** Project tabs strip (docs/plans/2026-12-13-project-tabs-ledger.md): pills, X, Home and the working shimmer. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import React from 'react';
vi.mock('@/assets/icons', () => {
  const Stub = (props: Record<string, unknown>) => React.createElement('span', props);
  return new Proxy({}, { get: (_t, prop) => prop === 'then' ? undefined : Stub, has: () => true });
});
vi.mock('@/db', () => ({ db: { projects: { toArray: async () => [{ name: 'New Project' }], get: async () => undefined } } }));

let push: (s: unknown) => void = () => {};
const api = {
  id: null as string | null,
  state: vi.fn(async () => ({ tabs: [], active: null })),
  onState: (cb: (s: unknown) => void) => { push = cb; return () => {}; },
  open: vi.fn(async () => {}), activate: vi.fn(async () => {}), close: vi.fn(async () => {}), home: vi.fn(async () => {}),
  report: vi.fn(),
};
(globalThis as { sqDesktop?: unknown }).sqDesktop = { tabs: api };
afterAll(() => { delete (globalThis as { sqDesktop?: unknown }).sqDesktop; });
const { TabStrip } = await import('@/components/TabStrip');

beforeEach(() => { vi.clearAllMocks(); });
const show = (state: unknown) => act(() => { push(state); });

it('draws a pill per open project; the active one is marked; a working project shimmers its name', async () => {
  await act(async () => { render(<TabStrip />); });
  show({ active: 'b', tabs: [{ id: 'a', name: 'Site A', working: true }, { id: 'b', name: 'Site B', working: false }] });
  const pills = screen.getAllByTestId('project-tab');
  expect(pills.map(p => p.textContent)).toEqual(['Site A', 'Site B']);
  expect(pills.map(p => p.getAttribute('data-active'))).toEqual([null, 'true']);
  expect(screen.getByText('Site A').className).toContain('sq-text-shimmer');
  expect(screen.getByText('Site B').className).not.toContain('sq-text-shimmer');
  expect(screen.getByRole('button', { name: 'Projects' })).not.toHaveClass('bg-btn-ghost-active');
});

it('a pill activates its tab, its X closes it, Home brings Projects forward', async () => {
  await act(async () => { render(<TabStrip />); });
  show({ active: null, tabs: [{ id: 'a', name: 'Site A', working: false }] });
  fireEvent.click(screen.getByText('Site A'));
  expect(api.activate).toHaveBeenCalledWith('a');
  fireEvent.click(screen.getByRole('button', { name: 'Close Site A' }));
  expect(api.close).toHaveBeenCalledWith('a');
  expect(api.activate).toHaveBeenCalledTimes(1); // the X is not a click on the pill
  fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
  expect(api.home).toHaveBeenCalledOnce();
});

it('Home runs the page\'s own handler when given (the editor saves its cover first)', async () => {
  const onHome = vi.fn();
  await act(async () => { render(<TabStrip onHome={onHome} />); });
  fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
  expect(onHome).toHaveBeenCalledOnce(); expect(api.home).not.toHaveBeenCalled();
});
