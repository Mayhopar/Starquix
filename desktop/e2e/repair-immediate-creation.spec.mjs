// Repro: "Create component" right after an edit toasts "Source changed before acceptance".
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT, preview, importProjectFixture, fail, select, logs, launch, setupEnv, fixture } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')); });

async function open(temp, name) {
  const dir = path.join(temp, 'fixture');
  await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
  let page; const launched = await launch(setupEnv(temp)); page = launched.page;
  const imported = await importProjectFixture(page, name, dir); page = imported.page;
  const project = path.join(temp, 'projects', imported.id);
  const frame = preview(page);
  await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
  await page.evaluate(() => {
    window.__toasts = [];
    new MutationObserver(() => document.querySelectorAll('[role="status"], [data-sonner-toast]').forEach(n => {
      const t = n.textContent?.trim(); if (t && !window.__toasts.includes(t)) window.__toasts.push(t);
    })).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.getByRole('tab', { name: 'Assets', exact: true }).click();
  await page.getByTitle('New component page', { exact: true }).click();
  await expect(page.getByTestId('component-page-hint')).toBeVisible({ timeout: BOOT });
  await page.keyboard.press('Escape');
  const canvas = await page.locator('iframe[data-viewport]').first().boundingBox();
  return { app: launched.app, page, frame, project, canvas,
    readPage: () => fs.readFile(path.join(project, 'src/component-pages/Page1.astro'), 'utf8').catch(() => ''),
    readComponent: () => fs.readFile(path.join(project, 'src/components/P.astro'), 'utf8').catch(() => null) };
}

test('draw creates a component, then immediate style edit creates a variant', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-fix-accept-'));
  let app;
  try {
    const s = await open(temp, 'Fix accept draw'); app = s.app;
    const { page, canvas } = s;
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('t');
    await page.mouse.move(canvas.x + 300, canvas.y + 200); await page.mouse.down();
    await page.mouse.move(canvas.x + 460, canvas.y + 260, { steps: 4 }); await page.mouse.up();
    const t0 = Date.now();
    await page.keyboard.press('v');
    // No manual selection: an immediate Make must wait for the drawn P,
    // never convert the previously selected artboard Div.
    const button = page.getByTitle('Create component', { exact: true });
    await expect(button).toBeVisible({ timeout: 30_000 });
    await button.click();
    console.log(`make clicked ${Date.now() - t0} ms after draw`);
    await expect.poll(s.readComponent, { timeout: 30_000 }).toContain('Type here');
    await expect(fs.access(path.join(s.project, 'src/components/Div.astro'))).rejects.toThrow();
    await expect.poll(s.readPage, { timeout: 30_000 }).toMatch(/<P class="[^"]*" \/>/);
    await expect(async () => {
      await select(page, s.frame.getByText('Type here', { exact: true }));
      await expect(page.getByRole('button', { name: 'Add variant', exact: true })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    await page.getByRole('tab', { name: 'Classes', exact: true }).click();
    const classes = page.getByPlaceholder('Enter Tailwind classes...');
    await classes.fill(`${await classes.inputValue()} italic`);
    await page.getByTestId('design-bar').getByRole('button', { name: 'Apply', exact: true }).click();
    const styleAt = Date.now();
    await page.getByRole('tab', { name: 'Design', exact: true }).click();
    await page.getByRole('button', { name: 'Add variant', exact: true }).click();
    console.log(`variant clicked ${Date.now() - styleAt} ms after style Apply`);
    await expect.poll(s.readComponent, { timeout: 30_000 }).toMatch(/variant\?: 'Version1' \| 'Version2'/);
    await expect.poll(s.readPage, { timeout: 30_000 }).toContain('variant="Version2"');
    await expect(s.frame.getByText('Type here', { exact: true })).toHaveCount(2, { timeout: 30_000 });
    expect(await s.readComponent()).toContain('italic');
    expect((await page.evaluate(() => window.__toasts)).filter(t => /Source changed before acceptance/.test(t))).toEqual([]);

  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('immediate style Apply then Create component retains the edit', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-style-make-'));
  let app;
  try {
    const s = await open(temp, 'Immediate style create'); app = s.app;
    const { page, canvas } = s;
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('t');
    await page.mouse.move(canvas.x + 300, canvas.y + 200); await page.mouse.down();
    await page.mouse.move(canvas.x + 460, canvas.y + 260, { steps: 4 }); await page.mouse.up();
    await page.keyboard.press('v');
    await expect.poll(s.readPage, { timeout: 30_000 }).toContain('Type here');
    await select(page, s.frame.getByText('Type here', { exact: true }));
    await page.getByRole('tab', { name: 'Classes', exact: true }).click();
    const classes = page.getByPlaceholder('Enter Tailwind classes...');
    await classes.fill(`${await classes.inputValue()} italic`);
    await page.getByTestId('design-bar').getByRole('button', { name: 'Apply', exact: true }).click();
    const t0 = Date.now();
    await page.getByRole('tab', { name: 'Design', exact: true }).click();
    await page.getByTitle('Create component', { exact: true }).click();
    console.log(`make clicked ${Date.now() - t0} ms after style Apply`);
    await expect.poll(s.readComponent, { timeout: 30_000 }).toContain('italic');
    expect(await s.readComponent()).toContain('Type here');
    await expect.poll(s.readPage, { timeout: 30_000 }).toMatch(/<P class="[^"]*" \/>/);
    await expect(s.frame.getByText('Type here', { exact: true })).toHaveCSS('font-style', 'italic');
    expect((await page.evaluate(() => window.__toasts)).filter(t => /Source changed before acceptance/.test(t))).toEqual([]);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});
