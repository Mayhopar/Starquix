// src/main.tsx
import './services/webDesktopEntry'; // first: the web demo's sqDesktop must exist before any module checks isDesktop()
import React from 'react';
import ReactDOM from 'react-dom/client';
import { init } from '@plausible-analytics/tracker';
import App from './App';
import { analyticsUrl } from './utils/analyticsUrl';
import { adoptCodeFromUrl } from './mcp/codeStore';
import { startNumbers } from './services/numbers';
import './styles/theme.css';
import './styles/globals.css';

// The packaged desktop app (starquix://) counts feature use on our own collector; the web demo keeps Plausible page views,
// with the URL scrubbed before it leaves (utils/analyticsUrl.ts): one editor page, no project ids, paths or pairing codes.
// Repo mode (npx starquix, services/repoMode.ts) runs on the user's machine against their repo: no analytics at all.
if (location.protocol === 'starquix:') startNumbers();
else if (import.meta.env.VITE_SQ_REPO !== '1') init({ domain: 'starquix.netlify.app', transformRequest: payload => ({ ...payload, u: analyticsUrl(payload.u) }) });

// `starquix-mcp pair` opens the app with ?mcp=<code>; park it before React mounts.
adoptCodeFromUrl();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
