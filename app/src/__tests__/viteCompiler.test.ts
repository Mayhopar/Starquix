// @vitest-environment node
import { resolve } from 'path';
import { beforeAll, describe, expect, it } from 'vitest';
import { resolveConfig, type ResolvedConfig } from 'vite';

// Regression: the editor build held two @astrojs/compiler copies (app's and preview-template's). Each defines
// globalThis.fs, so the second threw "Cannot redefine property: fs" and no canvas text edit was saved (2027-01-02).
describe('the editor build', () => {
  const app = resolve(__dirname, '../..');
  const importers = ['src/services/durableEdits/commandReceipts.ts', '../preview-template/src/plugins/sq-editable-scan.js'].map(f => resolve(app, f));
  let config: ResolvedConfig;
  beforeAll(async () => {
    config = await resolveConfig({ root: app, configFile: resolve(app, 'vite.config.ts'), logLevel: 'silent' }, 'build', 'production');
  });

  it.each(['@astrojs/compiler', '@astrojs/compiler/astro.wasm?url'])('resolves %s to one file', async id => {
    const resolveId = config.createResolver();
    const [editor, scan] = await Promise.all(importers.map(importer => resolveId(id, importer)));
    expect(editor).toContain('/node_modules/@astrojs/compiler/');
    expect(scan).toBe(editor);
  });
});
