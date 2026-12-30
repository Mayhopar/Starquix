// Instance overrides live in files (app/src/utils/propOverrides.ts) — "like Figma":
// an edit to a component on ONE page survives close/reopen and export → import,
// keeps its Reset, and never reaches the component's other placements.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT, preview, importProjectFixture, reopenedProject, fail, select, logs, launch, setupEnv, fixture, exportZip } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')); });

const CARD = '---\n---\n<div class="rounded p-4">\n  <h2 class="text-xl">Card title</h2>\n  <p class:list={["text-sm", "card-note"]}>Tom &amp; Jerry</p>\n</div>\n';
async function cardFixture(dir) {
  await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
  await fs.mkdir(path.join(dir, 'src/components'), { recursive: true });
  await fs.writeFile(path.join(dir, 'src/components/Card.astro'), CARD);
  for (const page of ['src/pages/index.astro', 'src/pages/nested/about.astro']) {
    const file = path.join(dir, page);
    const depth = page.split('/').length - 2;
    let src = await fs.readFile(file, 'utf8');
    src = src.replace(/^---\n/, `---\nimport Card from '${'../'.repeat(depth)}components/Card.astro';\n`);
    src = src.replace(/(<main[^>]*>)/, '$1\n    <Card />');
    await fs.writeFile(file, src);
  }
}

// The `*` rides the selected element; Push/Reset live on the instance root (the Card row).
async function componentOptions(page) {
  await expect(page.getByText('H2*', { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByText('Card', { exact: true }).click();
  await page.getByTitle('Component options', { exact: true }).click();
  return page.getByRole('menuitem', { name: 'Reset all changes' });
}

test('O1: class + text override on one page → files; survives reopen and export → import; Reset drops it', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-overrides-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture'); await cardFixture(dir);
    const env = setupEnv(temp);
    let page; ({ app, page } = await launch(env));
    const imported = await importProjectFixture(page, 'Overrides O1', dir); page = imported.page; const id = imported.id; const editorUrl = page.url();
    const files = path.join(temp, 'projects', id);
    const read = f => fs.readFile(path.join(files, f), 'utf8');
    let frame = preview(page);
    const title = () => frame.getByRole('heading', { name: /Card title|Override title/ });
    await expect(title()).toBeVisible({ timeout: BOOT });

    // Class override on the home page.
    await select(page, title());
    await page.getByTitle('Align center', { exact: true }).click();
    await expect.poll(() => read('src/pages/index.astro'), { timeout: 20_000 }).toMatch(/<Card h2Class="[^"]*text-center[^"]*" \/>/);
    expect(await read('src/components/Card.astro')).toContain('<h2 class={Astro.props.h2Class ?? "text-xl"}>');
    expect(await read('src/pages/nested/about.astro')).not.toContain('h2Class');

    // The class write can replace the preview node; select the painted heading again.
    await expect(title()).toHaveClass(/text-center/, { timeout: 30_000 });
    await select(page, title());
    // Text override.
    await page.keyboard.press('Enter');
    const editable = frame.locator('[contenteditable="plaintext-only"]');
    await expect(editable).toBeVisible();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Override title');
    await page.keyboard.press('Escape');
    await expect.poll(() => read('src/pages/index.astro'), { timeout: 20_000 }).toMatch(/h2Text="Override title"/);
    expect(await read('src/components/Card.astro')).toContain('{Astro.props.h2Text ?? "Card title"}');

    // Export carries it.
    const zip = await exportZip(page, temp, info, 'overrides.zip');
    const zipped = name => Object.values(zip.files).find(f => f.name.endsWith(name)).async('string');
    expect(await zipped('src/pages/index.astro')).toMatch(/h2Text="Override title"/);
    expect(await zipped('src/components/Card.astro')).toContain('Astro.props.h2Class ?? "text-xl"');

    // Close + reopen: the override is still an override (Reset reachable).
    await app.close(); app = null;
    ({ app, page } = await launch(env));
    page = await reopenedProject(app, page, editorUrl, 'Overrides O1');
    frame = preview(page);
    await expect(frame.getByRole('heading', { name: 'Override title' })).toBeVisible({ timeout: BOOT });
    await select(page, title());
    await expect(await componentOptions(page)).toBeEnabled();
    await page.keyboard.press('Escape');
    await app.close(); app = null;

    // Fresh machine: import the export. The override comes back from the files alone.
    const unzipped = path.join(temp, 'unzipped');
    for (const f of Object.values(zip.files)) {
      if (f.dir) continue;
      const out = path.join(unzipped, f.name);
      await fs.mkdir(path.dirname(out), { recursive: true });
      await fs.writeFile(out, await f.async('nodebuffer'));
    }
    const env2 = setupEnv(path.join(temp, 'second')); await fs.mkdir(path.join(temp, 'second'), { recursive: true });
    ({ app, page } = await launch(env2));
    const importedAgain = await importProjectFixture(page, 'Overrides O1 import', unzipped); page = importedAgain.page; const id2 = importedAgain.id;
    const read2 = f => fs.readFile(path.join(temp, 'second', 'projects', id2, f), 'utf8');
    frame = preview(page);
    await expect(frame.getByRole('heading', { name: 'Override title' })).toBeVisible({ timeout: BOOT });
    await select(page, title());
    const reset = await componentOptions(page);
    await expect(reset).toBeEnabled();
    await reset.click(); // acts at once (no confirm; ⌘Z brings it back)
    await expect.poll(() => read2('src/pages/index.astro'), { timeout: 20_000 }).not.toMatch(/h2Class|h2Text/);
    await expect(frame.getByRole('heading', { name: 'Card title' })).toBeVisible({ timeout: 30_000 });
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('O2: Push bakes the override into the component fallback and drops the page prop', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-overrides-push-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture'); await cardFixture(dir);
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Overrides O2', dir); page = imported.page; const id = imported.id;
    const read = f => fs.readFile(path.join(temp, 'projects', id, f), 'utf8');
    const frame = preview(page);
    const title = frame.getByRole('heading', { name: 'Card title' });
    await expect(title).toBeVisible({ timeout: BOOT });
    await select(page, title);
    await page.getByTitle('Align right', { exact: true }).click();
    await expect.poll(() => read('src/pages/index.astro'), { timeout: 20_000 }).toMatch(/h2Class="[^"]*text-right/);
    await page.getByText('Card', { exact: true }).click();
    await page.getByTitle('Component options', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Push changes to main component' }).click(); // acts at once (no confirm)
    await expect.poll(() => read('src/components/Card.astro'), { timeout: 20_000 }).toMatch(/Astro\.props\.h2Class \?\? "[^"]*text-right/);
    await expect.poll(() => read('src/pages/index.astro'), { timeout: 20_000 }).not.toContain('h2Class');
    expect(await read('src/pages/nested/about.astro')).not.toContain('h2Class');
    await expect(title).toHaveClass(/text-right/, { timeout: 30_000 });
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('O3: class:list + entity text override → files; reopen keeps the override', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-overrides-list-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture'); await cardFixture(dir);
    const env = setupEnv(temp);
    let page; ({ app, page } = await launch(env));
    const imported = await importProjectFixture(page, 'Overrides O3', dir); page = imported.page; const id = imported.id; const editorUrl = page.url();
    const read = f => fs.readFile(path.join(temp, 'projects', id, f), 'utf8');
    let frame = preview(page);
    const note = () => frame.getByText(/Tom & Jerry|Cat and mouse/);
    await expect(note()).toBeVisible({ timeout: BOOT });
    await select(page, note());
    await page.getByTitle('Align center', { exact: true }).click();
    await expect.poll(() => read('src/pages/index.astro'), { timeout: 20_000 }).toMatch(/pClass="[^"]*text-center[^"]*"/);
    expect(await read('src/components/Card.astro')).toContain('class:list={Astro.props.pClass ?? (["text-sm", "card-note"])}');
    await expect(note()).toHaveClass(/text-center/, { timeout: 30_000 });
    await select(page, note());
    await page.keyboard.press('Enter');
    await expect(frame.locator('[contenteditable="plaintext-only"]')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Cat and mouse');
    await page.keyboard.press('Escape');
    await expect.poll(() => read('src/pages/index.astro'), { timeout: 20_000 }).toMatch(/pText="Cat and mouse"/);
    expect(await read('src/components/Card.astro')).toContain('{Astro.props.pText ?? "Tom & Jerry"}');
    expect(await read('src/pages/nested/about.astro')).not.toMatch(/pClass|pText/);
    await app.close(); app = null;
    ({ app, page } = await launch(env));
    page = await reopenedProject(app, page, editorUrl, 'Overrides O3');
    frame = preview(page);
    await expect(frame.getByText('Cat and mouse')).toBeVisible({ timeout: BOOT });
    await select(page, note());
    await expect(page.getByText('P*', { exact: true })).toBeVisible({ timeout: 30_000 });
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

/** Ready for shortcuts, with every toast it shows kept in `window.__toasts`. Again after a reload. */
async function prepare(page) {
  // A hidden window never has focus; the editor's shortcuts listen on a focused document.
  await (await page.context().newCDPSession(page)).send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.evaluate(() => {
    window.__toasts = [];
    new MutationObserver(() => document.querySelectorAll('[role="status"]').forEach(n => {
      const t = n.textContent?.trim(); if (t && !window.__toasts.includes(t)) window.__toasts.push(t);
    })).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
}
/** The page is whole, and no toast since `prepare` says something went wrong. */
async function noTrouble(page) {
  await expect(page.getByText('Page has an error')).toHaveCount(0);
  const toasts = await page.evaluate(() => window.__toasts);
  logs.push('[toasts] ' + JSON.stringify(toasts));
  expect(toasts.filter(t => /not saved|couldn't|could not|error|failed|changed before|can't/i.test(t))).toEqual([]);
}
/** Selects a layer and waits until the panel shows it (a changed one wears a `*`). */
async function pickLayer(page, layer, name) {
  await select(page, layer);
  await expect(page.getByTestId('design-bar').getByText(name, { exact: true })).toBeVisible({ timeout: 30_000 });
}

const RESET_CARD = `---
interface Props { label?: string }
const { label = 'New' } = Astro.props;
---
<div class="card rounded p-4">
  <h2 class="text-xl text-blue-500">Card title</h2>
  <img src="/original.png" alt="Card picture" class="h-24 w-24" />
  <p>{label}</p>
</div>
`;

test('RES1: Reset text leaves colour and image, Reset all changes takes the rest, ⌘Z brings each back; the other page never changes', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-overrides-reset-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture'); await cardFixture(dir);
    await fs.writeFile(path.join(dir, 'src/components/Card.astro'), RESET_CARD);
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Overrides RES1', dir); page = imported.page; const id = imported.id;
    await prepare(page);
    const read = f => fs.readFile(path.join(temp, 'projects', id, f), 'utf8');
    const home = () => read('src/pages/index.astro'), other = () => read('src/pages/nested/about.astro');
    /** The names the component's tag on the home page passes, in the order of the alphabet. */
    const passed = async () => [...(await home()).match(/<Card\b([^>]*)\/>/)[1].matchAll(/([\w-]+)=/g)].map(m => m[1]).sort();
    const frame = preview(page);
    const title = frame.locator('.card h2'), image = frame.locator('.card img');
    const [blue, red] = ['rgb(59, 130, 246)', 'rgb(239, 68, 68)'];
    const shows = async (text, colour, src) => {
      await expect(title).toHaveText(text, { timeout: 30_000 });
      await expect(title).toHaveCSS('color', colour, { timeout: 30_000 });
      await expect(image).toHaveAttribute('src', src, { timeout: 30_000 });
      await expect.poll(() => image.evaluate(img => img.naturalWidth), { timeout: 30_000 }).toBeGreaterThan(0); // it is drawn
    };
    const pick = (layer, name) => pickLayer(page, layer, name);
    await expect(title).toBeVisible({ timeout: BOOT });
    await shows('Card title', blue, '/original.png');
    const untouched = await home(), otherPage = await other();

    // Text.
    await pick(title, 'H2');
    await page.keyboard.press('Enter');
    await expect(frame.locator('[contenteditable="plaintext-only"]')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Own title');
    await page.keyboard.press('Escape');
    await expect.poll(passed, { timeout: 30_000 }).toEqual(['h2Text']);
    await shows('Own title', blue, '/original.png');
    expect(await other()).toBe(otherPage);

    // Colour.
    await pick(title, 'H2*');
    await page.getByRole('tab', { name: 'Classes', exact: true }).click();
    const classes = page.getByPlaceholder('Enter Tailwind classes...');
    await expect(classes).toHaveValue(/text-blue-500/);
    await classes.fill((await classes.inputValue()).replace('text-blue-500', 'text-red-500'));
    await page.getByTestId('design-bar').getByRole('button', { name: 'Apply', exact: true }).click();
    await expect.poll(passed, { timeout: 30_000 }).toEqual(['h2Class', 'h2Text']);
    await shows('Own title', red, '/original.png');
    expect(await other()).toBe(otherPage);
    await page.getByRole('tab', { name: 'Design', exact: true }).click();

    // Image.
    await pick(image, 'Img');
    await page.getByRole('button', { name: 'Open image properties', exact: true }).click();
    await page.locator('[data-open-menu] input[type="file"]').first().setInputFiles(path.join(dir, 'public/replacement.png'));
    await expect.poll(passed, { timeout: 30_000 }).toEqual(['h2Class', 'h2Text', 'imgSrc']);
    const replaced = (await home()).match(/imgSrc="([^"]+)"/)[1];
    expect(replaced).toContain('replacement');
    await shows('Own title', red, replaced);
    expect(await other()).toBe(otherPage);
    await page.keyboard.press('Escape');
    const allChanged = await home();

    // The layer beside the title is unchanged: nothing to reset on it.
    const options = page.getByTitle('Layer options', { exact: true });
    await pick(frame.locator('.card p'), 'P');
    await page.waitForTimeout(1500); // what a layer can reset is looked up after the selection: a late menu must not slip by
    await expect(options).toHaveCount(0);

    // Reset text: the title's own ⋮. Colour and image stay.
    await pick(title, 'H2*');
    await options.click();
    await expect(page.getByRole('menuitem')).toHaveText(['Reset text', 'Reset style']);
    await page.getByRole('menuitem', { name: 'Reset text' }).click();
    await expect.poll(passed, { timeout: 30_000 }).toEqual(['h2Class', 'imgSrc']);
    await shows('Card title', red, replaced);
    const textReset = await home();
    expect(await other()).toBe(otherPage);

    // Reset all changes: the card's ⋮.
    await page.getByTestId('layer-item').getByText('Card', { exact: true }).click();
    await page.getByTitle('Component options', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Reset all changes' }).click();
    await expect.poll(home, { timeout: 30_000 }).toBe(untouched);
    await shows('Card title', blue, '/original.png');
    expect(await other()).toBe(otherPage);

    // One ⌘Z for colour and image together, one for the text.
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(home, { timeout: 30_000 }).toBe(textReset);
    await shows('Card title', red, replaced);
    expect(await other()).toBe(otherPage);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(home, { timeout: 30_000 }).toBe(allChanged);
    await shows('Own title', red, replaced);
    expect(await other()).toBe(otherPage);

    await noTrouble(page);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

const SHOP = `---
interface Props { label?: string; note?: string; size?: 'S' | 'M' | 'L' }
const { label = 'Buy', size = 'S' } = Astro.props;
---
<div class="shop rounded p-4" data-size={size}>
  <button class="h-10 w-24">{label}</button>
  <p>{Astro.props.note ?? "Ships today"}</p>
</div>
`;

test('RES2: a cleared text option stays empty, ↺ brings each default back for good, the picked size stays', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-overrides-option-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture'); await cardFixture(dir);
    await fs.writeFile(path.join(dir, 'src/components/Card.astro'), SHOP);
    const index = path.join(dir, 'src/pages/index.astro');
    await fs.writeFile(index, (await fs.readFile(index, 'utf8')).replace('<Card />', '<Card note="Own note" />'));
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Overrides RES2', dir); page = imported.page; const id = imported.id;
    await prepare(page);
    /** What the tag passes, sorted: the order on the tag is of no interest. */
    const passed = async () => (await fs.readFile(path.join(temp, 'projects', id, 'src/pages/index.astro'), 'utf8'))
      .match(/<Card\b(.*?)\/>/s)[1].match(/[\w-]+=(?:"[^"]*"|\{[^}]*\})/g)?.sort() ?? [];
    const frame = preview(page);
    const shows = async (label, note, size) => {
      await expect(frame.locator('.shop button')).toHaveText(label, { timeout: BOOT });
      await expect(frame.locator('.shop p')).toHaveText(note, { timeout: 30_000 });
      await expect(frame.locator('.shop')).toHaveAttribute('data-size', size, { timeout: 30_000 });
    };
    const settings = page.getByTestId('instance-settings');
    const field = name => settings.getByLabel(name, { exact: true });
    const reset = name => settings.getByRole('button', { name: `Reset ${name}`, exact: true });
    const open = async () => {
      await select(page, frame.locator('.shop p'));
      await expect(settings).toBeVisible({ timeout: 30_000 });
    };
    const reload = async () => { await noTrouble(page); await page.reload(); await prepare(page); };
    await shows('Buy', 'Own note', 'S');

    // Only what is changed has a ↺.
    await open();
    await expect(reset('Note')).toBeVisible();
    await expect(settings.getByRole('button', { name: /^Reset / })).toHaveCount(1);
    await settings.getByRole('button', { name: 'L', exact: true }).click();
    await expect.poll(passed, { timeout: 30_000 }).toEqual(['note="Own note"', 'size="L"']);
    await shows('Buy', 'Own note', 'L');

    // Cleared is empty, not the default.
    await expect(field('Label')).toHaveValue('Buy');
    await field('Label').fill('');
    await field('Label').blur();
    await expect.poll(passed, { timeout: 30_000 }).toEqual(['label={""}', 'note="Own note"', 'size="L"']);
    await shows('', 'Own note', 'L');
    await reload();
    await shows('', 'Own note', 'L');
    expect(await passed()).toEqual(['label={""}', 'note="Own note"', 'size="L"']);

    // The default of an option the layer reads itself.
    await open();
    await expect(field('Label')).toHaveValue('');
    await reset('Note').click();
    await expect.poll(passed, { timeout: 30_000 }).toEqual(['label={""}', 'size="L"']);
    await shows('', 'Ships today', 'L');
    await expect(reset('Note')).toHaveCount(0);

    // This one draws the page anew: the old note must not come back with it.
    await reset('Label').click();
    await expect.poll(passed, { timeout: 30_000 }).toEqual(['size="L"']);
    await shows('Buy', 'Ships today', 'L');
    await expect(field('Label')).toHaveValue('Buy');
    await expect(settings.getByRole('button', { name: /^Reset / })).toHaveAccessibleName('Reset Size');

    await reload();
    await shows('Buy', 'Ships today', 'L');
    await open(); // the page has been read by now
    await expect(field('Note')).toHaveValue('Ships today');
    await shows('Buy', 'Ships today', 'L');
    expect(await passed()).toEqual(['size="L"']);
    await noTrouble(page);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

const ROW = `---
---
<div class="row rounded p-4">
  <h3 class={Astro.props.h3Class ?? "text-xl text-blue-500"}>{Astro.props.h3Text ?? "Row title"}</h3>
</div>
`;

test('RES3: in a list a reset takes the change back on every copy, and it stays away', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-overrides-list-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture'); await cardFixture(dir);
    await fs.writeFile(path.join(dir, 'src/components/Card.astro'), ROW);
    const index = path.join(dir, 'src/pages/index.astro');
    await fs.writeFile(index, (await fs.readFile(index, 'utf8'))
      .replace('<Card />', '{[1, 2, 3].map(() => <Card h3Class="text-xl text-red-500" h3Text="Own title" />)}'));
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Overrides RES3', dir); page = imported.page; const id = imported.id;
    await prepare(page);
    const tag = async () => (await fs.readFile(path.join(temp, 'projects', id, 'src/pages/index.astro'), 'utf8')).match(/\{\[1, 2, 3\].*/)[0];
    const frame = preview(page);
    const titles = frame.locator('.row h3');
    const [blue, red] = ['rgb(59, 130, 246)', 'rgb(239, 68, 68)'];
    const shows = async (text, colour) => {
      await expect(titles).toHaveText([text, text, text], { timeout: BOOT });
      for (const i of [0, 1, 2]) await expect(titles.nth(i)).toHaveCSS('color', colour, { timeout: 30_000 });
    };
    const reload = async () => { await noTrouble(page); await page.reload(); await prepare(page); };
    await shows('Own title', red);

    // Reset text, by a right-click on the second copy.
    await pickLayer(page, titles.nth(1), 'H3*');
    await titles.nth(1).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Reset style', exact: true })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('menuitem', { name: 'Reset text', exact: true }).click();
    const styled = '{[1, 2, 3].map(() => <Card h3Class="text-xl text-red-500" />)}';
    await expect.poll(tag, { timeout: 30_000 }).toBe(styled);
    await shows('Row title', red);
    await reload();
    await shows('Row title', red);

    // Reset all changes, by the second copy's own ⋮.
    await pickLayer(page, titles.nth(1), 'H3*'); // opens the list of layers down to it
    expect(await tag()).toBe(styled);
    await page.getByTestId('layer-item').getByText('Card', { exact: true }).nth(1).click();
    await page.getByTitle('Component options', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Reset all changes', exact: true }).click();
    await expect.poll(tag, { timeout: 30_000 }).toBe('{[1, 2, 3].map(() => <Card />)}');
    await shows('Row title', blue);
    await reload();
    await shows('Row title', blue);
    await pickLayer(page, titles.nth(1), 'H3'); // the page has been read by now, and nothing is changed
    await shows('Row title', blue);
    expect(await tag()).toBe('{[1, 2, 3].map(() => <Card />)}');
    await noTrouble(page);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

const NOTE_CARD = `---
---
<div class="note rounded p-4">
  <h2 class="text-xl">Card title</h2>
  <p class="text-sm">A note</p>
</div>
`;
/** Types a new text over a layer's, as a double-click and typing do. */
async function retype(page, frame, layer, name, text) {
  await pickLayer(page, layer, name);
  await page.keyboard.press('Enter');
  await expect(frame.locator('[contenteditable="plaintext-only"]')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
}
const caretAway = page => page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });

test('KEEP1: a changed text stays on its own layer when the component is deleted, restored, and both are undone', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-overrides-keep-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture'); await cardFixture(dir);
    await fs.writeFile(path.join(dir, 'src/components/Card.astro'), NOTE_CARD);
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Overrides KEEP1', dir); page = imported.page; const id = imported.id;
    await prepare(page);
    const read = f => fs.readFile(path.join(temp, 'projects', id, f), 'utf8');
    const home = () => read('src/pages/index.astro'), card = () => read('src/components/Card.astro');
    const frame = preview(page);
    const title = frame.locator('.note h2'), note = frame.locator('.note p');
    await expect(note).toHaveText('A note', { timeout: BOOT });
    await retype(page, frame, note, 'P', 'Mine');
    await expect.poll(home, { timeout: 30_000 }).toContain('<Card pText="Mine" />');
    await expect(note).toHaveText('Mine', { timeout: 30_000 });
    await pickLayer(page, note, 'P*'); // the page has been read with the change
    const [changedPage, changedCard] = [await home(), await card()];

    /** The instance, now and after the canvas has read the page again. */
    const unchanged = async step => {
      for (const wait of [0, 3000]) {
        await page.waitForTimeout(wait);
        await expect(note, step).toHaveText('Mine', { timeout: BOOT });
        await expect(title, step).toHaveText('Card title');
        expect(await home(), step).toBe(changedPage);
      }
      await noTrouble(page);
    };
    const row = page.locator('input[readonly][value="Card"]');
    const tab = name => page.getByRole('tab', { name, exact: true }).click();
    await tab('Assets');
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await expect.poll(card, { timeout: 30_000 }).toContain('// @sq-deleted');
    await tab('File');
    await unchanged('deleted');

    await pickLayer(page, note, 'P*');
    await page.getByTestId('layer-item').getByText('Card', { exact: true }).click();
    await page.getByTitle('Restore component', { exact: true }).click();
    await expect.poll(card, { timeout: 30_000 }).toBe(changedCard);
    await unchanged('restored');

    await caretAway(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(card, { timeout: 30_000 }).toContain('// @sq-deleted');
    await unchanged('restore undone');
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(card, { timeout: 30_000 }).toBe(changedCard);
    await unchanged('delete undone');

    await page.reload(); await prepare(page);
    await unchanged('reloaded');
    await pickLayer(page, title, 'H2');
    await pickLayer(page, note, 'P*');
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

test('KEEP2: detaching the first of three cards leaves each of the others its own title', async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-overrides-copies-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture'); await cardFixture(dir);
    await fs.writeFile(path.join(dir, 'src/components/Card.astro'), NOTE_CARD);
    const index = path.join(dir, 'src/pages/index.astro');
    await fs.writeFile(index, (await fs.readFile(index, 'utf8')).replace('<Card />', '<Card />\n    <Card />\n    <Card />'));
    const env = setupEnv(temp);
    let page; ({ app, page } = await launch(env));
    const imported = await importProjectFixture(page, 'Overrides KEEP2', dir); page = imported.page; const id = imported.id; const editorUrl = page.url();
    await prepare(page);
    const home = () => fs.readFile(path.join(temp, 'projects', id, 'src/pages/index.astro'), 'utf8');
    let frame = preview(page), titles = frame.locator('.note h2');
    await expect(titles).toHaveText(['Card title', 'Card title', 'Card title'], { timeout: BOOT });
    const tag = text => `<Card h2Text="${text}" />`;
    for (const [i, text] of ['One', 'Two', 'Three'].entries()) {
      await retype(page, frame, titles.nth(i), 'H2', text);
      await expect.poll(home, { timeout: 30_000 }).toContain(tag(text));
      await expect(titles.nth(i)).toHaveText(text, { timeout: 30_000 });
      await pickLayer(page, titles.nth(i), 'H2*');
      await page.waitForTimeout(1500); // the canvas has caught up with it
    }
    const three = await home();
    expect(three).toContain(['One', 'Two', 'Three'].map(tag).join('\n    '));

    /** All three titles, now and after the canvas has read the page again. */
    const inOrder = async (step, file) => {
      for (const wait of [0, 3000]) {
        await page.waitForTimeout(wait);
        await expect(titles, step).toHaveText(['One', 'Two', 'Three'], { timeout: BOOT });
        expect(await home(), step).toBe(file);
      }
      await noTrouble(page);
    };
    await page.getByTestId('layer-item').getByText('Card', { exact: true }).first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Detach instance' }).click();
    await expect.poll(async () => (await home()).match(/<Card /g)?.length, { timeout: 30_000 }).toBe(2);
    const detached = await home();
    expect(detached).toContain('<h2 class="text-xl">One</h2>');
    expect(detached).toContain([tag('Two'), tag('Three')].join('\n    '));
    await inOrder('detached', detached);

    await caretAway(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(home, { timeout: 30_000 }).toBe(three);
    await inOrder('undone', three);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(home, { timeout: 30_000 }).toBe(detached);
    await inOrder('redone', detached);

    await app.close(); app = null;
    ({ app, page } = await launch(env));
    page = await reopenedProject(app, page, editorUrl, 'Overrides KEEP2');
    await prepare(page);
    frame = preview(page); titles = frame.locator('.note h2');
    await inOrder('reopened', detached);
    await pickLayer(page, titles.nth(2), 'H2*');
    expect(await home()).toBe(detached);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});
