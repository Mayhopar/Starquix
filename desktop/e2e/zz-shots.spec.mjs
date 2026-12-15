// Throwaway screenshot harness for the agent-tab redesign (never committed).
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { logs, launch, setupEnv, importFixture, homeEnv, launcherOf, runLauncher, root, addAITab, BOOT } from './helpers.mjs';
const OUT = process.env.SHOTS_DIR;
async function shot(page, name) {
  const p = await page.getByTestId('footer-panel').boundingBox();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, name + '.png'), clip: { x: p.x - 8, y: p.y - 48, width: p.width + 16, height: p.height + 104 } });
}
test('shots', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-shots-'));
  const env = { ...setupEnv(temp), ...homeEnv(temp), SQ_AGENT_FAKE: path.join(root, 'test/fixtures/fake-acp-agent.mjs'), FAKE_ACP_MODE: 'ask' };
  delete env.STARQUIX_MCP_HOME;
  const { app, page } = await launch(env);
  try {
    await importFixture(page, 'Shots');
    await page.getByTitle('AI', { exact: true }).click();
    await expect(page.getByRole('group', { name: 'Start with' })).toBeVisible({ timeout: BOOT });
    await shot(page, '0-launcher');
    await addAITab(page, 'Claude');
    const box = page.getByPlaceholder('Ask Claude…');
    await shot(page, '1-starting');
    await box.fill('Make the home title red');
    await box.press('Enter');
    await expect(page.getByTestId('agent-permission')).toBeVisible({ timeout: BOOT });
    await shot(page, '2-approval');
    await page.getByRole('button', { name: 'Allow once' }).click();
    await expect(page.getByText(/echo: Make the home title red/)).toBeVisible({ timeout: 30_000 });
    await shot(page, '3-reply');
    await page.screenshot({ path: path.join(OUT, '3-full.png') });
    await page.locator('button[aria-label="New chat"]').click();
    await page.getByRole('group', { name: 'Start with' }).getByRole('button', { name: 'Terminal', exact: true }).click();
    await expect(page.getByTestId('terminal-view').locator('.xterm-rows')).not.toHaveText(/^\s*$/, { timeout: BOOT });
    await page.waitForTimeout(1500);
    await shot(page, '5-terminal');
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, 'fail.png') });
    await fs.writeFile(path.join(OUT, 'console.log'), logs.join('\n'));
    throw e;
  } finally {
    await runLauncher(launcherOf(temp), ['down'], { env }).catch(() => {});
    await app.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
});
