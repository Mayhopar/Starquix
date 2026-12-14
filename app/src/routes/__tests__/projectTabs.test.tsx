/** Desktop project tabs (docs/plans/2026-12-13-project-tabs-ledger.md): opening a project or Projects never changes the
 *  asking page's route, so Home stays on Projects and a tab's editor keeps running (never remounts). */
import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React from 'react';
const mounts: string[] = [];
const Mounted = ({ label }: { label: string }) => { React.useEffect(() => { mounts.push(label); }, [label]); return <div>{label}</div>; };
vi.mock('@/pages/ProjectsPage', () => ({ default: () => <Mounted label="Projects" /> }));
vi.mock('@/pages/EditorPage', async () => {
  const { useParams } = await import('react-router-dom');
  return { default: () => <Mounted label={`Editor ${useParams()['*']}`} /> };
});
vi.mock('@/pages/LandingPage', () => ({ default: () => null }));
vi.mock('@/pages/SignInPage', () => ({ default: () => null }));
vi.mock('@/pages/AuthCallbackPage', () => ({ default: () => null }));
vi.mock('@/components/AppErrorBoundary', () => ({ RouteErrorRecovery: () => <div>route error</div> }));
vi.mock('@/db', () => ({ db: { projects: { get: async (id: string) => ({ name: `Name of ${id}` }) } } }));
import { routes } from '@/routes';

const api = { id: null as string | null, open: vi.fn(async () => {}), home: vi.fn(async () => {}) };
beforeEach(() => { (globalThis as { sqDesktop?: unknown }).sqDesktop = { tabs: api }; mounts.length = 0; vi.clearAllMocks(); });
afterEach(() => { delete (globalThis as { sqDesktop?: unknown }).sqDesktop; });

const start = async (path: string) => {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  await act(async () => { render(<RouterProvider router={router} />); });
  return router;
};
const go = (router: ReturnType<typeof createMemoryRouter>, to: string) => act(async () => { await router.navigate(to); });

it('Home opening a project opens its tab; Home stays on Projects, no editor loads there', async () => {
  api.id = null;
  const router = await start('/');
  await go(router, '/editor/browser_x');
  await vi.waitFor(() => expect(api.open).toHaveBeenCalledWith('browser_x', 'Name of browser_x'));
  expect(router.state.location.pathname).toBe('/');
  expect(mounts).toEqual(['Projects']);
});

it('a tab going to Projects brings Home forward; its editor stays mounted', async () => {
  api.id = 'browser_a';
  const router = await start('/editor/browser_a');
  await screen.findByText('Editor browser_a');
  await go(router, '/');
  expect(api.home).toHaveBeenCalledOnce();
  expect(router.state.location.pathname).toBe('/editor/browser_a');
  expect(mounts).toEqual(['Editor browser_a']);
});

it('a tab asked for another project (the tour) opens that tab; its own editor stays mounted', async () => {
  api.id = 'browser_a';
  const router = await start('/editor/browser_a');
  await screen.findByText('Editor browser_a');
  await go(router, '/editor/browser_tour');
  await vi.waitFor(() => expect(api.open).toHaveBeenCalledWith('browser_tour', 'Name of browser_tour'));
  expect(router.state.location.pathname).toBe('/editor/browser_a');
  expect(mounts).toEqual(['Editor browser_a']);
});

it('without desktop tabs (browser, web demo) routes work as before', async () => {
  delete (globalThis as { sqDesktop?: unknown }).sqDesktop;
  const router = await start('/');
  await go(router, '/editor/browser_a');
  await screen.findByText('Editor browser_a');
  expect(router.state.location.pathname).toBe('/editor/browser_a');
});
