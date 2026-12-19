// Slice A/A2 (2026-12-18 component pages): Assets "+" makes a component page,
// an element of it becomes a component file, the main component edits in
// place, detach puts it back, one undo returns the project bytes, and the page
// never ships.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT, preview, importProjectFixture, fail, select, logs, launch, setupEnv, fixture, exportZip } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')); });

/** Every project file's bytes, relative path → content (node_modules excluded). */
async function projectBytes(root) {
  const out = new Map();
  const walk = async (dir) => {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.sq') continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) await walk(abs);
      else out.set(path.relative(root, abs).split(path.sep).join('/'), await fs.readFile(abs, 'utf8').catch(() => null));
    }
  };
  await walk(root);
  return out;
}

const BUTTON = `---
interface Props { label?: string }
const { label = 'Click me' } = Astro.props;
---
<button class="rounded bg-blue-500 px-4 py-2 text-white">{label}</button>
`;

/** A temp project with the fixture plus one hand-coded Button component. */
async function projectWithButton() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  const dir = path.join(temp, 'fixture');
  await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
  const components = path.join(dir, 'src/components');
  await fs.mkdir(components, { recursive: true });
  await fs.writeFile(path.join(components, 'Button.astro'), BUTTON);
  return { temp, dir };
}

test('A: component page, make component, master edit, one undo, export without the page', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    await fs.mkdir(path.join(dir, 'src/components'), { recursive: true });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages A', dir); page = imported.page; const id = imported.id;
    const project = path.join(temp, 'projects', id);
    const pageFile = path.join(project, 'src/component-pages/Page1.astro');
    const readPage = () => fs.readFile(pageFile, 'utf8');
    const readPageSoon = () => fs.readFile(pageFile, 'utf8').catch(() => null);
    const components = async () => (await fs.readdir(path.join(project, 'src/components')).catch(() => [])).filter(f => f.endsWith('.astro')).sort();
    let frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    // The start state, once the dev server has finished its own boot writes
    // (.astro/, content config migration) — those are not editor gestures.
    await page.waitForTimeout(5000);
    const before = await projectBytes(project);

    // The Pages list before the "+".
    const pageRows = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="page-item"]')]
      .map(row => row.querySelector('input')?.value ?? row.textContent?.trim() ?? ''));
    const pagesBefore = await pageRows();

    // Assets "+" → a component page opens with one empty artboard div; the Pages list is unchanged.
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('New component page', { exact: true }).click();
    await expect.poll(readPageSoon, { timeout: 30_000 }).toBe('---\n// @sq-page-name Page 1\n---\n<div class="relative w-full min-h-screen"></div>\n');
    await expect.poll(() => frame.locator('body [data-sq-source]').count(), { timeout: 30_000 }).toBe(1);
    await expect(page.getByTestId('component-page-hint')).toBeVisible();

    // Two elements drawn with the normal canvas tools.
    const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
    const draw = async (key, dy) => {
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press(key);
      await page.mouse.move(canvas.x + 60, canvas.y + 300 + dy); await page.mouse.down();
      await page.mouse.move(canvas.x + 260, canvas.y + 360 + dy, { steps: 4 }); await page.mouse.up();
      await page.keyboard.press('v');
    };
    await draw('t', 0);
    await expect.poll(readPageSoon, { timeout: 30_000 }).toContain('Type here');
    const afterFirst = await readPage();
    await draw('a', 40);
    await expect.poll(async () => {
      const now = await readPage();
      return now !== afterFirst && /<(?:div|section)[^>]*h-\[/.test(now);
    }, { timeout: 30_000 }).toBe(true);
    const drawn = await readPage();

    // Select the text element and "Make component": it becomes a component file
    // and the page holds it; the drawn frame stays plain markup.
    const text = frame.getByText('Type here', { exact: true });
    await select(page, text);
    await page.getByTitle('Make component', { exact: true }).click();
    await expect.poll(async () => (await components()).includes('P.astro'), { timeout: 30_000 }).toBe(true);
    const afterMake = await readPage();
    expect(afterMake).toContain("import P from '../components/P.astro';");
    // The component sits in its section, and the section stands where the element stood.
    expect(afterMake).toMatch(/<div data-sq-set="P" class="w-\[\d+px\] h-\[\d+px\] absolute left-\[\d+px\] top-\[\d+px\]">\s*<P class="absolute left-\[16px\] top-\[16px\]" \/>\s*<\/div>/);
    expect(afterMake).toMatch(/<(?:div|section)[^>]*h-\[/);
    expect(await fs.readFile(path.join(project, 'src/components/P.astro'), 'utf8')).toContain('Type here');
    expect(afterMake).not.toBe(drawn);

    // Editing the main component ON THE PAGE edits the component's own file —
    // no override prop is written anywhere.
    const heading = page.getByTestId('design-bar-heading');
    const editable = frame.locator('[contenteditable="plaintext-only"]');
    let editing = false;
    for (let attempt = 0; attempt < 6 && !editing; attempt++) {
      const target = frame.getByText('Type here', { exact: true });
      await expect(target).toBeVisible({ timeout: 30_000 });
      await select(page, target);
      await page.waitForTimeout(700);
      await page.keyboard.press('Enter');
      editing = await editable.isVisible().catch(() => false);
      if (!editing) await page.keyboard.press('Escape');
    }
    expect(editing, `heading was ${await heading.textContent().catch(() => '?')}`).toBe(true);
    await expect(editable).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Master text');
    await page.keyboard.press('Escape');
    await expect.poll(() => fs.readFile(path.join(project, 'src/components/P.astro'), 'utf8'), { timeout: 30_000 }).toContain('Master text');
    expect(await readPage()).not.toMatch(/P\s+\w+Text=|P\s+text=/);

    // Undo back to the start: the project bytes match the start.
    await page.evaluate(() => document.activeElement?.blur?.());
    const diff = async () => {
      const now = await projectBytes(project);
      const changed = [...before.keys()].filter(f => now.get(f) !== before.get(f));
      const added = [...now.keys()].filter(f => !before.has(f));
      const removed = [...before.keys()].filter(f => !now.has(f));
      return { changed, added, removed };
    };
    let last = null;
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('ControlOrMeta+z');
      await page.waitForTimeout(800);
      last = await diff();
      if (!last.changed.length && !last.added.length && !last.removed.length) break;
    }
    expect(last, `undo left the project changed: ${JSON.stringify(last)}`).toEqual({ changed: [], added: [], removed: [] });

    // Export: the component page never ships; its component does.
    const zip = await exportZip(page, temp, info, 'component-pages.zip');
    const names = Object.keys(zip.files);
    expect(names.some(f => f.includes('src/component-pages/'))).toBe(false);

    // The Pages list never learned about the component page.
    await page.getByRole('tab', { name: 'File', exact: true }).click();
    await expect.poll(pageRows, { timeout: 30_000 }).toEqual(pagesBefore);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('A5: a page has no Artboard row and its root div is a normal element', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages A5', dir); page = imported.page;
    const pageFile = path.join(temp, 'projects', imported.id, 'src/component-pages/Page1.astro');
    const readPage = () => fs.readFile(pageFile, 'utf8').catch(() => '');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('New component page', { exact: true }).click();
    await expect(page.getByTestId('component-page-hint')).toBeVisible({ timeout: BOOT });
    await page.keyboard.press('Escape');

    // No "Artboard" row in Assets.
    await expect(page.getByRole('button', { name: 'Artboard', exact: true })).toHaveCount(0);

    // A click on the empty canvas selects the root div as a normal element.
    const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
    await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    const heading = page.getByTestId('design-bar-heading');
    await expect(heading).toBeVisible({ timeout: 30_000 });
    await expect(heading).not.toHaveText('Artboard');
    await expect(page.getByTestId('design-bar').getByText('Classes', { exact: true })).toBeVisible();
    await expect(page.getByTestId('design-bar').getByText('Source', { exact: true })).toBeVisible();

    // A fill from the Fill block is a class on the div's own tag, and nothing goes to localStorage.
    await page.getByTestId('design-bar').getByText('Fill', { exact: true }).click();
    await expect.poll(readPage, { timeout: 30_000 }).toMatch(/<div class="relative w-full min-h-screen bg-[^"]+">/);
    expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('sq:artboard-background:')))).toEqual([]);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('A2a: "+" with a hand-coded Button open adds a visible Page 1 and leaves Button.astro alone', async ({}, info) => {
  const { temp, dir } = await projectWithButton();
  let app;
  try {
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages A2a', dir); page = imported.page; const id = imported.id;
    const project = path.join(temp, 'projects', id);
    const buttonFile = path.join(project, 'src/components/Button.astro');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);
    const buttonBefore = await fs.readFile(buttonFile, 'utf8');

    // The hand-coded Button is open when "+" is clicked.
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.locator('input[readonly][value="Button"]').first().click();
    await expect(frame.locator('[data-sq-source^="src/components/Button.astro"]').first()).toBeVisible({ timeout: BOOT });

    await page.getByTitle('New component page', { exact: true }).click();

    // A `Page 1` row sits at the top of the Static list, in no folder, and its
    // name is ready to rename inline (the input is editable, not readonly).
    const pageRow = page.locator('input[value="Page 1"]').first();
    await expect(pageRow).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('input[readonly][value="Component pages"]')).toHaveCount(0);
    const buttonRow = page.locator('input[readonly][value="Button"]').first();
    expect((await pageRow.boundingBox()).y).toBeLessThan((await buttonRow.boundingBox()).y);

    // The page holds only its empty artboard div at the desktop breakpoint, and nothing is selected.
    await expect.poll(() => frame.locator('body').evaluate(() => innerWidth), { timeout: 30_000 }).toBe(1280);
    await expect.poll(() => frame.locator('body [data-sq-source]').count(), { timeout: 30_000 }).toBe(1);
    await expect(page.getByTestId('component-page-hint')).toBeVisible();
    expect(await fs.readFile(path.join(project, 'src/component-pages/Page1.astro'), 'utf8')).toBe('---\n// @sq-page-name Page 1\n---\n<div class="relative w-full min-h-screen"></div>\n');

    // The Button file is byte-identical.
    expect(await fs.readFile(buttonFile, 'utf8')).toBe(buttonBefore);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('A2bc: make component, undo, redo, detach, undo', async ({}, info) => {
  const { temp, dir } = await projectWithButton();
  let app;
  try {
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages A2bc', dir); page = imported.page; const id = imported.id;
    const project = path.join(temp, 'projects', id);
    const pageFile = path.join(project, 'src/component-pages/Page1.astro');
    const componentFile = path.join(project, 'src/components/P.astro');
    const readPage = () => fs.readFile(pageFile, 'utf8');
    const readPageSoon = () => fs.readFile(pageFile, 'utf8').catch(() => null);
    const readComponent = () => fs.readFile(componentFile, 'utf8').catch(() => null);
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);

    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('New component page', { exact: true }).click();
    await expect.poll(readPageSoon, { timeout: 30_000 }).toBe('---\n// @sq-page-name Page 1\n---\n<div class="relative w-full min-h-screen"></div>\n');
    // The new page's name takes the keyboard a moment after "+" (measured: by 4 s, at b2d5402 too), and then
    // the tool keys below type into the name. Leave the name first, as tests D and E do.
    await expect(page.getByTestId('component-page-hint')).toBeVisible({ timeout: BOOT });
    await page.keyboard.press('Escape');

    // One element, then "Make component".
    const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('t');
    await page.mouse.move(canvas.x + 60, canvas.y + 300); await page.mouse.down();
    await page.mouse.move(canvas.x + 260, canvas.y + 360, { steps: 4 }); await page.mouse.up();
    await page.keyboard.press('v');
    await expect.poll(readPageSoon, { timeout: 30_000 }).toContain('Type here');
    const drawn = await readPage();

    // Select and click, retrying until the file lands: the design bar answers
    // only once the selection has settled on the drawn element.
    let made = false;
    for (let attempt = 0; attempt < 5 && !made; attempt++) {
      await select(page, frame.getByText('Type here', { exact: true }));
      await page.waitForTimeout(700);
      const button = page.getByTitle('Make component', { exact: true });
      if (await button.isVisible().catch(() => false)) await button.click();
      await page.waitForTimeout(1200);
      for (let i = 0; i < 10 && !made; i++) {
        made = (await readComponent()) !== null;
        if (!made) await page.waitForTimeout(700);
      }
    }
    expect(made, 'Make component never wrote the component file').toBe(true);
    await expect.poll(readComponent, { timeout: 30_000 }).toContain('Type here');
    expect(await readPage()).toMatch(/<P(?: class="[^"]*")? \/>/);

    // The new component is visibly a component, the Figma way: the page and
    // its artboard div are neutral rows, and the purple component row sits
    // INSIDE the artboard. The canvas selection wears the component colour.
    const artboardRow = page.getByTestId('layer-item').filter({ hasText: /^\s*div\s*$/ });
    const componentRow = page.locator('.text-stroke-component').filter({ hasText: /^P$/ }).first();
    await expect(componentRow).toBeVisible({ timeout: 30_000 });
    expect((await componentRow.boundingBox()).y).toBeGreaterThan((await artboardRow.boundingBox()).y);
    await expect(page.locator('input[readonly][value="P"]')).toHaveCount(0);
    await select(page, frame.getByText('Type here', { exact: true }));
    await expect(page.locator('.border-stroke-component').first()).toBeVisible({ timeout: 30_000 });

    // ⌘Z: the page bytes are back and the component file is gone.
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readPageSoon, { timeout: 30_000 }).toBe(drawn);
    expect(await readComponent()).toBeNull();

    // Redo: both are back.
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(readComponent, { timeout: 30_000 }).toContain('Type here');
    await expect.poll(readPageSoon, { timeout: 30_000 }).toMatch(/<P(?: class="[^"]*")? \/>/);

    // Detach: the page holds the plain markup again and the component file is gone.
    await select(page, frame.getByText('Type here', { exact: true }));
    await page.getByTitle('Detach component', { exact: true }).click();
    await expect.poll(readPageSoon, { timeout: 30_000 }).toBe(drawn);
    expect(await readComponent()).toBeNull();

    // ⌘Z restores both.
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readComponent, { timeout: 30_000 }).toContain('Type here');
    await expect.poll(readPageSoon, { timeout: 30_000 }).toMatch(/<P(?: class="[^"]*")? \/>/);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

// 2026-12-19: a component page is ONE free artboard — a layer drawn on it is
// placed where it was drawn, and a drag moves it by rewriting its own place.
test('D: a drawn layer lands where it was drawn, a drag moves it, one undo puts it back', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages D', dir); page = imported.page;
    const pageFile = path.join(temp, 'projects', imported.id, 'src/component-pages/Page1.astro');
    const readPage = () => fs.readFile(pageFile, 'utf8').catch(() => '');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('New component page', { exact: true }).click();
    await expect(page.getByTestId('component-page-hint')).toBeVisible({ timeout: BOOT });
    await page.keyboard.press('Escape');

    const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('t');
    await page.mouse.move(canvas.x + 300, canvas.y + 200); await page.mouse.down();
    await page.mouse.move(canvas.x + 460, canvas.y + 260, { steps: 4 }); await page.mouse.up();
    await page.keyboard.press('v');
    const place = /<p class="[^"]*absolute left-\[(\d+)px\] top-\[(\d+)px\]">Type here<\/p>/;
    await expect.poll(readPage, { timeout: 30_000 }).toMatch(place);
    const drawn = await readPage();
    const [, x0, y0] = drawn.match(place).map(Number);
    expect(x0).toBeGreaterThan(0); expect(y0).toBeGreaterThan(0);

    const text = frame.getByText('Type here', { exact: true });
    await select(page, text);
    const box = await text.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 90, { steps: 6 }); await page.mouse.up();
    await expect.poll(async () => { const m = (await readPage()).match(place); return m ? Number(m[1]) > x0 && Number(m[2]) > y0 : false; }, { timeout: 30_000 }).toBe(true);

    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readPage, { timeout: 30_000 }).toBe(drawn);
  } finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true });
  }
});

// F3/F4 (Q1): a layer with a parent drags freely unless that parent is flex or grid.
test('F: a plain layer on the artboard drags freely, a child of a flex box does not', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages F', dir); page = imported.page;
    const pageFile = path.join(temp, 'projects', imported.id, 'src/component-pages/Page1.astro');
    const readPage = () => fs.readFile(pageFile, 'utf8').catch(() => '');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('New component page', { exact: true }).click();
    await expect(page.getByTestId('component-page-hint')).toBeVisible({ timeout: BOOT });
    await page.keyboard.press('Escape');
    const drag = async (text, dx, dy) => {
      const el = frame.getByText(text, { exact: true });
      // The file was written from outside: select again until the editor knows the new layer.
      await expect.poll(async () => { await page.keyboard.press('Escape'); await select(page, el); await page.waitForTimeout(500); return page.getByTestId('design-bar-heading').textContent(); }, { timeout: 30_000 }).not.toBe('Div');
      const box = await el.boundingBox();
      await page.mouse.move(box.x + 10, box.y + box.height / 2); await page.mouse.down();
      await page.mouse.move(box.x + 10 + dx, box.y + box.height / 2 + dy, { steps: 6 }); await page.mouse.up();
    };

    // A plain <p>, as a paste leaves it: no place of its own. Next to it a flex box with two children.
    await expect.poll(readPage, { timeout: 30_000 }).toContain('<div class="relative w-full min-h-screen"></div>');
    await fs.writeFile(pageFile, (await readPage()).replace('></div>', '>\n  <p>Plain layer</p>\n  <div class="flex">\n    <p>Flow one</p>\n    <p>Flow two</p>\n  </div>\n</div>'));
    await expect(frame.getByText('Flow two', { exact: true })).toBeVisible({ timeout: 30_000 });
    await drag('Plain layer', 50, 30);
    await expect.poll(readPage, { timeout: 30_000 }).toMatch(/<p class="absolute left-\[\d+px\] top-\[\d+px\]">Plain layer<\/p>/);

    // Inside the flex box a child stays in the flow.
    await drag('Flow one', 50, 30);
    await page.waitForTimeout(3000);
    expect(await readPage()).not.toMatch(/<p class="[^"]*absolute[^"]*">Flow/);
  } finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('E: Add variant makes a set, a second variant, the tree names them, a variant drags, undo', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages E', dir); page = imported.page;
    const root = path.join(temp, 'projects', imported.id);
    const read = rel => fs.readFile(path.join(root, rel), 'utf8').catch(() => '');
    const readPage = () => read('src/component-pages/Page1.astro');
    const readComp = () => read('src/components/P.astro');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('New component page', { exact: true }).click();
    await expect(page.getByTestId('component-page-hint')).toBeVisible({ timeout: BOOT });
    await page.keyboard.press('Escape');

    const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('t');
    await page.mouse.move(canvas.x + 300, canvas.y + 200); await page.mouse.down();
    await page.mouse.move(canvas.x + 460, canvas.y + 260, { steps: 4 }); await page.mouse.up();
    await page.keyboard.press('v');
    await expect.poll(readPage, { timeout: 30_000 }).toMatch(/Type here<\/p>/);

    await select(page, frame.getByText('Type here', { exact: true }));
    await page.getByTitle('Make component', { exact: true }).click();
    await expect.poll(readComp, { timeout: 30_000 }).toMatch(/Type here/);
    const plain = { page: await readPage(), comp: await readComp() };

    // First "Add variant": the component becomes a set of two, in a frame that holds only variants.
    // The preview re-renders after Make component; select again until the row is the component's.
    await expect(async () => {
      await select(page, frame.getByText('Type here', { exact: true }).first());
      await expect(page.getByTitle('Add variant', { exact: true })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    await page.getByTitle('Add variant', { exact: true }).click();
    await expect.poll(readPage, { timeout: 30_000 }).toMatch(/<div data-sq-set="P" class="[^"]*">\s*<P variant="Default" class="absolute left-\[16px\] top-\[16px\]" \/>\s*<P variant="Variant2" class="[^"]*" \/>\s*<\/div>/);
    expect(await readComp()).toMatch(/variant\?: 'Default' \| 'Variant2';/);
    await expect(frame.getByText('Type here', { exact: true })).toHaveCount(2, { timeout: 30_000 });
    const two = { page: await readPage(), comp: await readComp() };

    // Second: a copy of the selected variant.
    await select(page, frame.getByText('Type here', { exact: true }).nth(1));
    await page.getByTitle('Add variant', { exact: true }).click();
    await expect.poll(readComp, { timeout: 30_000 }).toMatch(/'Default' \| 'Variant2' \| 'Variant3'/);
    await expect(frame.getByText('Type here', { exact: true })).toHaveCount(3, { timeout: 30_000 });

    // The tree: the artboard div, the set, then one row per variant, named by its variant.
    await expect.poll(() => page.getByTestId('layer-item').allInnerTexts(), { timeout: 30_000 }).toEqual(['div', 'P', 'Default', 'Variant2', 'Variant3']);
    await expect(page.getByTitle('Detach component', { exact: true })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('set.png') });

    // A variant drags inside the frame: only its own usage tag changes.
    const before = await readPage();
    const third = frame.getByText('Type here', { exact: true }).nth(2);
    await select(page, third);
    await page.waitForTimeout(800); // past the double-click window, so the press starts a drag
    const box = await third.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 140, box.y + box.height / 2, { steps: 6 }); await page.mouse.up();
    await expect.poll(readPage, { timeout: 30_000 }).not.toBe(before);
    const moved = await readPage();
    expect(moved.match(/<P variant="Variant3" class="absolute left-\[(\d+)px\]/)?.[1]).not.toBe(before.match(/<P variant="Variant3" class="absolute left-\[(\d+)px\]/)?.[1]);
    expect(moved.replace(/<P variant="Variant3"[^>]*>/, '')).toBe(before.replace(/<P variant="Variant3"[^>]*>/, ''));

    // Undo: the drag, the third variant, then the set itself. One step each.
    const undo = async () => { await page.evaluate(() => document.activeElement?.blur?.()); await page.keyboard.press('ControlOrMeta+z'); };
    await undo(); await expect.poll(readPage, { timeout: 30_000 }).toBe(before);
    await undo(); await expect.poll(readComp, { timeout: 30_000 }).toBe(two.comp);
    await expect.poll(readPage, { timeout: 30_000 }).toBe(two.page);
    await undo(); await expect.poll(readComp, { timeout: 30_000 }).toBe(plain.comp);
    await expect.poll(readPage, { timeout: 30_000 }).toBe(plain.page);
  } finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true });
  }
});
