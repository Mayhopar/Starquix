// Cookie-consent popups: DuckDuckGo's autoconsent (the rules its browsers use on consent popups) answers for the visitor
// with an opt-out, so the page is captured as it looks once answered and the copy carries no banner. Its content script
// runs in our isolated world; the capture window has no preload by design, so its messages go to an outbox we drain.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const require = createRequire(import.meta.url);
let kit = null;
const files = () => (kit ??= {
  script: readFileSync(join(dirname(require.resolve('@duckduckgo/autoconsent')), 'autoconsent.playwright.js'), 'utf8'),
  rules: JSON.parse(readFileSync(require.resolve('@duckduckgo/autoconsent/rules/compact-rules.json'), 'utf8')),
});
const CONFIG = { enabled: true, autoAction: 'optOut', disabledCmps: [], enablePrehide: false, enableCosmeticRules: true,
  enableGeneratedRules: true, detectRetries: 20, isMainWorld: false, prehideTimeout: 2000, enableHeuristicDetection: true,
  heuristicMode: 'tier2', logs: Object.fromEntries(['lifecycle', 'rulesteps', 'detectionsteps', 'evals', 'errors', 'messages', 'waits']
    .map(k => [k, false])) };
const ACTING = new Set(['cmpDetected', 'openPopupDetected', 'runningOptOut', 'runningOptIn']);
const FINISHED = new Set(['done', 'nothingDetected', 'failed']);

/** Answers consent popups in a loaded page until stop(). busy() is true until it has looked twice (its second look, 500 ms
 *  after the first, adds the heuristics that find banners no rule names) and while it answers a popup. found() names the
 *  consent tools it detected (for the import report). */
export function answerConsent(contents, world) {
  // Every snippet ends in a plain value: a function or promise result can't come back from the page (the call never settles).
  const isolated = code => contents.executeJavaScriptInIsolatedWorld(world, [{ code: `${code};0` }]);
  const send = message => isolated(`void Promise.resolve(globalThis.autoconsentReceiveMessage?.(${JSON.stringify(message)})).catch(() => {})`)
    .catch(() => {});
  let lifecycle = '', looks = 0, stopped = false, cmps = [];
  const loop = (async () => {
    await isolated('globalThis.__sqConsent = []; globalThis.autoconsentSendMessage = m => { globalThis.__sqConsent.push(m); };');
    await isolated(files().script);
    while (!stopped && !contents.isDestroyed()) {
      const outbox = await contents.executeJavaScriptInIsolatedWorld(world, [{ code: 'JSON.stringify(globalThis.__sqConsent.splice(0))' }]);
      for (const m of JSON.parse(outbox)) {
        if (m?.type === 'init') send({ type: 'initResp', config: CONFIG, rules: files().rules });
        // A rule's snippet that reads the page's own JS state (a CMP's API) runs in the page's world.
        else if (m?.type === 'eval') Promise.race([contents.executeJavaScript(String(m.code)), delay(2000, false)]).catch(() => false)
          .then(result => send({ type: 'evalResp', id: m.id, result }));
        else if (m?.type === 'report' && m.mainFrame) {
          lifecycle = m.state?.lifecycle ?? lifecycle;
          looks = m.state?.findCmpAttempts ?? looks;
          // A rule's name is the consent tool's (Complianz, OneTrust); the heuristics' (HEURISTIC-REJECT) names nothing.
          if (Array.isArray(m.state?.detectedCmps) && m.state.detectedCmps.length) cmps = [...new Set(m.state.detectedCmps.map(c => (/^HEURISTIC/.test(c) ? '' : String(c))))];
        }
      }
      await delay(100);
    }
  })().catch(() => { lifecycle = 'failed'; }); // a page that breaks the script keeps its banner
  return {
    busy: () => ACTING.has(lifecycle) || (looks < 2 && !FINISHED.has(lifecycle)),
    stop: () => { stopped = true; return loop; },
    found: () => cmps,
  };
}
