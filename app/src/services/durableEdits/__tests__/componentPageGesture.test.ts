import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { flushDurableSourceWritesThrough } from '../sourceMaterialization';
import { makeComponentOnComponentPage } from '../componentPage';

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

it('writes the component file and rewrites the page in one accepted revision', async () => {
  const result = await makeComponentOnComponentPage({
    projectId, pageFile: PAGE, tag: 'section', existingNames: [],
    location: { file: PAGE, line: 3, column: 1 },
  });
  expect(result).toMatchObject({ ok: true, componentName: 'Section', componentPath: 'src/components/Section.astro' });
  await flushDurableSourceWritesThrough(projectId, 1);
  expect(runtime.read('src/components/Section.astro')).toBe('---\n---\n<section class="p-4">\n  <p>Card</p>\n</section>\n');
  expect(runtime.read(PAGE)).toBe("---\nimport Section from '../components/Section.astro';\n---\n<Section />\n<p>Plain</p>\n");
  expect(await db.durableEdits.count()).toBe(1);
});

it('writes nothing when the element is not on the component page', async () => {
  const result = await makeComponentOnComponentPage({
    projectId, pageFile: PAGE, tag: 'section', existingNames: [],
    location: { file: 'src/components/Card.astro', line: 1, column: 1 },
  });
  expect(result.ok).toBe(false);
  expect(runtime.read(PAGE)).toBe(SOURCE);
  expect(await db.durableEdits.count()).toBe(0);
});

it('creates a component page file as one accepted change', async () => {
  const { createComponentPage } = await import('../componentPage');
  const result = await createComponentPage(projectId, 'ComponentPage2');
  expect(result).toEqual({ ok: true, path: 'src/component-pages/ComponentPage2.astro' });
  await flushDurableSourceWritesThrough(projectId, 1);
  expect(runtime.read('src/component-pages/ComponentPage2.astro')).toBe('---\n---\n<section>\n  <p>ComponentPage2</p>\n</section>\n');
  expect(await db.durableEdits.count()).toBe(1);
});

it('refuses to overwrite an existing component page', async () => {
  const { createComponentPage } = await import('../componentPage');
  const result = await createComponentPage(projectId, 'ComponentPage1');
  expect(result.ok).toBe(false);
  expect(runtime.read(PAGE)).toBe(SOURCE);
  expect(await db.durableEdits.count()).toBe(0);
});
