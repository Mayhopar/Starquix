// Throwaway driver (never committed): opens the fixture, enters preview from the title bar, saves window-only screenshots.
import { launch, importFixture, preview, BOOT } from './helpers.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect } from '@playwright/test';

const out = process.argv[2] ?? '/tmp/shot';
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-shot-'));
const env = { ...process.env, SQ_EDITOR_URL: 'http://127.0.0.1:3091/', SQ_USER_DATA: path.join(temp, 'ud'), SQ_PROJECTS_ROOT: path.join(temp, 'projects'), SQ_NUMBERS: 'off' };
delete env.ELECTRON_RUN_AS_NODE;
const { app, page } = await launch(env);
const shot = async name => {
  const id = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMediaSourceId().split(':')[1]);
  await page.waitForTimeout(800);
  execFileSync('screencapture', ['-x', '-o', `-l${id}`, `${out}-${name}.png`]);
};
try {
  await importFixture(page, 'Shot');
  await expect(preview(page).getByRole('heading', { name: 'Release fixture' })).toBeVisible({ timeout: BOOT });
  await page.evaluate(() => document.documentElement.classList.remove('dark')); // light, whatever the system says
  await shot('editor');
  await page.getByTestId('title-bar').getByRole('button', { name: 'Preview', exact: true }).click();
  await shot('preview');
  console.log('footer visible in preview:', await page.getByTestId('footer-control-tab').isVisible());
  await page.getByTestId('title-bar').getByRole('button', { name: 'Exit preview (Esc)', exact: true }).click();
  await shot('back');
  console.log('preview button back:', await page.getByTestId('title-bar').getByRole('button', { name: 'Preview', exact: true }).isVisible());
} catch (e) { console.error(e); await shot('fail').catch(() => {}); }
finally { await app.close(); await fs.rm(temp, { recursive: true, force: true }).catch(() => {}); }
