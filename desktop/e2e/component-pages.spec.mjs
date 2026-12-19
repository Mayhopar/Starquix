// Slice A (2026-12-18 component pages): Assets "+" makes a component page, an
// element of it becomes a component file, the main component edits in place,
// one undo returns the project bytes, and the page never ships.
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
    const pageFile = path.join(project, 'src/component-pages/ComponentPage1.astro');
    const readPage = () => fs.readFile(pageFile, 'utf8');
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

    // Assets "+" → a component page opens as an artboard; the Pages list is unchanged.
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await page.getByTitle('Add component', { exact: true }).click();
    await expect(frame.getByText('ComponentPage1')).toBeVisible({ timeout: BOOT });
    const created = await readPage();
    expect(created).toContain('ComponentPage1');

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
    await expect.poll(readPage, { timeout: 30_000 }).toContain('Type here');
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
    expect(afterMake).toContain('<P />');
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
