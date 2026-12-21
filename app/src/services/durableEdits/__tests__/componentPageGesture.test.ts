import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '@/db';
import { projectFsRuntime } from '@/test/projectFsRuntime';
import { flushDurableSourceWritesThrough } from '../sourceMaterialization';
import { acceptFileChanges } from '../fileAcceptance';
import { makeComponentOnComponentPage, detachComponentOnComponentPage, createComponentPage, renameComponentPage } from '../componentPage';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
  expect(runtime.read('src/components/Section.astro')).toBe('---\nconst { class: className } = Astro.props;\n---\n<section class:list={["p-4", className]}>\n  <p>Card</p>\n</section>\n');
  expect(runtime.read(PAGE)).toBe("---\n// @sq-main Section\nimport Section from '../components/Section.astro';\n---\n<Section />\n<p>Plain</p>\n");
  expect(await db.durableEdits.count()).toBe(1);
});

it('plans on an accepted edit that has not reached the disk yet, and keeps it', async () => {
  // The user's last edit (here: a class change) is accepted but still on its way to the file.
  await acceptFileChanges(`wc://${projectId}`, [{ file: PAGE, beforeSource: SOURCE, afterSource: SOURCE.replace('p-4', 'p-8') }]);
  expect(runtime.read(PAGE)).toBe(SOURCE);

  const result = await makeComponentOnComponentPage({
    projectId, pageFile: PAGE, tag: 'section', existingNames: [],
    location: { file: PAGE, line: 3, column: 1 },
  });
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true, componentName: 'Section' });
  await flushDurableSourceWritesThrough(projectId, 2);
  expect(runtime.read('src/components/Section.astro')).toContain('<section class:list={["p-8", className]}>');
  expect(runtime.read(PAGE)).toContain('<Section />');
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

it('detach after make restores the page bytes and removes the component file', async () => {
  const made = await makeComponentOnComponentPage({
    projectId, pageFile: PAGE, tag: 'section', existingNames: [],
    location: { file: PAGE, line: 3, column: 1 },
  });
  expect(made.ok).toBe(true);
  await flushDurableSourceWritesThrough(projectId, 1);

  const result = await detachComponentOnComponentPage({
    projectId, projectPath: runtime.root, pageFile: PAGE, componentPath: 'src/components/Section.astro',
  });
  expect(result).toEqual({ ok: true, componentDeleted: true });
  await flushDurableSourceWritesThrough(projectId, 2);
  expect(runtime.read(PAGE)).toBe(SOURCE);
  expect(() => runtime.read('src/components/Section.astro')).toThrow();
  expect(await db.durableEdits.count()).toBe(2);
});

it.each([
  "import Section from '../components/Section.astro';",
  "import Section from /* copy */ '../components/Section.astro';",
  "import Section from'../components/Section.astro';",
  "import code from '../components/Section.astro?raw';",
  "const direction = 'from'; import Section from '../components/Section.astro';",
  "const direction = 'from'; const Section = (await import('../components/Section.astro')).default;",
])('detach keeps the component file for a site import %s', async declaration => {
  const made = await makeComponentOnComponentPage({
    projectId, pageFile: PAGE, tag: 'section', existingNames: [],
    location: { file: PAGE, line: 3, column: 1 },
  });
  expect(made.ok).toBe(true);
  await flushDurableSourceWritesThrough(projectId, 1);
  mkdirSync(join(runtime.root, 'src/pages'), { recursive: true });
  const site = ['---', declaration, '---', declaration.includes('?raw') ? '<pre>{code}</pre>' : '<Section />', ''].join('\n');
  writeFileSync(join(runtime.root, 'src/pages/index.astro'), site);

  const result = await detachComponentOnComponentPage({
    projectId, projectPath: runtime.root, pageFile: PAGE, componentPath: 'src/components/Section.astro',
  });
  expect(result).toEqual({ ok: true, componentDeleted: false });
  await flushDurableSourceWritesThrough(projectId, 2);
  expect(runtime.read(PAGE)).toBe(SOURCE);
  expect(runtime.read('src/pages/index.astro')).toBe(site);
  expect(runtime.read('src/components/Section.astro')).toContain('<section class:list={["p-4", className]}>');
});

it.each([
  ["import Copy from /* copy */ '../components/Section.astro';", false],
  ["import code from'../components/Section.astro?raw';", false],
  ["const direction = 'from'; import Copy from '../components/Section.astro';", false],
  ["const direction = 'from'; const Copy = (await import('../components/Section.astro')).default;", false],
  ["const direction = 'from'; import Copy from '@/components/\\u0053ection.astro';", false],
  ["import Copy from '../components/Other.astro';", true],
] as const)('detach checks a pending site edit before accepting deletion for %s', async (declaration, deleted) => {
  const made = await makeComponentOnComponentPage({
    projectId, pageFile: PAGE, tag: 'section', existingNames: [], location: { file: PAGE, line: 3, column: 1 },
  });
  expect(made.ok).toBe(true);
  await flushDurableSourceWritesThrough(projectId, 1);
  const file = 'src/pages/index.astro';
  const site = ['---', declaration, '---', declaration.includes('?raw') ? '<pre>{code}</pre>' : '<Copy />'].join('\n');
  await acceptFileChanges(`wc://${projectId}`, [{ file, beforeSource: null, afterSource: site }]);
  expect(() => runtime.read(file)).toThrow();
  const componentPath = 'src/components/Section.astro';
  const result = await detachComponentOnComponentPage({ projectId, projectPath: runtime.root, pageFile: PAGE, componentPath });
  expect(result).toEqual({ ok: true, componentDeleted: deleted });
  await flushDurableSourceWritesThrough(projectId, 3);
  expect(runtime.read(file)).toBe(site);
  expect(runtime.read(PAGE)).toBe(SOURCE);
  if (deleted) expect(() => runtime.read(componentPath)).toThrow();
  else expect(runtime.read(componentPath)).toContain('<section');
});
