// Throwaway (never committed): the agent chat mid-turn, dark mode, a transcript taller than the panel.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launch, setupEnv, importFixture, homeEnv, launcherOf, runLauncher, root, addAITab, BOOT } from './helpers.mjs';
const OUT = process.env.SHOTS_DIR;
test('dark working', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-dark-'));
  const env = { ...setupEnv(temp), ...homeEnv(temp), SQ_AGENT_FAKE: path.join(root, 'test/fixtures/fake-acp-agent.mjs'), FAKE_ACP_MODE: 'ask' };
  delete env.STARQUIX_MCP_HOME;
  const { app, page } = await launch(env);
  try {
    await page.emulateMedia({ colorScheme: 'dark' });
    await importFixture(page, 'Dark');
    await addAITab(page, 'Claude');
    const box = page.getByPlaceholder('Ask Claude…');
    await box.fill(Array.from({ length: 14 }, (_, i) => `Line ${i + 1} of a long request that wraps and fills the panel`).join('\n'));
    await page.getByTestId('chat-messages').evaluate(l => {
      window.__log = [];
      const snap = why => window.__log.push(`${why} sh=${l.scrollHeight} st=${Math.round(l.scrollTop)} ch=${l.clientHeight}`);
      l.addEventListener('scroll', () => snap('scroll'));
      new ResizeObserver(() => snap('resize')).observe(l);
      new MutationObserver(() => snap('mut')).observe(l, { childList: true, subtree: true, characterData: true });
    }).catch(() => {});
    await box.press('Enter');
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, 'dark-starting.png') });
    await expect(page.getByTestId('agent-permission')).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(2500);
    const m = await page.getByTestId('chat-messages').evaluate(l => {
      const card = l.querySelector('[data-testid="agent-permission"]');
      return { sh: l.scrollHeight, st: l.scrollTop, ch: l.clientHeight, inList: !!card, last: l.lastElementChild?.getAttribute('data-testid') ?? l.lastElementChild?.textContent?.slice(0, 40) };
    });
    console.log('LIST', JSON.stringify(m));
    console.log((await page.evaluate(() => window.__log ?? [])).join('\n'));
    await page.screenshot({ path: path.join(OUT, 'dark-working.png') });
  } finally {
    await runLauncher(launcherOf(temp), ['down'], { env }).catch(() => {});
    await app.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
});
