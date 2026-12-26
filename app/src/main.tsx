// src/main.tsx
import './services/webDesktopEntry'; // first: the web demo's sqDesktop must exist before any module checks isDesktop()
import React from 'react';
import ReactDOM from 'react-dom/client';
import { init } from '@plausible-analytics/tracker';
import App from './App';
import { analyticsUrl } from './utils/analyticsUrl';
import { analyticsMode } from './utils/analyticsMode';
import { adoptCodeFromUrl } from './mcp/codeStore';
import { startNumbers } from './services/numbers';
import './styles/theme.css';
import './styles/globals.css';

// Desktop: our own collector; web demo: Plausible, URL scrubbed; repo mode (npx starquix): nothing (utils/analyticsMode.ts).
const analytics = analyticsMode(location.protocol);
if (analytics === 'numbers') startNumbers();
else if (analytics === 'plausible') init({ domain: 'starquix.netlify.app', transformRequest: payload => ({ ...payload, u: analyticsUrl(payload.u) }) });

// `starquix-mcp pair` opens the app with ?mcp=<code>; park it before React mounts.
adoptCodeFromUrl();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
