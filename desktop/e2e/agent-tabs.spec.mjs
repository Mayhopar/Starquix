// Agent tabs (docs/plans/2026-12-13-agent-tabs-design.md): a Claude tab of the AI tab chats over ACP, its Terminal pill
// opens the same session in a shell, Chat reloads it, and the tab comes back after a relaunch. The agent is
// test/fixtures/fake-acp-agent.mjs (SQ_AGENT_FAKE): no model, no login. Its terminal command is an echo.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fail, logs, launch, setupEnv, importFixture, homeEnv, launcherOf, runLauncher, root, addAITab, BOOT } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')); });
test.skip(!!process.env.SQ_E2E_APP, 'a packaged app ignores SQ_AGENT_FAKE');

test('A1: + → Claude chats, the Terminal pill resumes the session, Chat reloads it, a relaunch restores the tab', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-agent-tabs-'));
  const env = { ...setupEnv(temp), ...homeEnv(temp), SQ_AGENT_FAKE: path.join(root, 'test/fixtures/fake-acp-agent.mjs') };
  delete env.STARQUIX_MCP_HOME; // the relay lives in temp/.starquix-mcp (HOME), like terminal.spec
  let app;
  try {
    let page; ({ app, page } = await launch(env));
    await importFixture(page, 'Agent tabs fixture');
    const editorUrl = page.url();
    await addAITab(page, 'Claude');
    const box = page.getByPlaceholder('Ask Claude…');
    await expect(box).toBeVisible({ timeout: 30_000 });
    await box.fill('hello'); // typed while the project may still be opening: it waits for Claude, then goes out
    await box.press('Enter');
    await expect(page.getByText('echo: hello')).toBeVisible({ timeout: BOOT });

    await page.getByRole('button', { name: 'Terminal', exact: true }).click();
    await expect(page.getByTestId('terminal-view')).toContainText('resume fake-1', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
    await expect(page.getByText('earlier answer')).toBeVisible({ timeout: 30_000 });

    await app.close(); ({ app, page } = await launch(env));
    await page.goto(editorUrl);
    await page.getByTitle('AI', { exact: true }).click();
    await expect(page.getByPlaceholder('Ask Claude…')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('earlier answer')).toBeVisible({ timeout: 30_000 });
  } catch (error) { await fail(app, temp, info, error); }
  finally {
    await runLauncher(launcherOf(temp), ['down'], { env }).catch(() => {}); // see terminal.spec T1
    await app?.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
});
