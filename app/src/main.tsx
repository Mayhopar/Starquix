// src/main.tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import { init } from '@plausible-analytics/tracker';
import App from './App';
import { adoptCodeFromUrl } from './mcp/codeStore';
import { startNumbers } from './services/numbers';
import './styles/theme.css';
import './styles/globals.css';

// The packaged desktop app (starquix://) counts feature use on our own collector; the web demo keeps Plausible page views.
if (location.protocol === 'starquix:') startNumbers(); else init({ domain: 'starquix.netlify.app' });

// `starquix-mcp pair` opens the app with ?mcp=<code>; park it before React mounts.
adoptCodeFromUrl();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
