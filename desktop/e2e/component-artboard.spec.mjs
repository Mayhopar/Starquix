import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT, fail, fixture, launch, preview, setupEnv } from './helpers.mjs';

test('component artboard centers a flex button at its natural size and honors authored widths', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-artboard-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    const components = path.join(dir, 'src/components');
    await fs.mkdir(components, { recursive: true });
    const button = '---\n---\n<div class="flex justify-center"><a class="inline-flex rounded border border-white px-6 py-3 text-white" href="/">Download</a></div>\n';
    await fs.writeFile(path.join(components, 'DownloadButton.astro'), button);
    await fs.writeFile(path.join(components, 'Banner.astro'), '<section style="width:100%;color:white">Banner</section>\n');
    await fs.writeFile(path.join(components, 'Badge.astro'), '---\n// @sq-backdrop #008080\n---\n<span>Badge</span>\n');
    let page; ({ app, page } = await launch(setupEnv(temp)));
    await page.getByRole('button', { name: 'Import project', exact: true }).click();
    await page.getByTestId('import-folder-input').setInputFiles(dir);
    await page.getByLabel('Project name', { exact: true }).fill('Component library');
    // Desktop opens the editor in a separate project tab.
    const tab = page.context().waitForEvent('page', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    page = await tab;
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page).toHaveURL(/\/editor\/browser_/, { timeout: BOOT });
    const id = new URL(page.url()).pathname.split('/').pop();
    const frame = preview(page);
    // In packaged Electron the preview runs in a separate renderer. Measure
    // canvas zoom on the iframe, and authored dimensions inside the document.
    const displayedWidth = async () => (await frame.owner().boundingBox()).width;
    await frame.locator('main').waitFor({ timeout: BOOT });

    await page.getByRole('button', { name: /^xs/ }).click();
    await page.getByText('xl', { exact: true }).click();
    await expect.poll(() => frame.locator('body').evaluate(() => innerWidth)).toBe(1280);

    const pageTransform = () => page.locator('#canvas-content').evaluate(el => el.style.transform);
    const originalView = await pageTransform();
    const title = page.getByRole('button', { name: 'Select artboard', exact: true });
    const row = page.getByRole('button', { name: 'Artboard', exact: true });
    const heading = page.getByTestId('design-bar-heading');
    const outline = page.getByTestId('artboard-selection');
    const dark = page.getByRole('button', { name: 'Dark', exact: true });
    await expect(title).toHaveCount(0);
    const open = async name => {
      const file = 'src/components/' + name + '.astro';
      await page.evaluate(path => window.dispatchEvent(new CustomEvent('sq:go-to-source-component', { detail: { path } })), file);
      const root = frame.locator(`body > [data-sq-source^="${file}:"]`).first();
      await expect(root).toBeVisible({ timeout: 30_000 });
      return root;
    };
    const root = await open('DownloadButton');
    await expect(root).toHaveCSS('display', 'flex');
    const rect = await root.evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height, vw: innerWidth, vh: innerHeight, link: el.querySelector('a').getBoundingClientRect().width };
    });
    // A viewed component root is named after its component; component-page roots remain div.
    await expect(page.getByTestId('layer-item').filter({ hasText: /^\s*DownloadButton\s*$/ })).toHaveClass(/bg-bg-selected/);
    await expect.poll(displayedWidth).toBeCloseTo(rect.vw, 0);
    await page.screenshot({ scale: 'css', path: info.outputPath('button.png') });
    expect(rect.width).toBeCloseTo(rect.link, 0);
    expect(rect.x * 2 + rect.width).toBeCloseTo(rect.vw, 0);
    expect(rect.y * 2 + rect.height).toBeCloseTo(rect.vh, 0);
    await expect(dark).toHaveCount(0);
    const box = await root.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y - 80);
    await expect(heading).toHaveText('Artboard');
    await expect(row).toHaveAttribute('aria-pressed', 'true');
    await expect(outline).toBeVisible();
    const setDefault = page.getByRole('button', { name: 'Make default', exact: true });
    const panelBody = page.getByTestId('design-bar');
    await expect(setDefault).toHaveCount(0);
    await dark.click();
    await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(12, 10, 9)');
    const source = () => fs.readFile(path.join(temp, 'projects', id, 'src/components/DownloadButton.astro'), 'utf8');
    expect(await source()).toContain('@sq-backdrop #0c0a09');
    await expect(heading).toHaveText('Artboard');
    await page.screenshot({ scale: 'css', path: info.outputPath('artboard.png') });
    const picker = page.getByRole('button', { name: '#0c0a09', exact: true });
    const field = await picker.boundingBox();
    const firstPreset = page.getByRole('button', { name: 'White', exact: true });
    expect(field.x).toBe((await heading.boundingBox()).x);
    const swatchX = async button => (await button.locator('span').first().boundingBox()).x;
    expect(await swatchX(picker)).toBe(await swatchX(firstPreset));
    await picker.click();
    const solid = page.getByRole('button', { name: 'Solid', exact: true });
    const variable = page.getByRole('button', { name: 'Variable', exact: true });
    await expect(solid).toBeVisible();
    await expect.poll(async () => {
      const left = await solid.boundingBox();
      const right = await variable.boundingBox();
      return Math.abs((left.x - field.x) - (field.x + field.width - right.x - right.width));
    }).toBeLessThanOrEqual(1);
    await page.screenshot({ scale: 'css', path: info.outputPath('palette.png') });
    await page.keyboard.press('Escape');
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(panelBody.getByRole('button', { name: /Reset/ })).toHaveCount(0);
    const make = await setDefault.boundingBox();
    const swatch = await firstPreset.boundingBox();
    expect(make.y + make.height / 2).toBe(swatch.y + swatch.height / 2);
    await page.mouse.move(0, 0);
    await panelBody.screenshot({ scale: 'css', animations: 'disabled', path: info.outputPath('before-default.png') });
    await setDefault.click();
    await expect(setDefault).toHaveCount(0);
    await panelBody.screenshot({ scale: 'css', animations: 'disabled', path: info.outputPath('after-default.png') });
    await page.getByRole('button', { name: 'Black', exact: true }).click();
    await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(setDefault).toBeVisible();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(outline).toHaveCount(0);
    await expect(dark).toHaveCount(0);
    await row.click();
    await expect(heading).toHaveText('Artboard');
    await page.keyboard.press('Shift+Digit1');
    await expect.poll(displayedWidth).toBeLessThan(rect.vw);
    expect(await root.evaluate(el => el.getBoundingClientRect().width)).toBeCloseTo(rect.width, 0);
    await expect(title).toBeInViewport();
    const frameBox = await outline.boundingBox();
    const panel = await page.locator('[data-sq-panel="right"]').boundingBox();
    expect(frameBox.x + frameBox.width).toBeLessThan(panel.x);
    await expect(heading).toHaveText('Artboard');
    await page.screenshot({ scale: 'css', path: info.outputPath('fit.png') });
    await page.keyboard.press('Escape');
    await expect(outline).toHaveCount(0);
    await row.click();
    await dark.click();
    await expect(setDefault).toHaveCount(0);
    await expect.poll(source).toBe(button);
    await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(12, 10, 9)');

    await open('Badge');
    await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(0, 128, 128)');
    const banner = await open('Banner');
    await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(12, 10, 9)');
    expect(await banner.evaluate(el => el.offsetWidth === innerWidth)).toBe(true);
    await expect.poll(displayedWidth).toBeLessThan(1280);
    await title.click();
    await expect(heading).toHaveText('Artboard');
    await page.screenshot({ scale: 'css', path: info.outputPath('full-artboard.png') });
    await expect(setDefault).toHaveCount(0);
    await firstPreset.click();
    await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await setDefault.click();
    await expect(setDefault).toHaveCount(0);
    await page.getByRole('tab', { name: 'File', exact: true }).click();
    await expect(frame.locator('main')).toBeVisible();
    await expect(title).toHaveCount(0);
    await expect(outline).toHaveCount(0);
    await expect.poll(pageTransform).toBe(originalView);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close(); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});
