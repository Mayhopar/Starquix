/**
 * Web demo session gate (starquix-cloud web-demo/DESIGN.md security #9): the modal a visitor passes before the demo
 * starts a container for them, and again when a session reaches its time cap. Plain DOM, owned by the web demo bridge
 * (webDesktop.ts), so the React editor needs no demo-only branches. Cloudflare Turnstile runs inside it; the token goes
 * back to the bridge, which begins the session with the Worker.
 */
import { DOWNLOAD_URL, trackDemo, type DesktopCtaFrom } from './desktopApp';

export type GateReason = 'required' | 'ended';
export interface GatePrompt { reason: GateReason; minutes: number; siteKey: string; message?: string }
export interface SessionGate {
  /** Show the gate (or update it with `message`) and resolve with a Turnstile token. */
  ask(p: GatePrompt): Promise<string>;
  close(): void;
}

interface Turnstile { render(el: HTMLElement, o: { sitekey: string; callback: (t: string) => void; 'error-callback'?: () => void; theme?: string }): string; reset(id: string): void; remove(id: string): void }
const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<Turnstile> | null = null;
function loadTurnstile(): Promise<Turnstile> {
  return loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script'); s.src = TURNSTILE_SRC; s.async = true;
    s.onload = () => { const t = (window as unknown as { turnstile?: Turnstile }).turnstile; if (t) resolve(t); else reject(new Error('Turnstile did not load')); };
    s.onerror = () => { loading = null; reject(new Error('Turnstile did not load')); };
    document.head.appendChild(s);
  });
}

const COPY: Record<GateReason, { title: string; body: (m: number) => string }> = {
  required: { title: 'Try Starquix in your browser',
    body: m => `After this check we start a private server just for you, which runs your site while you edit it. A demo `
      + `session lasts ${m} minutes. Your projects are saved in this browser only.` },
  ended: { title: 'Your demo session ended',
    body: m => `Sessions last ${m} minutes. Your projects are still saved in this browser: start a new session to keep editing.` },
};

/** Under the browser check: the desktop app. The first gate sets expectations (a link); the ended one is the moment to
 *  move (a button, and how to take the project along). */
const DESKTOP: Record<GateReason, { text: string; from: DesktopCtaFrom; button: boolean }> = {
  required: { text: 'The desktop app is free, with no time limit, plus Terminal, Publish and coding agents.',
    from: 'gate-first', button: false },
  ended: { text: 'No time limit in the desktop app. Take this project with you: Export it (Settings → Export), unzip '
    + 'it, then open the folder with Import project in the app.', from: 'gate-ended', button: true },
};

export function createSessionGate(doc: Document = document): SessionGate {
  let root: HTMLElement | null = null; let widget: string | null = null; let turnstile: Turnstile | null = null;
  let pending: ((token: string) => void) | null = null;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, style: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag); e.setAttribute('style', style); if (text) e.textContent = text; return e;
  };
  return {
    ask({ reason, minutes, siteKey, message }) {
      root?.remove(); if (widget && turnstile) turnstile.remove(widget); widget = null;
      root = el('div', 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);font:14px/1.45 system-ui,sans-serif');
      root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('data-testid', 'demo-session-gate');
      const card = el('div', 'background:var(--color-bg,#fff);color:var(--color-text,#111);border-radius:12px;padding:24px;max-width:380px;box-shadow:0 10px 40px rgba(0,0,0,.25)');
      card.append(el('h2', 'margin:0 0 8px;font-size:18px;font-weight:600', COPY[reason].title), el('p', 'margin:0 0 16px', COPY[reason].body(minutes)));
      if (message) { const m = el('p', 'margin:0 0 16px;color:#c0392b', message); m.setAttribute('role', 'alert'); card.append(m); }
      const slot = el('div', 'min-height:65px'); card.append(slot);
      const d = DESKTOP[reason];
      const desktop = el('div', 'margin-top:16px;padding-top:16px;border-top:1px solid rgba(127,127,127,.25);font-size:13px');
      const link = el('a', d.button
        ? 'display:inline-block;margin-top:10px;padding:6px 12px;border-radius:4px;text-decoration:none;'
          + 'background:var(--color-btn-primary-fill-default,#eab308);color:var(--color-btn-primary-text-default,#422006)'
        : 'color:inherit;text-decoration:underline;text-underline-offset:2px', 'Download Starquix ↗');
      link.href = DOWNLOAD_URL; link.target = '_blank'; link.rel = 'noopener'; link.setAttribute('data-testid', 'demo-gate-download');
      link.addEventListener('click', () => trackDemo('Download clicked', { from: d.from }));
      const text = el('p', 'margin:0', d.text);
      if (d.button) desktop.append(text, link); else { text.append(' ', link); desktop.append(text); }
      card.append(desktop); trackDemo('Desktop CTA shown', { from: d.from });
      root.append(card); doc.body.append(root);
      return new Promise<string>((resolve, reject) => {
        pending = resolve;
        const check = () => loadTurnstile().then(t => {
          turnstile = t;
          widget = t.render(slot, { sitekey: siteKey, callback: token => { pending?.(token); pending = null; },
            'error-callback': () => { if (widget) t.reset(widget); } });
        }, error => { slot.textContent = 'The browser check could not load. Check your connection and reload.'; reject(error); });
        // Turnstile often passes with no click, so a tab left open would start a session (and a container) every cap.
        if (reason === 'required' && !message) { void check(); return; }
        const start = el('button', 'padding:6px 12px;border-radius:4px;border:1px solid currentColor;background:transparent;'
          + 'color:inherit;font:inherit;cursor:pointer', message ? 'Try again' : 'Start a new session');
        start.type = 'button'; start.setAttribute('data-testid', 'demo-gate-start');
        start.addEventListener('click', () => { start.remove(); void check(); });
        slot.append(start); start.focus();
      });
    },
    close() { if (widget && turnstile) turnstile.remove(widget); widget = null; root?.remove(); root = null; pending = null; },
  };
}
