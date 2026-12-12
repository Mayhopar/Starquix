import { expect, it } from 'vitest';
import fs from 'node:fs';
// electron-builder's legacy AppImage toolset ("0.0.0", or none set) needs libfuse2, which stock Ubuntu 24.04 lacks.
// Any newer toolset ships the static runtime (no libfuse2), and its desktop entry no longer forces --no-sandbox.
it('packages the AppImage with the static runtime, not the libfuse2 one', () => {
  const { build } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  expect(build.toolsets?.appimage ?? '0.0.0').not.toBe('0.0.0');
});
