// src/routes/index.tsx
import { RouteErrorRecovery } from '@/components/AppErrorBoundary';
import { createBrowserRouter, replace, type LoaderFunctionArgs, type RouteObject } from 'react-router-dom';
import toast from 'react-hot-toast';
import { desktopTabs, openProjectTab } from '@/services/desktopTabs';
import { isRepoMode, openRepoProject } from '@/services/repoMode';
import ProjectsPage from '@/pages/ProjectsPage';
import LandingPage from '@/pages/LandingPage';
import SignInPage from '@/pages/SignInPage';
import AuthCallbackPage from '@/pages/AuthCallbackPage';

// Desktop project tabs (docs/plans/2026-12-13-project-tabs-ledger.md): each open project is its own page. These run before
// the route changes, so the page that asked keeps its route (a tab's editor keeps running): Projects comes forward over
// the tabs, and a project opens in its own tab.
const projectsOverTabs = async () => {
  // Repo mode (npx starquix): there is one project, the repo; Projects is never shown.
  if (isRepoMode()) throw replace(`/editor/${await openRepoProject()}`);
  const tab = desktopTabs()?.id;
  if (!tab) return null;
  void desktopTabs()!.home();
  throw replace(`/editor/${tab}`);
};
const projectInItsTab = ({ params }: LoaderFunctionArgs) => {
  const tabs = desktopTabs(); const id = params['*'];
  if (!tabs || !id || id === tabs.id) return null;
  openProjectTab(id).catch(error => toast.error(`Couldn't open the project. ${error instanceof Error ? error.message : String(error)}`));
  throw replace(tabs.id ? `/editor/${tabs.id}` : '/');
};

export const routes: RouteObject[] = [
  {
    errorElement: <RouteErrorRecovery />,
    path: '/',
    loader: projectsOverTabs,
    element: <ProjectsPage />,
  },
  {
    errorElement: <RouteErrorRecovery />,
    path: '/landing',
    element: <LandingPage />,
  },
  {
    errorElement: <RouteErrorRecovery />,
    path: '/sign-in',
    element: <SignInPage />,
  },
  {
    errorElement: <RouteErrorRecovery />,
    path: '/auth/callback',
    element: <AuthCallbackPage />,
  },
  // Uses * to capture paths with slashes (e.g., /editor/browser_abc123)
  {
    errorElement: <RouteErrorRecovery />,
    path: '/editor/*',
    loader: projectInItsTab,
    lazy: async () => {
      const { default: Component } = await import('@/pages/EditorPage');
      return { Component };
    },
  },
];

export const router = createBrowserRouter(routes);
