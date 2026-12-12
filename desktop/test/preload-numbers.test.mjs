// SQ_NUMBERS=off reaches the page as sqDesktop.numbersOff: e2e runs of a tagged build count nothing and never see the question.
import { afterEach, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require.resolve('electron');
const preload = require.resolve('../src/preload.cjs');

/** Runs the preload against a stub electron; returns what it exposes as window.sqDesktop. */
function exposed() {
  let api;
  require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: {
    contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } },
    ipcRenderer: { sendSync: () => null },
  } };
  delete require.cache[preload];
  require(preload);
  return api;
}

afterEach(() => { vi.unstubAllEnvs(); delete require.cache[electron]; delete require.cache[preload]; });

it.each([['off', true], ['on', false], [undefined, false]])('SQ_NUMBERS=%s: numbersOff is %s', (value, off) => {
  vi.stubEnv('SQ_NUMBERS', value);
  expect(exposed().numbersOff).toBe(off);
});
