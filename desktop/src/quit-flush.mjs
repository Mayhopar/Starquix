// Quit / window-close handshake (instant-edit P2, decision 16). Before the app stops the Astro sessions (Cmd-Q) or closes the
// editor window, main asks the renderer to push the input it still holds (a typed number inside its settle window, a stepper
// burst) and wait until the lane accepted it. Without this a clean quit would lose a draft: before-quit stops terminals,
// watchers and every session BEFORE any window closes, so a push at unload is refused by the stopped sessions.
// A renderer that never answers costs at most QUIT_FLUSH_MS; the stash (renderer localStorage) is the net for that case.
import { validateSender } from './ipc.mjs';

export const QUIT_FLUSH_MS = 2000;

/** getPages() → the window's live editor pages: Home first, then every project tab (project tabs 2026-12-13). */
export function createQuitFlush({ getPages, ipcMain, editorOrigin, timeoutMs = QUIT_FLUSH_MS }) {
  let pending = null; let pendingFor = null; // memoized per window (its Home page): later callers join it; a reopened window gets its own
  const acks = new Map(); // page → ends its wait
  ipcMain.on('sq:quit-flushed', event => {
    try { validateSender(event, getPages(), editorOrigin); } catch { return; }   // a foreign frame cannot end the wait
    acks.get(event.sender)?.();
  });
  /** One page (a project tab closing): ask it to push what it holds; at most timeoutMs. */
  function flushPage(contents) {
    if (!contents || contents.isDestroyed()) return Promise.resolve('no-window');
    return new Promise(resolve => {
      const timer = setTimeout(() => done('timeout'), timeoutMs);
      const done = reason => { clearTimeout(timer); acks.delete(contents); resolve(reason); };
      acks.set(contents, () => done('flushed'));
      try { contents.send('sq:flush-for-quit'); } catch { done('send-failed'); }
    });
  }
  /** Every page at once; 'flushed' when all answered, else the first other outcome. */
  function flush() {
    const pages = getPages().filter(c => !c.isDestroyed());
    if (pending && pendingFor === pages[0]) return pending;
    pendingFor = pages[0];
    pending = (async () => {
      if (!pages.length) return 'no-window';
      const results = await Promise.all(pages.map(flushPage));
      return results.find(r => r !== 'flushed') ?? 'flushed';
    })();
    return pending;
  }
  return { flush, flushPage };
}

/** The unload veto a `beforeunload` guard raises (unsaved work) must not keep a window open while the app is leaving:
 * the flush above already pushed whatever the guard counts. Wire: webContents.on('will-prevent-unload', ignoreVetoWhileLeaving(...)). */
export const ignoreVetoWhileLeaving = isLeaving => event => { if (isLeaving()) event.preventDefault(); };
