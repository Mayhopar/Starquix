// A component with variants shows its options as settings (app/src/components/DesignBar/blocks/InstanceSettingsBlock.tsx):
// a pick lands on the page's tag, wins over a hand-edited style, and one ⌘Z brings both back.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { BOOT, preview, importProjectFixture, reopenedProject, fail, select, logs, launch, setupEnv, fixture, exportZip } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')); });

const BUTTON = `---
interface Props {
  type?: 'main' | 'secondary' | 'stroke';
  size?: 's' | 'm' | 'l';
  wide?: boolean;
  label?: string;
}
const { type = 'main', size = 'm', wide = false } = Astro.props;
const types = { main: 'bg-black text-white', secondary: 'bg-gray-100 text-black', stroke: 'border border-black text-black' };
const sizes = { s: 'h-8 px-3', m: 'h-10 px-4', l: 'h-12 px-6' };
---
<button class:list={['inline-flex items-center', types[type], sizes[size], wide && 'w-full']}>
  <span>{Astro.props.label ?? "Variant button"}</span>
</button>
`;

// Slice 1: a component with finite variant props opens as a READ-ONLY grid of
// every configuration (Type 3 × Size 3 × Icon 3 × Wide 2 = 54 cells) with the
// header `Button · 54 variants`. Opening the board changes no project file.
const BUTTON_54 = `---
interface Props {
  type?: 'primary' | 'secondary' | 'stroke';
  size?: 's' | 'm' | 'l';
  icon?: 'Left' | 'Right' | 'None';
  wide?: boolean;
  label?: string;
}
const { type = 'primary', size = 'm', icon = 'None', wide = false } = Astro.props;
const types = { primary: 'bg-black text-white', secondary: 'bg-gray-100 text-black', stroke: 'border border-black text-black' };
const sizes = { s: 'h-8 px-3', m: 'h-10 px-4', l: 'h-12 px-6' };
---
<button class:list={['inline-flex items-center gap-2', types[type], sizes[size], wide && 'w-full']}>
  {icon === 'Left' && <span aria-hidden="true">←</span>}
  <span>{Astro.props.label ?? "Variant button"}</span>
  {icon === 'Right' && <span aria-hidden="true">→</span>}
</button>
`;

// Every project file outside build/cache dirs → content hash, so "the board
// changed no project file" is proven for the whole project, not one component.
async function snapshotProject(root) {
  const out = {};
  const walk = async (dir) => {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (['node_modules', '.astro', 'dist', '.git'].includes(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { await walk(abs); continue; }
      out[path.relative(root, abs)] = createHash('sha1').update(await fs.readFile(abs)).digest('hex');
    }
  };
  await walk(root);
  return out;
}

test('V2: Assets opens a finite-variant component as a read-only board of 54 cells, file untouched', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-variant-board-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    await fs.mkdir(path.join(dir, 'src/components'), { recursive: true });
    await fs.writeFile(path.join(dir, 'src/components/Button.astro'), BUTTON_54);
    const env = setupEnv(temp);
    let page; ({ app, page } = await launch(env));
    const imported = await importProjectFixture(page, 'Variant Board', dir); page = imported.page;
    const project = path.join(temp, 'projects', imported.id);
    const frame = preview(page);

    // Wait for the project to boot (the preview renders the fixture page) before
    // the Assets panel can scan the local component.
    await expect(frame.getByRole('heading', { name: 'Release fixture', exact: true })).toBeVisible({ timeout: BOOT });
    const before = await snapshotProject(project);

    // Open the component from Assets: src/components/Button.astro has no @category,
    // so it sits at the root of the Static list.
    const row = name => page.locator(`input[readonly][value="${name}"]`);
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await expect(row('Button').first()).toBeVisible({ timeout: BOOT });
    await row('Button').first().click();

    await expect(frame.locator('[data-sq-variant-board-header]')).toHaveText('Button · 54 variants', { timeout: BOOT });
    await expect(frame.locator('[data-sq-variant-cell]')).toHaveCount(54, { timeout: BOOT });
    await expect(frame.locator('[data-sq-variant-cell] button')).toHaveCount(54);
    await expect(frame.locator('[data-sq-variant-error]')).toHaveCount(0);
    await expect(frame.locator('[data-sq-variant-cell] button').first()).toBeVisible();

    // Opening the board changes no project file.
    expect(await snapshotProject(project)).toEqual(before);
    await info.attach('board', { body: await page.screenshot(), contentType: 'image/png' });
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('V1: settings switch variants, beat a hand edit, undo in one step, survive reopen and export', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-variants-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    await fs.mkdir(path.join(dir, 'src/components'), { recursive: true });
    await fs.writeFile(path.join(dir, 'src/components/Button.astro'), BUTTON);
    const home = path.join(dir, 'src/pages/index.astro');
    await fs.writeFile(home, (await fs.readFile(home, 'utf8'))
      .replace(/^---\n/, "---\nimport Button from '../components/Button.astro';\n").replace(/(<main[^>]*>)/, '$1\n    <Button />\n    <Button label="Other button" />'));
    const env = setupEnv(temp);
    let page; ({ app, page } = await launch(env));
    const imported = await importProjectFixture(page, 'Variants V1', dir); page = imported.page; const id = imported.id; const editorUrl = page.url();
    const read = () => fs.readFile(path.join(temp, 'projects', id, 'src/pages/index.astro'), 'utf8');
    let frame = preview(page);
    const button = () => frame.getByRole('button', { name: 'Variant button', exact: true });
    const otherButton = () => frame.getByRole('button', { name: 'Other button', exact: true });
    const expectOtherUnchanged = async () => {
      expect(await read()).toContain('<Button label="Other button" />');
      await expect(otherButton()).toHaveClass(/bg-black/, { timeout: 30_000 });
      await expect(otherButton()).toHaveClass(/h-10/);
      await expect(otherButton()).not.toHaveClass(/italic|border-black|h-12/);
    };
    const settings = page.getByTestId('instance-settings');
    const pick = name => settings.getByRole('button', { name, exact: true }).click();
    await expect(button()).toBeVisible({ timeout: BOOT });

    // The label inside the button is selected: the button's settings show.
    await select(page, frame.getByText('Variant button'));
    await expect(settings).toBeVisible({ timeout: 30_000 });
    await pick('stroke');
    await expect.poll(read, { timeout: 20_000 }).toContain('<Button type="stroke" />');
    await expect(button()).toHaveClass(/border-black/, { timeout: 30_000 });
    await expectOtherUnchanged();
    await info.attach('stroke', { body: await page.screenshot(), contentType: 'image/png' });

    // A hand edit on the button itself, then a size: the size wins.
    const box = await button().boundingBox(); expect(box).not.toBeNull();
    await page.keyboard.down('ControlOrMeta');
    try { await page.mouse.click(box.x + 4, box.y + box.height / 2); }
    finally { await page.keyboard.up('ControlOrMeta'); }
    await page.getByRole('tab', { name: 'Classes', exact: true }).click();
    const classes = page.getByPlaceholder('Enter Tailwind classes...');
    await classes.fill(`${await classes.inputValue()} italic`);
    await page.getByTestId('design-bar').getByRole('button', { name: 'Apply', exact: true }).click();
    await expect.poll(read, { timeout: 20_000 }).toMatch(/buttonClass="[^"]*italic/);
    await expect(button()).toHaveClass(/italic/, { timeout: 30_000 });
    await page.getByRole('tab', { name: 'Design', exact: true }).click();
    const edited = await read();
    await expect(settings).toBeVisible({ timeout: 30_000 });
    await pick('l');
    await expect.poll(read, { timeout: 20_000 }).toMatch(/size="l"/);
    expect(await read()).not.toContain('buttonClass');
    await expect(button()).toHaveClass(/h-12/, { timeout: 30_000 });
    await expect(button()).not.toHaveClass(/italic/);
    await expectOtherUnchanged();

    // One ⌘Z: the size goes and the hand edit is back.
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(read, { timeout: 20_000 }).toBe(edited);
    await expect(button()).toHaveClass(/italic/, { timeout: 30_000 });
    await expect(button()).toHaveClass(/h-10/);
    await expect(button()).not.toHaveClass(/h-12/);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(read, { timeout: 20_000 }).toMatch(/size="l"/);
    await expect(button()).toHaveClass(/h-12/, { timeout: 30_000 });
    await expect(button()).not.toHaveClass(/italic/);

    // Reopen and export carry the pick.
    await app.close(); app = null;
    ({ app, page } = await launch(env)); page = await reopenedProject(app, page, editorUrl, 'Variants V1'); frame = preview(page);
    await expect(button()).toHaveClass(/h-12/, { timeout: BOOT });
    await expectOtherUnchanged();
    const zip = await exportZip(page, temp, info, 'variants.zip');
    const exportedPage = await Object.values(zip.files).find(f => f.name.endsWith('src/pages/index.astro')).async('string');
    expect(exportedPage).toMatch(/<Button[^>]*size="l"/);
    expect(exportedPage).toContain('<Button label="Other button" />');
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});
