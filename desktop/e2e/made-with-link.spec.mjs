// A new project's footer shows "Made with Starquix", linked home with nofollow; the user removes it
// in the footer component like any element. From a page, Delete on it is refused with "Open" (data-loss guard).
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT, fail, launch, preview, select, setupEnv } from './helpers.mjs';

test('footer credit: shows, links home, and deletes in the component', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-electron-credit-'));
  let app;
  try {
    let page; ({ app, page } = await launch(setupEnv(temp)));
    await page.getByRole('button', { name: 'New Project', exact: true }).click();
    await page.getByRole('link').filter({ hasText: 'New Project' }).first().click();
    await expect(page).toHaveURL(/\/editor\/browser_/, { timeout: BOOT });
    const id = new URL(page.url()).pathname.split('/').pop();
    await expect(page.getByText('No elements on page', { exact: true })).toBeVisible({ timeout: BOOT });
    const credit = preview(page).getByRole('link', { name: 'Made with Starquix', exact: true }).first();
    // The editor refuses a structural write until its first rescan: pick again if refused (as runtime.spec does).
    for (let attempt = 0; attempt < 3 && !await credit.isVisible(); attempt++) {
      await page.getByTestId('add-component-button').click();
      await page.getByPlaceholder('Search components...').fill('Footer');
      const card = page.getByTestId('template-item').filter({ has: page.getByText('Footer', { exact: true }) }).first();
      await card.hover(); await card.getByRole('button', { name: 'Add', exact: true }).click();
      await credit.waitFor({ timeout: 30_000 }).catch(() => {});
    }
    await expect(credit).toHaveAttribute('href', 'https://starquix.app/?ref=made-with');
    await expect(credit).toHaveAttribute('rel', 'nofollow');
    const footer = path.join(temp, 'projects', id, 'src/components/Footer.astro');
    await expect.poll(() => fs.readFile(footer, 'utf8'), { timeout: 15_000 }).toContain('Made with Starquix');
    await credit.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('credit-on-canvas.png') });

    // Select the line itself, not the footer around it: the design bar heading reads "A" (the component view adds "1 use").
    const pick = line => expect(async () => {
      await select(page, line);
      await expect(page.getByTestId('design-bar').getByText(/^A\s*(\d+ uses?)?$/)).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: BOOT });

    // From the page: refused, with an Open button to the component.
    await pick(credit);
    await page.keyboard.press('Backspace');
    await page.getByRole('button', { name: 'Open', exact: true }).click();

    // In the component view (its own document): the same Delete removes the line and nothing else.
    const isView = f => f.url().includes('/__sq_component_view/src/components/Footer.astro');
    await expect.poll(() => page.frames().some(isView), { timeout: BOOT }).toBe(true);
    await pick(page.frames().find(isView).getByRole('link', { name: 'Made with Starquix', exact: true }));
    await page.keyboard.press('Backspace');
    await expect.poll(() => fs.readFile(footer, 'utf8'), { timeout: 15_000 }).not.toContain('Made with Starquix');
    const after = await fs.readFile(footer, 'utf8');
    expect(after).toContain('© 2026 Starquix');
    expect(after).toContain('>Terms</a>');
    await page.screenshot({ path: info.outputPath('credit-deleted.png') });
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close(); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});
