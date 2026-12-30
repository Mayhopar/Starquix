import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { flushDurableSourceWritesThrough } from '../sourceMaterialization';
import { createComponentPage, renameComponentPage } from '../componentPage';

const PAGE = 'src/component-pages/ComponentPage1.astro';
const SOURCE = '---\n---\n<section class="p-4">\n  <p>Card</p>\n</section>\n<p>Plain</p>\n';

let projectId: string;
let runtime: ReturnType<typeof projectFsRuntime>;
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  await db.delete(); await db.open();
  projectId = `browser_component_page_${crypto.randomUUID()}`;
  runtime = projectFsRuntime(projectId, { [PAGE]: SOURCE });
});
afterEach(() => { runtime.close(); vi.unstubAllGlobals(); });

it('creates an EMPTY component page file as one accepted change', async () => {
  const result = await createComponentPage(projectId, 'Page 2');
  expect(result).toEqual({ ok: true, path: 'src/component-pages/Page2.astro' });
  await flushDurableSourceWritesThrough(projectId, 1);
  expect(runtime.read('src/component-pages/Page2.astro')).toBe('---\n// @sq-page-name Page 2\n---\n<div class="relative w-full min-h-screen"></div>\n');
  expect(await db.durableEdits.count()).toBe(1);
});

it('refuses to overwrite an existing component page', async () => {
  const result = await createComponentPage(projectId, 'ComponentPage1');
  expect(result.ok).toBe(false);
  expect(runtime.read(PAGE)).toBe(SOURCE);
  expect(await db.durableEdits.count()).toBe(0);
});

it('renames a component page as one accepted change', async () => {
  const result = await renameComponentPage(projectId, PAGE, 'Page 1');
  expect(result).toEqual({ ok: true, path: 'src/component-pages/Page1.astro' });
  await flushDurableSourceWritesThrough(projectId, 1);
  expect(runtime.read('src/component-pages/Page1.astro')).toBe('---\n// @sq-page-name Page 1\n---\n<section class="p-4">\n  <p>Card</p>\n</section>\n<p>Plain</p>\n');
  expect(() => runtime.read(PAGE)).toThrow();
  expect(await db.durableEdits.count()).toBe(1);
});
