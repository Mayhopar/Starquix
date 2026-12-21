import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  test: { environment: 'node', include: ['src/**/*.test.ts'], passWithNoTests: true },
  resolve: { alias: [{ find: /^\.\/shared\/(sq-[\w-]+\.js)$/, replacement: fileURLToPath(new URL('../preview-template/src/plugins/', import.meta.url)) + '$1' }] },
});
