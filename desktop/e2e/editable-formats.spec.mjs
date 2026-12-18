import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { editableFixtures } from '../../preview-template/src/plugins/sq-editable-catalog.js';
import { runPostWriteCheck, runChecker } from '../src/editability-hook.mjs';
import { BOOT, preview, importProjectFixture, fail, logs, launch, setupEnv, fixture, select } from './helpers.mjs';
const checker = path.resolve(import.meta.dirname, '../mcp/starquix.mjs');
test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')); });
for (const f of editableFixtures) test(f.id, async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-editable-'));
  let app, page;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    await fs.mkdir(path.join(dir, 'src/components'), { recursive: true });
    await fs.writeFile(path.join(dir, 'src/components/Fixture.astro'), f.source);
    // Single-source supporting files: the fixture carries every dependency it
    // needs to execute (never a hand-rolled copy here).
    for (const [rel, content] of Object.entries(f.dependencies ?? {})) {
      await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await fs.writeFile(path.join(dir, rel), content);
    }
    // Valid visible images, no external service dependency.
    for (const name of ['a.png', 'b.png']) await fs.copyFile(path.join(dir, 'public/original.png'), path.join(dir, 'public', name));
    ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, f.id, dir); page = imported.page;
    await preview(page).locator('main').waitFor({ timeout: BOOT });
    const file = path.join(temp, 'projects', imported.id, 'src/components/Fixture.astro');
    const read = () => fs.readFile(file, 'utf8');
    const check = () => runChecker(process.execPath, checker, [file]);
    // A refused field: the checker and the agent hook report the same reason,
    // and the authored file is untouched (the editor never silently rewrites it).
    const assertRefused = async () => {
      const result = await check();
      expect(result.diagnostics.some(d => d.code === f.expectedReason && d.field === f.field)).toBe(true);
      const hook = await runPostWriteCheck({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: file } }, () => check());
      expect(hook.message).toContain(f.expectedReason);
      expect(await read()).toBe(f.source);
    };
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('sq:go-to-source-component', { detail: { path: 'src/components/Fixture.astro' } })));
    const frame = preview(page);
    // A component invocation renders its child tagged with the CHILD file
    // (Button.astro), not the caller — prop fixtures select the instance.
    const element = f.field.startsWith('prop:')
      ? frame.locator('[data-sq-source^="src/components/Button.astro:"]').first()
      : frame.locator('[data-sq-source^="src/components/Fixture.astro:"]').first();
    await expect(element).toBeAttached({ timeout: BOOT });
    // A component root is selected when opened, including empty zero-size divs;
    // a rendered component instance is selected explicitly (no caller-tagged DOM).
    if (f.field.startsWith('prop:')) await select(page, element);
    await expect(page.getByTestId('design-bar')).toBeVisible();
    if (f.field === 'classes' || f.field.startsWith('variable:')) {
      await page.getByRole('tab', { name: 'Classes', exact: true }).click();
      const input = page.getByPlaceholder('Enter Tailwind classes...');
      if (f.expectedSource === null) {
        await expect(input).toBeDisabled();
        const result = await check(); expect(result.diagnostics.some(d => d.code === f.expectedReason && d.field === f.field)).toBe(true);
        const hook = await runPostWriteCheck({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: file } }, () => check());
        expect(hook.message).toContain(f.expectedReason); expect(await read()).toBe(f.source); return;
      }
      await input.fill(f.value);
      await page.getByTestId('design-bar').getByRole('button', { name: 'Apply', exact: true }).click();
    } else if (f.field === 'text') {
      if (f.expectedSource === null) {
        // The canvas shortcut must NOT start a doomed edit on a locked text.
        await page.keyboard.press('Enter');
        await expect(frame.locator('[contenteditable="plaintext-only"]')).toHaveCount(0);
        await assertRefused(); return;
      }
      // Enter edits a childless element; an inline-markup owner (<p>Hello
      // <strong>there</strong></p>) is childless for block purposes and is
      // edited by double-clicking it.
      if (f.id === 'text-inline') await element.dblclick();
      else await page.keyboard.press('Enter');
      const editable = frame.locator('[contenteditable="plaintext-only"]');
      await expect(editable).toBeVisible();
      if (f.id === 'text-inline') {
        await page.keyboard.press('End');
        for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
        await page.keyboard.type('friend');
      } else { await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(f.value); }
      await page.keyboard.press('Escape');
    } else if (f.field.startsWith('prop:')) {
      await expect(page.getByTestId('instance-settings')).toBeVisible({ timeout: BOOT });
      await page.getByTestId('instance-settings').getByRole('button', { name: f.value, exact: true }).click();
    } else if (f.field === 'src' || f.field === 'alt') {
      if (f.expectedSource === null) { await assertRefused(); return; }
      // The image Fill surface keeps src/alt behind its property popover.
      await page.getByRole('button', { name: 'Edit image Fill', exact: true }).click();
      const input = page.getByRole('textbox', { name: f.field === 'src' ? 'Image URL' : 'Image description', exact: true });
      await input.fill(f.value); await input.press('Enter');
    } else {
      if (f.expectedSource === null) { await assertRefused(); return; }
      const input = page.getByLabel('Link URL or page', { exact: true });
      await input.fill(f.value); await input.press('Enter');
    }
    await expect.poll(read, { timeout: 20_000 }).toBe(f.expectedSource);
    for (const rendered of f.rendered) {
      const node = frame.locator(rendered.selector).first();
      if (rendered.attribute === 'class') {
        await expect.poll(async () => (await node.getAttribute('class')).split(/\s+/).filter(Boolean).sort(), { timeout: 30_000 }).toEqual(rendered.value.split(/\s+/).sort());
      } else if (rendered.attribute) await expect(node).toHaveAttribute(rendered.attribute, rendered.value, { timeout: 30_000 });
      else await expect(node).toHaveText(rendered.value, { timeout: 30_000 });
    }
    expect((await check()).diagnostics).toEqual([]);
    if (f.baseline && f.source.includes("const variant = 'flex gap-4'")) {
      await fs.writeFile(file, (await read()).replace("const variant = 'flex gap-4'", "const variant = 'grid gap-8'"));
      if (['class-leading-concat', 'class-leading-list', 'class-plus-list'].includes(f.id)) {
        await expect(element).toHaveClass(/grid/, { timeout: 30_000 });
        await expect(element).not.toHaveClass(/\bflex\b|\bgap-4\b/);
      }
    }
  } catch (error) { await page?.screenshot({ path: info.outputPath('editor-failure.png') }).catch(() => {}); await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});
