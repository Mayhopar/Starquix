// The post editor's column centres in the gap right of the floating left sidebar and shrinks
// when the gap is narrower than the column (it once centred on the whole window, so at 1000 px
// the title, date and Properties hid under the sidebar). With ⌘\ it centres on the window.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT, fail, logs, launch, setupEnv, importFixture } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')); });

test('the post column centres right of the sidebar at every window width', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-post-column-'));
  let app;
  try {
    let page; ({ app, page } = await launch(setupEnv(temp)));
    await importFixture(page, 'Post column fixture');
    await page.getByRole('tab', { name: 'Content', exact: true }).click();
    // The collection row remounts once the listing loads, so expand until the post shows.
    const post = page.getByText(/^hello\.mdx?$/).locator('visible=true').first();
    await expect(async () => {
      if (!(await post.isVisible())) await page.getByText('posts', { exact: true }).locator('visible=true').first().click({ timeout: 3_000 });
      await expect(post).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: BOOT });
    await post.click();
    await expect(page.locator('.sq-post-frontmatter')).toBeVisible({ timeout: BOOT });

    const measure = () => page.evaluate(() => {
      const panel = document.querySelector('[data-sq-panel="left"]');
      return { window: window.innerWidth, sidebarRight: panel?.offsetWidth ? Math.round(panel.getBoundingClientRect().right) : 0,
        columns: [...document.querySelectorAll('.sq-post-column')].map(e => { const b = e.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right) }; }) };
    });
    const check = async (label) => {
      const m = await measure();
      const centre = (m.sidebarRight + m.window) / 2;
      expect(m.columns.length, label).toBeGreaterThan(0);
      for (const c of m.columns) {
        expect(c.left, `${label} column left`).toBeGreaterThanOrEqual(m.sidebarRight);
        expect(c.right, `${label} column right`).toBeLessThanOrEqual(m.window);
        expect(Math.abs((c.left + c.right) / 2 - centre), `${label} column centre`).toBeLessThanOrEqual(1);
      }
      return m;
    };

    // 900 = the window's minWidth: the gap is narrower than the 680 px column.
    for (const width of [1440, 1000, 900]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 900), width);
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
      await page.screenshot({ path: info.outputPath(`post-${width}.png`) });
      expect((await check(`${width} px`)).sidebarRight).toBeGreaterThan(0);
    }

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1440);
    await page.keyboard.press('ControlOrMeta+Backslash');
    await expect.poll(async () => (await measure()).sidebarRight).toBe(0);
    await page.screenshot({ path: info.outputPath('post-1440-panels-hidden.png') });
    await check('panels hidden');
  } catch (e) { await fail(app, temp, info, e); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true }).catch(() => {}); }
});
