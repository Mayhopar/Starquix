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

// Playwright's screenshot can stall after fonts load in a hidden Electron window.
// Capture the editor's viewport directly without activating the window.
async function screenshot(app, page, file) {
  if (process.env.SQ_PROBE_INVISIBLE !== '1') return page.screenshot({ path: file });
  await page.evaluate(async () => { await document.fonts.ready; });
  const png = await app.evaluate(async ({ webContents }, url) => {
    // The BrowserWindow owns Home. Each editor tab has its own WebContentsView.
    const editor = webContents.getAllWebContents().find(contents => contents.getURL() === url);
    if (!editor) throw new Error('Editor tab closed before screenshot');
    const image = await editor.capturePage(undefined, { stayHidden: true });
    if (image.isEmpty()) throw new Error('Empty editor screenshot');
    return image.toPNG().toString('base64');
  }, page.url());
  await fs.writeFile(file, Buffer.from(png, 'base64'));
}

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

/** D4 (plan 2026-12-20): nothing jumps on drop — the element's rect 300 ms and 2 s after mouse.up() is where it was
 *  dropped, within 1 px. `dropped` is the rect read while the pointer is still down. */
async function staysWhereDropped(page, rectOf, dropped, label) {
  // Every 20 ms for the first 500 ms, then at 2 s: the element never leaves the place it was dropped at.
  const start = Date.now();
  const samples = [];
  while (Date.now() - start < 500) { const r = await rectOf(); samples.push({ at: Date.now() - start, ...r }); await page.waitForTimeout(20); }
  const off = r => Math.abs(r.x - dropped.x) > 1 || Math.abs(r.y - dropped.y) > 1;
  const deviant = samples.filter(off);
  expect(deviant, `${label}: ${deviant.length} of ${samples.length} rects in the first 500 ms are off the dropped place: ${JSON.stringify(deviant.slice(0, 3))}`).toEqual([]);
  // The plan's two fixed reads: 300 ms and 2 s after mouse.up().
  const at300 = samples.reduce((best, s) => (Math.abs(s.at - 300) < Math.abs(best.at - 300) ? s : best), samples[0]);
  expect(at300.at, `${label}: no rect read near 300 ms`).toBeGreaterThan(200);
  await page.waitForTimeout(2000 - (Date.now() - start));
  const at2s = await rectOf();
  expect(Math.abs(at300.x - dropped.x), `${label}: x jumped 300 ms after the drop`).toBeLessThanOrEqual(1);
  expect(Math.abs(at300.y - dropped.y), `${label}: y jumped 300 ms after the drop`).toBeLessThanOrEqual(1);
  expect(Math.abs(at2s.x - dropped.x), `${label}: x jumped 2 s after the drop`).toBeLessThanOrEqual(1);
  expect(Math.abs(at2s.y - dropped.y), `${label}: y jumped 2 s after the drop`).toBeLessThanOrEqual(1);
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

    // Select the text element and "Create component": it becomes a component file
    // and the page holds it; the drawn frame stays plain markup.
    const text = frame.getByText('Type here', { exact: true });
    await select(page, text);
    await page.getByTitle('Create component', { exact: true }).click();
    await expect.poll(async () => (await components()).includes('P.astro'), { timeout: 30_000 }).toBe(true);
    const afterMake = await readPage();
    expect(afterMake).toContain("import P from '../components/P.astro';");
    // The usage keeps the drawn place without introducing a set.
    expect(afterMake).not.toContain('data-sq-set');
    expect(afterMake).toMatch(/<P class="absolute left-\[\d+px\] top-\[\d+px\]" \/>/);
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
      // Make replaces the page node with a component; HMR can detach the
      // visible old node between the visibility check and pointer selection.
      await expect(async () => {
        await expect(target).toBeVisible({ timeout: 3000 });
        await select(page, target);
      }).toPass({ timeout: 30_000 });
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

    // One element, then "Create component".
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
      const button = page.getByTitle('Create component', { exact: true });
      if (await button.isVisible().catch(() => false)) await button.click();
      await page.waitForTimeout(1200);
      for (let i = 0; i < 10 && !made; i++) {
        made = (await readComponent()) !== null;
        if (!made) await page.waitForTimeout(700);
      }
    }
    expect(made, 'Create component never wrote the component file').toBe(true);
    await expect.poll(readComponent, { timeout: 30_000 }).toContain('Type here');
    await expect.poll(readPageSoon, { timeout: 30_000 }).toMatch(/<div class="relative w-full min-h-screen">\s*<P class="absolute left-\[\d+px\] top-\[\d+px\]" \/>\s*<\/div>/);
    const mainPage = await readPage();
    expect(mainPage).not.toContain('data-sq-set');
    expect(mainPage).toContain('// @sq-page-name Page 1\n// @sq-main P\n');
    // The text is the component root itself, so it has just one layer row.
    await expect.poll(() => page.getByTestId('layer-item').allInnerTexts(), { timeout: 30_000 }).toEqual(['P']);
    await expect(frame.locator('p[data-sq-source^="src/components/P.astro:"]')).toHaveText('Type here');

    const componentRow = page.locator('.text-stroke-component').filter({ hasText: /^P$/ }).first();
    await expect(componentRow).toBeVisible({ timeout: 30_000 });
    // One row per component, as in Figma: no asset row above the layer row while its page is open.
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
    await expect.poll(readPageSoon, { timeout: 30_000 }).toBe(mainPage);

    // Disk redo finishes before the preview refresh. Select the restored component,
    // not the old inline <p> left in the iframe from undo.
    await expect(frame.locator('[data-sq-source^="src/components/P.astro:"]').filter({ hasText: 'Type here' }).first()).toBeVisible({ timeout: 30_000 });
    await expect(async () => {
      await select(page, frame.getByText('Type here', { exact: true }));
      await expect(page.getByTitle('Detach component', { exact: true })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByTitle('Create component', { exact: true })).toHaveCount(0);
    // Detach: the page holds the plain markup again and the component file is gone.
    await page.getByTitle('Detach component', { exact: true }).click();
    await expect.poll(readPageSoon, { timeout: 30_000 }).toBe(drawn);
    expect(await readComponent()).toBeNull();

    // ⌘Z restores both.
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readComponent, { timeout: 30_000 }).toContain('Type here');
    await expect.poll(readPageSoon, { timeout: 30_000 }).toBe(mainPage);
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
    const rectOf = () => text.evaluate(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) }; });
    const box = await text.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 90, { steps: 6 });
    await page.waitForTimeout(400);
    const dropped = await rectOf();
    await page.mouse.up();
    await staysWhereDropped(page, rectOf, dropped, 'test D (class store path)');
    await expect.poll(async () => { const m = (await readPage()).match(place); return m ? Number(m[1]) > x0 && Number(m[2]) > y0 : false; }, { timeout: 30_000 }).toBe(true);

    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readPage, { timeout: 30_000 }).toBe(drawn);
  } finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true });
  }
});

// 2026-12-20: "Create component" right after a drag goes through at once — the toast "Source changed before
// acceptance" is gone — and the component's section stands where the drag put the element.
test('D1: make component right after a drag keeps the drag and shows no refusal', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages D1', dir); page = imported.page;
    const project = path.join(temp, 'projects', imported.id);
    const readPage = () => fs.readFile(path.join(project, 'src/component-pages/Page1.astro'), 'utf8').catch(() => '');
    const readComponent = () => fs.readFile(path.join(project, 'src/components/P.astro'), 'utf8').catch(() => null);
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.evaluate(() => {
      window.__toasts = [];
      new MutationObserver(() => document.querySelectorAll('[data-sonner-toast]').forEach(n => {
        const t = n.textContent?.trim(); if (t && !window.__toasts.includes(t)) window.__toasts.push(t);
      })).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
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

    // Drag, then "Create component" at once: the drag is accepted but not on disk yet.
    const text = frame.getByText('Type here', { exact: true });
    await select(page, text);
    const make = page.getByTitle('Create component', { exact: true });
    await expect(make).toBeVisible({ timeout: 30_000 });
    const box = await text.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 90, { steps: 6 });
    await page.mouse.up();
    await make.click();
    expect(await readPage()).toBe(drawn);

    await expect.poll(readComponent, { timeout: 30_000 }).toContain('Type here');
    // The main usage took the dragged place, past the drawn coordinates.
    const section = /<P class="absolute left-\[(\d+)px\] top-\[(\d+)px\]" \/>/;
    await expect.poll(readPage, { timeout: 30_000 }).toMatch(section);
    const [, x1, y1] = (await readPage()).match(section).map(Number);
    expect(x1).toBeGreaterThan(x0); expect(y1).toBeGreaterThan(y0);
    expect(await page.evaluate(() => window.__toasts.filter(t => /Source changed before acceptance/.test(t)))).toEqual([]);
  } finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true });
  }
});

// D2 (plan 2026-12-20): an element moves by free drag only when its own classes hold absolute or fixed. A plain <p> on the
// artboard stays in the flow and gains no `absolute`; once Absolute is set in the Position block it drags.
test('F: a plain layer on the artboard does not drag until Absolute is set, a child of a flex box never does', async ({}, info) => {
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
    // No position: the drag moves nothing and writes no `absolute`.
    await drag('Plain layer', 50, 30);
    await page.waitForTimeout(3000);
    expect(await readPage()).toContain('<p>Plain layer</p>');

    // Absolute through the Position block, then the same drag moves it.
    const bar = page.getByTestId('design-bar');
    await select(page, frame.getByText('Plain layer', { exact: true }));
    if (!(await bar.getByRole('button', { name: 'Static', exact: true }).first().isVisible().catch(() => false))) {
      await bar.getByText('Position', { exact: true }).first().click();
      await page.waitForTimeout(500);
    }
    await bar.locator('xpath=//button[normalize-space()="Static"]/following-sibling::button[normalize-space()="Other"]').first().click();
    await page.waitForTimeout(500);
    await page.getByRole('menuitem', { name: 'Absolute', exact: true }).first().click();
    await expect.poll(readPage, { timeout: 30_000 }).toMatch(/<p class="[^"]*\babsolute\b[^"]*">Plain layer<\/p>/);
    await page.waitForTimeout(2500);
    const before = await readPage();
    await drag('Plain layer', 50, 30);
    await expect.poll(async () => { const m = (await readPage()).match(/<p class="[^"]*left-\[(\d+)px\] top-\[(\d+)px\][^"]*">Plain layer<\/p>/); return m ? Number(m[1]) : 0; }, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(await readPage()).not.toBe(before);

    // Inside the flex box a child stays in the flow.
    await drag('Flow one', 50, 30);
    await page.waitForTimeout(3000);
    expect(await readPage()).not.toMatch(/<p class="[^"]*absolute[^"]*">Flow/);
  } catch (error) { await fail(app, temp, info, error); }
  finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 });
  }
});

// TASK-128: a hand-placed absolute layer (left/top of its own, relative artboard) drags by the plain overlay and its
// new place reaches the page file; a second page beside it changes nothing.
test('G2: an absolute layer of a reopened page drags and the file takes the new place', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    await fs.mkdir(path.join(dir, 'src/component-pages'), { recursive: true });
    const red = '---\n// @sq-page-name Page 2\n---\n<div class="relative w-full min-h-screen">\n  <div class="w-[296px] h-[291px] border border-dashed border-gray-300 bg-red-600 absolute left-[473px] top-[301px]"></div>\n</div>\n';
    await fs.writeFile(path.join(dir, 'src/component-pages/Page1.astro'), '---\n// @sq-page-name Page 1\n---\n<div class="relative w-full min-h-screen"></div>\n');
    await fs.writeFile(path.join(dir, 'src/component-pages/Page2.astro'), red);
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages G2', dir); page = imported.page;
    const pageFile = path.join(temp, 'projects', imported.id, 'src/component-pages/Page2.astro');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByText('Page 2', { exact: true }).or(page.locator('input[value="Page 2"]')).first().click();
    const layer = frame.locator('div.bg-red-600');
    await expect(layer).toBeVisible({ timeout: BOOT });
    // The point comes from the layer's own rect and the canvas zoom: Playwright's boundingBox() ignores the zoom.
    const pointOf = async () => {
      const r = await layer.evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
      const f = await page.locator('iframe[data-viewport]').first().evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width }; });
      const zoom = f.w / await frame.locator('body').evaluate(() => innerWidth);
      return { zoom, x: f.x + r.x * zoom, y: f.y + r.y * zoom };
    };
    await expect(page.locator('iframe[data-viewport]').first()).toHaveCSS('opacity', '1', { timeout: BOOT });
    let at = await pointOf();
    await expect.poll(async () => { const last = at; at = await pointOf(); return last.x === at.x && last.y === at.y; }, { intervals: [500], timeout: 30_000 }).toBe(true); // the canvas fits itself first
    await page.mouse.click(at.x, at.y);
    // Selected: the outline stands on the layer (its resize handles exist and frame the clicked point).
    await expect.poll(() => page.evaluate(p => [...document.querySelectorAll('[data-handle="se"]')].some(h => {
      const b = h.parentElement.getBoundingClientRect(); return Math.abs(b.x + b.width / 2 - p.x) < 3 && Math.abs(b.y + b.height / 2 - p.y) < 3;
    }), at), { timeout: 30_000 }).toBe(true);
    await page.mouse.move(at.x, at.y); await page.mouse.down();
    await page.mouse.move(at.x + 50 * at.zoom, at.y + 50 * at.zoom, { steps: 6 }); await page.mouse.up();
    // The class write is deferred 5 s by design (classCommands), so the poll outlasts it.
    await expect.poll(async () => {
      const m = (await fs.readFile(pageFile, 'utf8')).match(/left-\[(\d+)px\] top-\[(\d+)px\]/);
      return m ? Number(m[1]) > 473 && Number(m[2]) > 301 : false;
    }, { timeout: 30_000 }).toBe(true);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('G: a layer of a reopened page takes the click while the artboard is selected', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    await fs.mkdir(path.join(dir, 'src/component-pages'), { recursive: true });
    await fs.writeFile(path.join(dir, 'src/component-pages/Page1.astro'),
      '---\n// @sq-page-name Page 1\n---\n<div class="relative w-full min-h-screen">\n  <div class="w-[200px] h-[200px] bg-white absolute left-[40px] top-[40px]"></div>\n</div>\n');
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages G', dir); page = imported.page;
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByText('Page 1', { exact: true }).or(page.locator('input[value="Page 1"]')).first().click();
    const layer = frame.locator('div.absolute');
    await expect(layer).toBeVisible({ timeout: BOOT });
    // The artboard first, then the layer on it.
    await select(page, frame.locator('div.relative'));
    await select(page, layer);
    await page.getByTestId('design-bar').getByText('Classes', { exact: true }).click();
    await expect(page.getByTestId('design-bar').locator('textarea')).toHaveValue(/absolute left-\[40px\]/, { timeout: 30_000 });
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

async function makeTextMain(page, root) {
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
  await page.getByTitle('Create component', { exact: true }).click();
  await expect.poll(readComp, { timeout: 30_000 }).toMatch(/Type here/);
  const main = frame.locator('p[data-sq-source^="src/components/P.astro:"]');
  await expect(main).toHaveText('Type here', { timeout: 30_000 });
  return { frame, readPage, readComp, main };
}

test('A7: dragging the new main writes its usage offsets, stays put and undoes in one step', async ({}, info) => {
  const { temp, dir } = await projectWithButton();
  let app;
  try {
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages A7', dir); page = imported.page;
    const { main, readPage, readComp, frame } = await makeTextMain(page, path.join(temp, 'projects', imported.id));
    const place = /<P class="absolute left-\[(\d+)px\] top-\[(\d+)px\]" \/>/;
    const before = await readPage();
    const component = await readComp();
    expect(before).not.toContain('data-sq-set');
    expect(before).toMatch(place);
    const [, left, top] = before.match(place).map(Number);
    await select(page, main);
    await page.waitForTimeout(800);
    await expect(page.getByTitle('Detach component', { exact: true })).toBeVisible();

    const rectOf = () => main.evaluate(el => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top) };
    });
    const origin = await rectOf();
    const box = await main.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    // Mouse events use screen coordinates, while the file stores canvas pixels.
    const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
    const zoom = canvas.width / await frame.locator('body').evaluate(() => innerWidth);
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + 60 * zoom, y + 40 * zoom, { steps: 6 });
    await page.waitForTimeout(400);
    const dropped = await rectOf();
    await page.mouse.up();
    await staysWhereDropped(page, rectOf, dropped, 'test A7 (main usage)');
    expect(Math.abs(dropped.x - origin.x - 60)).toBeLessThanOrEqual(2);
    expect(Math.abs(dropped.y - origin.y - 40)).toBeLessThanOrEqual(2);
    await expect.poll(async () => {
      const match = (await readPage()).match(place);
      return match && Math.max(Math.abs(Number(match[1]) - left - 60), Math.abs(Number(match[2]) - top - 40));
    }, { timeout: 30_000 }).toBeLessThanOrEqual(2);
    expect(await readComp()).toBe(component);

    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readPage, { timeout: 30_000 }).toBe(before);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

async function chooseVariant(page) {
  await page.getByTitle('Add property', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Variant', exact: true }).click();
}

test('C1: Component properties create a variant set, open its editor and undo both files', async ({}, info) => {
  const { temp, dir } = await projectWithButton();
  let app;
  try {
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages C1', dir); page = imported.page;
    const { main, readPage, readComp } = await makeTextMain(page, path.join(temp, 'projects', imported.id));
    const plain = { page: await readPage(), comp: await readComp() };
    expect(plain.page).not.toContain('data-sq-set');
    const block = page.getByTestId('component-block');
    await expect(async () => {
      await select(page, main);
      await expect(block.getByTitle('Add property', { exact: true })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    await expect(block.getByText('P', { exact: true })).toBeVisible();
    await expect(block.getByText('Properties', { exact: true })).toBeVisible();
    await expect(page.getByTestId('instance-settings')).toHaveCount(0);
    await block.getByTitle('Add property', { exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Boolean' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Text' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /Instance swap.*Soon/ })).toBeDisabled();
    await screenshot(app, page, info.outputPath('menu.png'));
    await page.getByRole('menuitem', { name: 'Variant', exact: true }).click();

    await expect.poll(readPage, { timeout: 30_000 }).toMatch(/<div data-sq-set="P"[^>]*>\s*<P variant="Version1"[^>]*\/>\s*<P variant="Version2"[^>]*\/>\s*<\/div>/);
    await expect.poll(readComp, { timeout: 30_000 }).toContain("variant?: 'Version1' | 'Version2';");
    await expect(block).toContainText('Property 1 · Version1, Version2', { timeout: 30_000 });
    await block.getByText('Property 1 · Version1, Version2').click();
    const editor = page.getByTestId('edit-variant-property');
    await expect(editor.getByLabel('Property name')).toHaveValue('Property 1');
    await screenshot(app, page, info.outputPath('editor.png'));
    await editor.getByRole('button', { name: 'Close' }).click();
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readPage, { timeout: 30_000 }).toBe(plain.page);
    await expect.poll(readComp, { timeout: 30_000 }).toBe(plain.comp);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('E: Variant makes a set, a second variant, the tree names them, a variant drags, undo', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages E', dir); page = imported.page;
    const { frame, readPage, readComp } = await makeTextMain(page, path.join(temp, 'projects', imported.id));
    const plain = { page: await readPage(), comp: await readComp() };

    // Make leaves the main selected. No manual reselection or menu required.
    const add = page.getByRole('button', { name: 'Add variant', exact: true });
    await expect(add).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.getByTestId('layer-item').allInnerTexts()).toEqual(['P']);
    await add.click();
    await expect.poll(readPage, { timeout: 30_000 }).toMatch(/<div data-sq-set="P" class="[^"]*">\s*<P variant="Version1" class="absolute left-\[16px\] top-\[16px\]" \/>\s*<P variant="Version2" class="[^"]*" \/>\s*<\/div>/);
    expect(await readComp()).toMatch(/variant\?: 'Version1' \| 'Version2';/);
    await expect(frame.getByText('Type here', { exact: true })).toHaveCount(2, { timeout: 30_000 });
    const two = { page: await readPage(), comp: await readComp() };

    const current = page.getByTestId('current-variant').getByRole('textbox');
    await expect(current).toHaveValue('Version2', { timeout: 30_000 });
    await add.click();
    await expect(current).toHaveValue('Version3', { timeout: 30_000 });
    await expect.poll(readComp, { timeout: 30_000 }).toMatch(/'Version1' \| 'Version2' \| 'Version3'/);
    await expect(frame.getByText('Type here', { exact: true })).toHaveCount(3, { timeout: 30_000 });

    // The tree: the set, then one row per variant, named by its variant.
    await expect.poll(() => page.getByTestId('layer-item').allInnerTexts(), { timeout: 30_000 }).toEqual(['P', 'Version1', 'Version2', 'Version3']);
    await expect(page.getByTitle('Detach component', { exact: true })).toHaveCount(0);
    await screenshot(app, page, info.outputPath('set.png'));

    // A variant drags inside the frame: only its own usage tag changes.
    const before = await readPage();
    const third = frame.getByText('Type here', { exact: true }).nth(2);
    await select(page, third);
    await page.waitForTimeout(800); // past the double-click window, so the press starts a drag
    const box = await third.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 140, box.y + box.height / 2, { steps: 6 });
    await page.waitForTimeout(400);
    const rectOf = () => third.evaluate(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) }; });
    const dropped = await rectOf();
    await page.mouse.up();
    await staysWhereDropped(page, rectOf, dropped, 'test E (usage tag path)');
    await expect.poll(readPage, { timeout: 30_000 }).not.toBe(before);
    const moved = await readPage();
    expect(moved.match(/<P variant="Version3" class="absolute left-\[(\d+)px\]/)?.[1]).not.toBe(before.match(/<P variant="Version3" class="absolute left-\[(\d+)px\]/)?.[1]);
    expect(moved.replace(/<P variant="Version3"[^>]*>/, '')).toBe(before.replace(/<P variant="Version3"[^>]*>/, ''));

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

test('V: the selected set lists its properties, a value renamed in the popover reaches both files, one undo', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages V', dir); page = imported.page;
    const { frame, readPage, readComp } = await makeTextMain(page, path.join(temp, 'projects', imported.id));
    await expect(async () => {
      await select(page, frame.getByText('Type here', { exact: true }).first());
      await expect(page.getByTitle('Add property', { exact: true })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    await chooseVariant(page);
    await expect.poll(readComp, { timeout: 30_000 }).toMatch(/variant\?: 'Version1' \| 'Version2';/);
    await expect(frame.getByText('Type here', { exact: true })).toHaveCount(2, { timeout: 30_000 });
    const two = { page: await readPage(), comp: await readComp() };

    // The set selected from its layer row: one property row with its values.
    const properties = page.getByTestId('set-properties');
    await expect(async () => {
      await page.getByTestId('layer-item').filter({ hasText: /^\s*P\s*$/ }).first().click();
      await expect(properties).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    await expect(properties).toContainText('Property 1 · Version1, Version2');
    await screenshot(app, page, info.outputPath('properties.png'));

    // The row opens "Edit variant property"; a value renamed there (Enter) is one gesture.
    await properties.getByText('Property 1 · Version1, Version2').click();
    const popover = page.getByTestId('edit-variant-property');
    await expect(popover).toBeVisible({ timeout: 5000 });
    await popover.getByLabel('Value Version1', { exact: true }).fill('Large');
    await popover.getByLabel('Value Version1', { exact: true }).press('Enter');
    await screenshot(app, page, info.outputPath('popover.png'));
    await expect.poll(readComp, { timeout: 30_000 }).toMatch(/variant\?: 'Large' \| 'Version2';/);
    expect(await readComp()).toContain("{variant === 'Large' && ");
    await expect.poll(readPage, { timeout: 30_000 }).toMatch(/<P variant="Large" class="[^"]*" \/>/);
    await expect(properties).toContainText('Property 1 · Large, Version2', { timeout: 30_000 });

    // One ⌘Z returns both files to their bytes.
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readComp, { timeout: 30_000 }).toBe(two.comp);
    await expect.poll(readPage, { timeout: 30_000 }).toBe(two.page);

    // A variant selected: "Current variant" shows its value in place of the placed copy's settings.
    // The new set starts collapsed when its frame was selected directly.
    const setRow = page.getByTestId('layer-item').filter({ hasText: /^\s*P\s*$/ });
    await setRow.hover();
    const expand = setRow.getByRole('button', { name: 'Expand', exact: true });
    if (await expand.isVisible()) await expand.click();
    const current = page.getByTestId('current-variant');
    await expect(async () => {
      await page.getByTestId('layer-item').filter({ hasText: /^\s*Version2\s*$/ }).first().click();
      await expect(current.getByRole('textbox', { name: 'variant', exact: true })).toHaveValue('Version2', { timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    await expect(properties).toContainText('Property 1 · Version1, Version2');
    await expect(page.getByTestId('instance-settings')).toHaveCount(0);
    await screenshot(app, page, info.outputPath('current-variant.png'));
  } finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true });
  }
});

// Regression (bug 1): dragging a selection resize handle must write the new
// w-/h- classes into the page file. The overlay drag commits through
// SelectionOverlay's onResize; ViewportFrame used to pass no onResize at all.
test('R: a resize handle drag resizes a drawn frame on a component page', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages R', dir); page = imported.page;
    const project = path.join(temp, 'projects', imported.id);
    const pageFile = path.join(project, 'src/component-pages/Page1.astro');
    const readPage = () => fs.readFile(pageFile, 'utf8');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);

    // A component page with one empty artboard.
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('New component page', { exact: true }).click();
    await expect.poll(() => fs.readFile(pageFile, 'utf8').catch(() => null), { timeout: 30_000 }).toContain('@sq-page-name Page 1');
    await page.waitForTimeout(1500);

    // A frame drawn with the canvas tool.
    const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('a');
    await page.mouse.move(canvas.x + 60, canvas.y + 300); await page.mouse.down();
    await page.mouse.move(canvas.x + 260, canvas.y + 360, { steps: 4 }); await page.mouse.up();
    await page.keyboard.press('v');
    await expect.poll(readPage, { timeout: 30_000 }).toMatch(/<(?:div|section)[^>]*h-\[\d+px\]/);
    const drawn = await readPage();

    // Select it, then drag the south-east handle 60 px right and 40 px down.
    await select(page, frame.locator('[class*="border-dashed"]').first());
    const handle = page.locator('[data-handle="se"]').first();
    await expect(handle).toBeVisible({ timeout: 10_000 });
    const hb = await handle.boundingBox();
    const cx = hb.x + hb.width / 2, cy = hb.y + hb.height / 2;
    await page.mouse.move(cx, cy); await page.mouse.down();
    await page.mouse.move(cx + 60, cy + 40, { steps: 6 }); await page.mouse.up();

    await expect.poll(readPage, { timeout: 30_000 }).not.toBe(drawn);
    const resized = await readPage();
    const size = (source) => /w-\[(\d+)px\] h-\[(\d+)px\]/.exec(source.split('\n').find(l => l.includes('border-dashed')) ?? '');
    expect(size(resized)?.[1], `w unchanged in ${resized}`).not.toBe(size(drawn)?.[1]);
    expect(size(resized)?.[2], `h unchanged in ${resized}`).not.toBe(size(drawn)?.[2]);
  } finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('H: a component page already in the project opens at the desktop width', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    await fs.mkdir(path.join(dir, 'src/component-pages'), { recursive: true });
    await fs.writeFile(path.join(dir, 'src/component-pages/Page1.astro'),
      '---\n// @sq-page-name Page 1\n---\n<div class="relative w-full min-h-screen">\n  <div class="w-[200px] h-[200px] bg-white absolute left-[40px] top-[40px]"></div>\n</div>\n');
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages H', dir); page = imported.page;
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByText('Page 1', { exact: true }).or(page.locator('input[value="Page 1"]')).first().click();
    await expect(frame.locator('div.absolute')).toBeVisible({ timeout: BOOT });
    // The width a page made with "+" opens at: the page is on the canvas at xl, not at base (375).
    await expect.poll(() => frame.locator('body').evaluate(() => innerWidth), { timeout: 30_000 }).toBe(1280);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('A6: renaming a component page keeps its layer tree', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages A6', dir); page = imported.page; const id = imported.id;
    const pagesDir = path.join(temp, 'projects', id, 'src/component-pages');
    const readPage = () => fs.readFile(path.join(pagesDir, 'Page1.astro'), 'utf8').catch(() => null);
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });

    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('New component page', { exact: true }).click();
    await expect.poll(readPage, { timeout: 30_000 }).toContain('min-h-screen');
    await expect(page.getByTestId('component-page-hint')).toBeVisible({ timeout: BOOT });
    await page.keyboard.press('Escape');

    const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('t');
    await page.mouse.move(canvas.x + 60, canvas.y + 300); await page.mouse.down();
    await page.mouse.move(canvas.x + 260, canvas.y + 360, { steps: 4 }); await page.mouse.up();
    await page.keyboard.press('v');
    await expect.poll(readPage, { timeout: 30_000 }).toContain('Type here');

    const rows = () => page.getByTestId('layer-item').allInnerTexts();
    await expect.poll(async () => (await rows()).includes('p'), { timeout: 30_000 }).toBe(true);
    const before = await rows();

    // The one gesture: rename the page row in Assets.
    await page.locator('input[value="Page 1"]').first().dblclick();
    await page.waitForTimeout(500);
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Renamed page');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await fs.readdir(pagesDir).catch(() => [])).includes('Renamedpage.astro'), { timeout: 10_000 }).toBe(true);

    // The frame reloads on the rename; let that scan land before reading the
    // tree (measured: the stale rows survive ~2 s after the file moves).
    await page.waitForTimeout(4000);
    // The artboard and its layer are still listed — no reopen needed.
    await expect.poll(rows, { timeout: 15_000 }).toEqual(before);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

// 2026-12-20: a Source-tab save is one undo step. ⌘Z returns the file bytes,
// with the keyboard on the canvas and with it still in the Source editor.
test('S: a Source-tab edit, then ⌘Z, returns the file bytes (canvas focus and Source focus)', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages S', dir); page = imported.page;
    const file = path.join(temp, 'projects', imported.id, 'src/pages/index.astro');
    const read = () => fs.readFile(file, 'utf8');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);
    const before = await read();

    const bar = page.getByTestId('design-bar');
    const editor = bar.locator('textarea');
    for (const [focus, marker] of [['canvas', 'Source one'], ['source', 'Source two']]) {
      await select(page, frame.getByText(/editable paragraph/).first());
      await bar.getByText('Source', { exact: true }).click();
      await expect(editor).toHaveValue(/<p/, { timeout: 30_000 });
      await editor.click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type(`<p class="mt-4 text-lg">${marker}</p>`);
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
      await expect.poll(read, { timeout: 30_000 }).toContain(marker);

      if (focus === 'canvas') {
        const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
        await page.mouse.click(canvas.x + 4, canvas.y + 4);
      } else {
        await editor.click();
      }
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(read, { timeout: 30_000 }).toBe(before);
    }
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

// bug8: a pen path drawn on a component page must stay where it was drawn —
// the same `absolute left-… top-…` a drawn rectangle gets.
test('B: a pen path drawn on a component page stays where it was drawn', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages B', dir); page = imported.page; const id = imported.id;
    const project = path.join(temp, 'projects', id);
    const pageFile = path.join(project, 'src/component-pages/Page1.astro');
    const readPageSoon = () => fs.readFile(pageFile, 'utf8').catch(() => null);
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);

    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('New component page', { exact: true }).click();
    await expect.poll(readPageSoon, { timeout: 30_000 }).toBe('---\n// @sq-page-name Page 1\n---\n<div class="relative w-full min-h-screen"></div>\n');

    // Pen: three points in the middle of the artboard, Enter commits the path.
    const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('p');
    await page.waitForTimeout(300); // the tool must be armed before the first click
    for (const [x, y] of [[300, 300], [420, 340], [340, 420]]) {
      await page.mouse.click(canvas.x + x, canvas.y + y);
      await page.waitForTimeout(200);
    }
    await page.keyboard.press('Enter');
    await page.waitForTimeout(600);
    await page.keyboard.press('v');

    // The written element carries the placement classes a drawn rectangle gets.
    await expect.poll(async () => {
      const now = await readPageSoon();
      return /w-\[\d+px\] h-\[\d+px\][^"]*absolute left-\[\d+px\] top-\[\d+px\]/.test(now ?? '');
    }, { timeout: 30_000 }).toBe(true);
  } finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true });
  }
});

// Bug 5: ⌘Z of a display change must repaint the canvas, not only the file. The
// write's frame-liveness guard used to survive the undo and repaint the dropped
// value on every later scan.
test('⌘Z of Flex: the file and the canvas agree again', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Flex undo repaint', dir); page = imported.page;
    const read = () => fs.readFile(path.join(temp, 'projects', imported.id, 'src/pages/index.astro'), 'utf8');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000); // the dev server's own boot writes
    const before = await read();
    const main = frame.locator('main');
    const display = () => main.evaluate(el => getComputedStyle(el).display);

    await select(page, main);
    await page.waitForTimeout(900);
    await page.getByTestId('design-bar').getByRole('button', { name: 'Flex', exact: true }).click();
    await expect.poll(read, { timeout: 10_000 }).toMatch(/<main class="[^"]*\bflex\b/);

    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(read, { timeout: 10_000 }).toBe(before);

    // The canvas must follow the file and STAY there: the stale repaint lands about a second later.
    const seen = [];
    for (let i = 0; i < 10; i++) { seen.push(await display()); await page.waitForTimeout(800); }
    expect(seen, 'canvas display over 8 s after the undo').not.toContain('flex');
  } finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('H: a site page Absolute child of a Relative parent drags', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages H', dir); page = imported.page;
    const homeFile = path.join(temp, 'projects', imported.id, 'src/pages/index.astro');
    const readHome = () => fs.readFile(homeFile, 'utf8').catch(() => '');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);

    // A frame drawn into <main>: on a site page it joins the flow.
    const main = frame.locator('main');
    const mb = await main.boundingBox();
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('a');
    await page.mouse.move(mb.x + 20, mb.y + mb.height - 90); await page.mouse.down();
    await page.mouse.move(mb.x + 200, mb.y + mb.height - 40, { steps: 5 }); await page.mouse.up();
    await page.keyboard.press('v');
    await expect.poll(readHome, { timeout: 30_000 }).toContain('border-dashed');

    // The parent → Relative, the child → Absolute, through the right panel.
    const bar = page.getByTestId('design-bar');
    const positionOther = () => bar.locator('xpath=//button[normalize-space()="Static"]/following-sibling::button[normalize-space()="Other"]').first();
    const openPosition = async () => {
      if (!(await bar.getByRole('button', { name: 'Static', exact: true }).first().isVisible().catch(() => false))) {
        await bar.getByText('Position', { exact: true }).first().click();
        await page.waitForTimeout(500);
      }
    };
    const setPosition = async (value) => {
      await openPosition();
      await positionOther().click();
      await page.waitForTimeout(500);
      await page.getByRole('menuitem', { name: value, exact: true }).first().click();
    };
    const child = frame.locator('main > div[class*="border-dashed"]').first();
    await select(page, main);
    await expect.poll(() => page.getByTestId('design-bar-heading').textContent(), { timeout: 30_000 }).toBe('Main');
    await setPosition('Relative');
    await expect.poll(readHome, { timeout: 30_000 }).toMatch(/<main[^>]*\brelative\b/);
    await page.waitForTimeout(2000);

    await select(page, child);
    await expect.poll(() => page.getByTestId('design-bar-heading').textContent(), { timeout: 30_000 }).toBe('Div');
    await setPosition('Absolute');
    await expect.poll(readHome, { timeout: 30_000 }).toMatch(/<div class="[^"]*border-dashed[^"]*\babsolute\b/);
    await page.waitForTimeout(2500);

    // A real drag on the canvas moves it, and the file gets the new left/top.
    await select(page, child);
    await page.waitForTimeout(800);
    const before = await readHome();
    const rectOf = () => child.evaluate(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) }; });
    const r0 = await rectOf();
    const box = await child.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 60, { steps: 6 }); await page.mouse.up();
    await expect.poll(readHome, { timeout: 30_000 }).toMatch(/<div class="[^"]*border-dashed[^"]*\babsolute left-\[\d+px\] top-\[\d+px\]/);
    const after = await readHome();
    expect(after).not.toBe(before);
    await expect.poll(async () => { const r = await rectOf(); return r.x > r0.x && r.y > r0.y; }, { timeout: 30_000 }).toBe(true);

    // One undo puts it back.
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readHome, { timeout: 30_000 }).toBe(before);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('F2: undoing the creation of the OPEN component page leaves the view, leaves no file, and redo restores it', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages F2', dir); page = imported.page;
    const project = path.join(temp, 'projects', imported.id);
    const pageFile = path.join(project, 'src/component-pages/Page1.astro');
    const readPage = () => fs.readFile(pageFile, 'utf8').catch(() => null);
    let frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('New component page', { exact: true }).click();
    await expect.poll(readPage, { timeout: 30_000 }).toContain('min-h-screen');
    await expect(page.getByTestId('component-page-hint')).toBeVisible({ timeout: BOOT });

    // One undo removes the creation — and the canvas may not stay on a page that is gone.
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readPage, { timeout: 30_000 }).toBe(null);
    await expect.poll(async () => (await frame.locator('body').innerText().catch(() => '')).includes('Release fixture'), { timeout: 30_000 }).toBe(true);
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await expect.poll(() => page.locator('input[value="Page 1"]').count(), { timeout: 30_000 }).toBe(0);

    // Shift+Cmd+Z brings the page file back.
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(readPage, { timeout: 30_000 }).toContain('min-h-screen');
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('S2: a saved shape has one Fill control and it writes fill-* on the wrapper', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    await fs.mkdir(path.join(dir, 'src/component-pages'), { recursive: true });
    await fs.writeFile(path.join(dir, 'src/component-pages/Page1.astro'),
      '---\n// @sq-page-name Page 1\n---\n<div class="relative w-full min-h-screen">\n  <div class="w-[200px] h-[140px] fill-gray-200 absolute left-[40px] top-[40px]"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 140" preserveAspectRatio="none" width="100%" height="100%" style="display:block;overflow:visible"><path d="M0 0H200V140H0Z" /></svg></div>\n</div>\n');
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages S2', dir); page = imported.page;
    const pageFile = path.join(temp, 'projects', imported.id, 'src/component-pages/Page1.astro');
    const shapeClass = async () => (await fs.readFile(pageFile, 'utf8')).match(/<div class="([^"]*fill-[^"]*)"/)?.[1] ?? '';
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByText('Page 1', { exact: true }).or(page.locator('input[value="Page 1"]')).first().click();
    const shape = frame.locator('div.fill-gray-200').first();
    await expect(shape).toBeVisible({ timeout: BOOT });
    await select(page, shape);
    const bar = page.getByTestId('design-bar');
    await expect(bar.getByTestId('pen-fill-picker')).toBeVisible({ timeout: 30_000 });
    // One Fill control: no background Fill section beside it.
    await expect(bar.getByRole('button', { name: /^(Add|Remove) fill$/ })).toHaveCount(0);
    await expect(bar.getByTestId('pen-fill-picker')).toHaveCount(1);
    await bar.getByTestId('pen-fill-picker').getByRole('button').first().click();
    await page.locator('button[title="red-500"]').first().click();
    await expect.poll(shapeClass, { timeout: 30_000 }).toContain('fill-red-500');
    expect(await shapeClass()).not.toMatch(/(^|\s)bg-/);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('B2: a double click on the selected h1 starts text editing', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages B2', dir); page = imported.page;
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);
    const h1 = frame.locator('h1');
    await expect(h1).toBeVisible({ timeout: BOOT });
    await select(page, h1);
    await page.waitForTimeout(800);
    const box = await h1.boundingBox(); expect(box).not.toBeNull();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    const editable = frame.locator('[contenteditable="plaintext-only"]');
    await expect(editable, 'a double click must put the text element into edit mode').toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(editable).toHaveCount(0, { timeout: 15_000 });
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('R2: a resize handle drag moves the element itself live, and the west handle keeps the right edge', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages R2', dir); page = imported.page;
    const project = path.join(temp, 'projects', imported.id);
    const pageFile = path.join(project, 'src/component-pages/Page1.astro');
    const read = () => fs.readFile(pageFile, 'utf8').catch(() => null);
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('New component page', { exact: true }).click();
    await expect(page.getByTestId('component-page-hint')).toBeVisible({ timeout: BOOT });
    await page.keyboard.press('Escape');
    await expect.poll(read, { timeout: 30_000 }).toContain('min-h-screen');
    await page.waitForTimeout(2000);

    const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
    const before = await read();
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('a');
    await page.mouse.move(canvas.x + 120, canvas.y + 300); await page.mouse.down();
    await page.mouse.move(canvas.x + 320, canvas.y + 400, { steps: 6 }); await page.mouse.up();
    await page.keyboard.press('v');
    await expect.poll(read, { timeout: 30_000 }).not.toBe(before);
    await page.waitForTimeout(1200);

    const drawn = frame.locator('[class*="border-dashed"]').last();
    await select(page, drawn);
    await page.waitForTimeout(1000);
    const rectOf = () => drawn.evaluate(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), w: Math.round(r.width) }; });
    const r0 = await rectOf();

    // The element itself follows the handle while it is held.
    const se = page.locator('[data-handle="se"]').first();
    await expect(se).toBeVisible({ timeout: 10_000 });
    const hb = await se.boundingBox();
    const cx = hb.x + hb.width / 2, cy = hb.y + hb.height / 2;
    await page.mouse.move(cx, cy); await page.mouse.down();
    await page.mouse.move(cx + 60, cy + 40, { steps: 8 });
    await page.waitForTimeout(600);
    const live = await rectOf();
    await page.mouse.up();
    expect(live.w, 'the element did not follow the handle during the drag').toBeGreaterThan(r0.w + 20);
    await page.waitForTimeout(6000);
    const r1 = await rectOf();

    // The west handle keeps the right edge: left moves with the size.
    const w = page.locator('[data-handle="w"]').first();
    await expect(w).toBeVisible({ timeout: 10_000 });
    const wb = await w.boundingBox();
    await page.mouse.move(wb.x + wb.width / 2, wb.y + wb.height / 2); await page.mouse.down();
    await page.mouse.move(wb.x + wb.width / 2 - 60, wb.y + wb.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(8000);
    const r2 = await rectOf();
    expect(r2.x).toBeLessThan(r1.x - 20);
    expect(r2.x + r2.w).toBe(r1.x + r1.w);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('H2: a dragged absolute element follows the pointer live on a site page', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages H2', dir); page = imported.page;
    const homeFile = path.join(temp, 'projects', imported.id, 'src/pages/index.astro');
    const readHome = () => fs.readFile(homeFile, 'utf8').catch(() => '');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);

    const main = frame.locator('main');
    const mb = await main.boundingBox();
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('a');
    await page.mouse.move(mb.x + 20, mb.y + mb.height - 90); await page.mouse.down();
    await page.mouse.move(mb.x + 200, mb.y + mb.height - 40, { steps: 5 }); await page.mouse.up();
    await page.keyboard.press('v');
    await expect.poll(readHome, { timeout: 30_000 }).toContain('border-dashed');

    const bar = page.getByTestId('design-bar');
    const positionOther = () => bar.locator('xpath=//button[normalize-space()="Static"]/following-sibling::button[normalize-space()="Other"]').first();
    const openPosition = async () => {
      if (!(await bar.getByRole('button', { name: 'Static', exact: true }).first().isVisible().catch(() => false))) {
        await bar.getByText('Position', { exact: true }).first().click();
        await page.waitForTimeout(500);
      }
    };
    const setPosition = async (value) => {
      await openPosition();
      await positionOther().click();
      await page.waitForTimeout(500);
      await page.getByRole('menuitem', { name: value, exact: true }).first().click();
    };
    const child = frame.locator('main > div[class*="border-dashed"]').first();
    await select(page, main);
    await expect.poll(() => page.getByTestId('design-bar-heading').textContent(), { timeout: 30_000 }).toBe('Main');
    await setPosition('Relative');
    await expect.poll(readHome, { timeout: 30_000 }).toMatch(/<main[^>]*\brelative\b/);
    await page.waitForTimeout(2000);
    await select(page, child);
    await expect.poll(() => page.getByTestId('design-bar-heading').textContent(), { timeout: 30_000 }).toBe('Div');
    await setPosition('Absolute');
    await expect.poll(readHome, { timeout: 30_000 }).toMatch(/<div class="[^"]*border-dashed[^"]*\babsolute\b/);
    await page.waitForTimeout(2500);

    await select(page, child);
    await page.waitForTimeout(800);
    const rectOf = () => child.evaluate(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) }; });
    const r0 = await rectOf();
    const box = await child.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 30, { steps: 4 });
    await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 60, { steps: 4 });
    await page.waitForTimeout(500);
    const live = await rectOf();
    await page.mouse.up();
    await staysWhereDropped(page, rectOf, live, 'test H2 (class store path)');
    expect(live.x, 'the element did not follow the pointer during the drag').toBeGreaterThan(r0.x + 20);
    expect(live.y, 'the element did not follow the pointer during the drag').toBeGreaterThan(r0.y + 20);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

// D2 (plan 2026-12-20) regression for D1 case 2: an absolute element whose tag lives in a COMPONENT file the page uses is
// movable — the file its tag lives in does not matter. Run at the desktop breakpoint, where the canvas zoom is not 1, and
// the pointer travel is computed with that zoom.
test('D2: an absolute element in a component file drags (desktop breakpoint, zoom ≠ 1)', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    await fs.mkdir(path.join(dir, 'src/components'), { recursive: true });
    const PAIR = `<div class="relative w-full min-h-screen">\n  <div class="absolute left-[40px] top-[40px] w-[200px] h-[120px] bg-red-500">Drag me</div>\n</div>\n`;
    await fs.writeFile(path.join(dir, 'src/components/Card.astro'), `---\n---\n${PAIR}`);
    await fs.writeFile(path.join(dir, 'src/pages/index.astro'), `---\nimport Card from '../components/Card.astro';\n---\n<Card />\n`);
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages D2', dir); page = imported.page;
    const project = path.join(temp, 'projects', imported.id);
    const readComponent = () => fs.readFile(path.join(project, 'src/components/Card.astro'), 'utf8').catch(() => '');
    const readHome = () => fs.readFile(path.join(project, 'src/pages/index.astro'), 'utf8').catch(() => '');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);

    // Desktop breakpoint: the frame is 1280 wide inside a smaller iframe, so the canvas zoom is below 1.
    await page.getByRole('button', { name: /^xs/ }).first().click();
    await page.waitForTimeout(400);
    await page.getByText('xl', { exact: true }).first().click();
    await expect.poll(() => frame.locator('body').evaluate(() => innerWidth), { timeout: 30_000 }).toBe(1280);
    await page.waitForTimeout(2500);

    const el = frame.locator('div.bg-red-500').first();
    await expect(el).toBeVisible({ timeout: BOOT });
    /** A click point from the element's own rect in the frame, the iframe box and the canvas zoom. */
    const geometry = async () => {
      const r = await el.evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; });
      const f = await page.locator('iframe[data-viewport]').first().evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; });
      const zoom = f.w / await frame.locator('body').evaluate(() => innerWidth);
      return { zoom, x: f.x + (r.x + r.w / 2) * zoom, y: f.y + (r.y + r.h / 2) * zoom };
    };
    const rectOf = () => el.evaluate(e => { const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top) }; });

    const g = await geometry();
    expect(g.zoom, 'the desktop breakpoint must give a zoom that is not 1').not.toBe(1);
    await page.keyboard.down('ControlOrMeta');
    try { await page.mouse.click(g.x, g.y); } finally { await page.keyboard.up('ControlOrMeta'); }
    await expect.poll(() => page.getByTestId('design-bar-heading').first().textContent(), { timeout: 30_000 }).toBe('Div');

    const before = await rectOf();
    const componentBefore = await readComponent();
    const homeBefore = await readHome();
    expect(homeBefore).toContain('<Card />');
    await page.mouse.move(g.x, g.y); await page.mouse.down();
    await page.mouse.move(g.x + 90 * g.zoom, g.y + 60 * g.zoom, { steps: 8 });
    await page.waitForTimeout(600);
    const during = await rectOf();
    await page.mouse.up();
    expect(during.x, 'the element did not follow the pointer during the drag').toBeGreaterThan(before.x + 20);
    expect(during.y, 'the element did not follow the pointer during the drag').toBeGreaterThan(before.y + 20);
    expect(await page.getByTestId('design-bar-heading').first().textContent(), 'the selection fell through to the component root').toBe('Div');

    // D3: the drag writes through the class writer the Position inputs use — the new offset lands on the usage tag in
    // index.astro, the component file keeps the same form the Position inputs leave.
    const expectedX = 40 + Math.round(during.x - before.x);
    const expectedY = 40 + Math.round(during.y - before.y);
    await expect.poll(async () => {
      const text = `${await readHome()}\n${await readComponent()}`;
      const x = [...text.matchAll(/left-\[(-?\d+)px\]/g)].map(m => Number(m[1]));
      const y = [...text.matchAll(/top-\[(-?\d+)px\]/g)].map(m => Number(m[1]));
      return x.includes(expectedX) && y.includes(expectedY);
    }, { timeout: 30_000 }).toBe(true);

    // One ⌘Z restores both files.
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readHome, { timeout: 30_000 }).toBe(homeBefore);
    await expect.poll(readComponent, { timeout: 30_000 }).toBe(componentBefore);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

// D3 (plan 2026-12-20): one way to write a move. An absolute element that carries NO offset of its own (it sits where its
// positioned parent puts it) is movable; the drag has to write the place the pointer put it at, the way the Position inputs
// write — through the class writer, into the usage tag of the open page.
test('D3: a drag on an absolute element with no offset writes the new place, one undo restores it', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-component-pages-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    await fs.mkdir(path.join(dir, 'src/components'), { recursive: true });
    const PAIR = `<div class="relative w-full min-h-screen">\n  <div class="absolute w-[200px] h-[120px] bg-red-500">Drag me</div>\n</div>\n`;
    await fs.writeFile(path.join(dir, 'src/components/Card.astro'), `---\n---\n${PAIR}`);
    await fs.writeFile(path.join(dir, 'src/pages/index.astro'), `---\nimport Card from '../components/Card.astro';\n---\n<Card />\n`);
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages D3', dir); page = imported.page;
    const project = path.join(temp, 'projects', imported.id);
    const readComponent = () => fs.readFile(path.join(project, 'src/components/Card.astro'), 'utf8').catch(() => '');
    const readHome = () => fs.readFile(path.join(project, 'src/pages/index.astro'), 'utf8').catch(() => '');
    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);

    const el = frame.locator('div.bg-red-500').first();
    await expect(el).toBeVisible({ timeout: BOOT });
    const geometry = async () => {
      const r = await el.evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; });
      const f = await page.locator('iframe[data-viewport]').first().evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; });
      const zoom = f.w / await frame.locator('body').evaluate(() => innerWidth);
      return { zoom, x: f.x + (r.x + r.w / 2) * zoom, y: f.y + (r.y + r.h / 2) * zoom };
    };
    const rectOf = () => el.evaluate(e => { const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top) }; });

    const g = await geometry();
    await page.keyboard.down('ControlOrMeta');
    try { await page.mouse.click(g.x, g.y); } finally { await page.keyboard.up('ControlOrMeta'); }
    await expect.poll(() => page.getByTestId('design-bar-heading').first().textContent(), { timeout: 30_000 }).toBe('Div');

    const before = await rectOf();
    const componentBefore = await readComponent();
    const homeBefore = await readHome();
    expect(homeBefore).toContain('<Card />');
    await page.mouse.move(g.x, g.y); await page.mouse.down();
    await page.mouse.move(g.x + 90 * g.zoom, g.y + 60 * g.zoom, { steps: 8 });
    await page.waitForTimeout(600);
    const during = await rectOf();
    await page.mouse.up();
    await staysWhereDropped(page, rectOf, during, 'test D3 (class store path)');
    const expectedX = before.x + Math.round(during.x - before.x);
    const expectedY = before.y + Math.round(during.y - before.y);
    await expect.poll(async () => {
      const text = `${await readHome()}\n${await readComponent()}`;
      const x = [...text.matchAll(/left-\[(-?\d+)px\]/g)].map(m => Number(m[1]));
      const y = [...text.matchAll(/top-\[(-?\d+)px\]/g)].map(m => Number(m[1]));
      return x.includes(expectedX) && y.includes(expectedY);
    }, { timeout: 30_000 }).toBe(true);

    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readHome, { timeout: 30_000 }).toBe(homeBefore);
    await expect.poll(readComponent, { timeout: 30_000 }).toBe(componentBefore);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

async function selectPropertyLayer(page, main, kind) {
  const button = page.getByTestId(`apply-${kind}-property`);
  await expect(async () => {
    await select(page, main);
    await expect(page.getByTestId('component-block')).toBeVisible({ timeout: 3000 });
    if (kind === 'boolean' && !await button.isVisible()) {
      await page.getByText('Appearance', { exact: true }).click();
    }
    await expect(button).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60_000 });
  return button;
}

async function undoProperties(page, readComp, ...states) {
  for (const source of states) {
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readComp, { timeout: 30_000 }).toBe(source);
  }
}

test('P1: add a boolean, bind visibility, detach, remove and undo each change', async ({}, info) => {
  const { temp, dir } = await projectWithButton();
  let app;
  try {
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages P1', dir); page = imported.page;
    const { main, readComp, readPage } = await makeTextMain(page, path.join(temp, 'projects', imported.id));
    const plain = await readComp();
    const placement = await readPage();
    const block = page.getByTestId('component-block');
    await selectPropertyLayer(page, main, 'boolean');
    await block.getByTitle('Add property').click();
    await page.getByRole('menuitem', { name: 'Boolean' }).click();
    await expect(block).toContainText('Property1 · On', { timeout: 30_000 });
    const editor = page.getByTestId('edit-boolean-property');
    await expect(editor.getByLabel('Property name')).toHaveValue('Property1');
    await screenshot(app, page, info.outputPath('editor.png'));
    await editor.getByRole('button', { name: 'Close' }).click();
    await expect.poll(readComp, { timeout: 30_000 }).toContain('Property1 = true');
    const added = await readComp();
    const apply = await selectPropertyLayer(page, main, 'boolean');
    await apply.click();
    await page.getByRole('menuitem', { name: 'Property1' }).click();
    await expect.poll(readComp, { timeout: 30_000 }).toContain('{Property1 && <p');
    const bound = await readComp();
    await selectPropertyLayer(page, main, 'boolean');
    await expect(apply).toHaveText('Property1');
    await screenshot(app, page, info.outputPath('visibility.png'));
    await apply.click();
    await page.getByRole('menuitem', { name: 'Detach property' }).click();
    await expect.poll(readComp, { timeout: 30_000 }).toBe(added);
    await selectPropertyLayer(page, main, 'boolean');
    await block.getByText('Property1 · On', { exact: true }).hover();
    await block.getByLabel('Remove Property1').click();
    await expect.poll(readComp, { timeout: 30_000 }).toBe(plain);
    await undoProperties(page, readComp, added, bound, added, plain);
    expect(await readPage()).toBe(placement);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('P2: create and bind text together, restore the literal on detach and undo each change', async ({}, info) => {
  const { temp, dir } = await projectWithButton();
  let app;
  try {
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages P2', dir); page = imported.page;
    const { main, readComp, readPage } = await makeTextMain(page, path.join(temp, 'projects', imported.id));
    const plain = await readComp();
    const placement = await readPage();
    const apply = await selectPropertyLayer(page, main, 'text');
    await apply.click();
    await page.getByRole('menuitem', { name: 'New property' }).click();
    await expect.poll(readComp, { timeout: 30_000 }).toContain('{Property1}</p>');
    const bound = await readComp();
    expect(bound).toContain("Property1 = 'Type here'");
    await selectPropertyLayer(page, main, 'text');
    await expect(page.getByTestId('component-block')).toContainText('Property1 · Type here');
    await expect(apply).toHaveText('Property1');
    await expect(main).toHaveText('Type here');
    await screenshot(app, page, info.outputPath('typography.png'));
    await apply.click();
    await page.getByRole('menuitem', { name: 'Detach property' }).click();
    // Detach keeps the new property available for reuse. Only the literal changes back.
    await expect.poll(readComp, { timeout: 30_000 }).toBe(bound.replace('{Property1}</p>', 'Type here</p>'));
    await undoProperties(page, readComp, bound, plain);
    expect(await readPage()).toBe(placement);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('N1: rename the main in the panel, update the tree and undo every file in one step', async ({}, info) => {
  const { temp, dir } = await projectWithButton();
  let app;
  try {
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Component pages N1', dir); page = imported.page;
    const project = path.join(temp, 'projects', imported.id);
    const { main, readPage, readComp } = await makeTextMain(page, project);
    const before = await readPage();
    const component = await readComp();
    const card = path.join(project, 'src/components/Card.astro');
    const original = path.join(project, 'src/components/P.astro');
    const missing = file => fs.stat(file).then(() => false, error => error.code === 'ENOENT');
    const block = page.getByTestId('component-block');
    const label = block.getByText('P', { exact: true });
    await expect(async () => {
      await select(page, main);
      await expect(label).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    const rename = async name => {
      await label.click();
      const input = block.getByLabel('Component name');
      await input.fill(name);
      await input.press('Enter');
    };
    await rename('invalid');
    await expect(block.getByRole('alert')).toContainText('uppercase');
    await rename('Button');
    await expect(block.getByRole('alert')).toContainText('Button');
    expect(await readPage()).toBe(before);
    expect(await readComp()).toBe(component);
    await rename('Card');
    await expect.poll(readPage, { timeout: 30_000 }).toContain("import Card from '../components/Card.astro';");
    expect(await readPage()).toContain('// @sq-main Card\n');
    expect(await readPage()).toContain('<Card class=');
    expect(await fs.readFile(card, 'utf8')).toBe(component);
    expect(await missing(original)).toBe(true);
    const layers = () => page.getByTestId('layer-item').allInnerTexts();
    await expect.poll(layers, { timeout: 30_000 }).toEqual(['Card']);
    await screenshot(app, page, info.outputPath('renamed.png'));

    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readPage, { timeout: 30_000 }).toBe(before);
    expect(await readComp()).toBe(component);
    expect(await missing(card)).toBe(true);
    await expect.poll(layers, { timeout: 30_000 }).toEqual(['P']);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});
