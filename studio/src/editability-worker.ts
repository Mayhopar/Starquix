import { checkEditableFiles as checkFiles } from '../../preview-template/src/plugins/sq-editable-capabilities.js';
import { a as Go } from './generated/compiler/go.js';
import wasm from './generated/compiler/astro.wasm';

let ready: Promise<{ parse(source: string, options: { position: boolean }): { ast: string; diagnostics?: unknown[] } }> | undefined;
function compiler() {
  return ready ??= (async () => {
    const go = new Go();
    const instance = await WebAssembly.instantiate(wasm, go.importObject);
    // Go publishes its synchronous compiler API before yielding its event loop.
    void go.run(instance);
    return (globalThis as any)['@astrojs/compiler'];
  })().catch(error => { ready = undefined; throw error; });
}
export async function checkEditableFiles(files: readonly { file: string; source: string }[]) {
  const runtime = await compiler();
  return checkFiles(files, { parse: async (source, options) => {
    const result = runtime.parse(source, options);
    return { ...result, ast: JSON.parse(result.ast) };
  } });
}
