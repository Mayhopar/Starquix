// Create component, as in Figma: any layer becomes a component where it stands (button, right-click, ⌥⌘K), copies of
// it are instances, one undo takes it back. Each test also does what a curious user does: mash keys, nest, undo it all.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT, preview, importProjectFixture, reopenedProject, fail, select, logs, launch, setupEnv, fixture } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')); });

const mac = process.platform === 'darwin';
const CREATE = mac ? 'Meta+Alt+k' : 'Control+Alt+k';
const DETACH = mac ? 'Meta+Alt+b' : 'Control+Alt+b';
const LAB = `---
import Icon from '../components/Icon.astro';
// @sq-page-name Lab
---
<div class="relative w-full min-h-screen">
  <div id="frame" class="w-[300px] h-[120px] bg-red-200 absolute left-[80px] top-[60px]">
    <Icon />
    <p id="inner" class="absolute left-[60px] top-[40px]">Inner text</p>
  </div>
  <p id="one" class="w-[120px] bg-blue-100 absolute left-[80px] top-[260px]">One</p>
  <p id="two" class="absolute left-[300px] top-[320px]">Two</p>
  <a id="three" class="absolute left-[80px] top-[420px]">Three</a>
</div>
`;
const SITE = `---
import Layout from '../layouts/Layout.astro';
const posts = [{ title: 'First post' }, { title: 'Second post' }];
---
<Layout title="Release home">
  <main class="mx-auto max-w-3xl p-8">
    <h1 class="text-4xl font-semibold">Release fixture</h1>
    <ul>
      {posts.map((post) => (
        <li class="post py-2">{post.title}</li>
      ))}
    </ul>
    <p class="mt-4 text-lg">First editable paragraph</p>
  </main>
</Layout>
<style>
  .post { color: rgb(200, 0, 0); }
</style>
`;

/** What a layer is and how it shows, without the marks the editor and Astro put on it. `data-key` is the canvas's own:
 *  the file and line the layer comes from, which a detach changes. */
const look = locator => locator.evaluate(root => {
  const copy = root.cloneNode(true);
  for (const el of [copy, ...copy.querySelectorAll('*')])
    for (const name of el.getAttributeNames()) if (/^data-(?:key$|sq-|astro-cid-)/.test(name)) el.removeAttribute(name);
  return {
    html: copy.outerHTML,
    styles: [root, ...root.querySelectorAll('*')].map(el => {
      const css = getComputedStyle(el);
      return Object.fromEntries(['color', 'background-color', 'font-size', 'padding', 'width', 'height'].map(name => [name, css.getPropertyValue(name)]));
    }),
  };
});

/** Ready for shortcuts, with every toast it shows kept in `window.__toasts`. */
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

async function open(temp, name, lab, site, files) {
  const dir = path.join(temp, 'fixture');
  await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
  for (const [file, source] of [['src/components/Icon.astro', '<svg class="h-6 w-6" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /></svg>\n'],
    ['src/component-pages/Lab.astro', lab], ['src/pages/index.astro', site], ...Object.entries(files)]) {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(path.join(dir, file), source);
  }
  const launched = await launch(setupEnv(temp));
  const { page, id } = await importProjectFixture(launched.page, name, dir);
  await prepare(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  const frame = preview(page);
  await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
  await page.waitForTimeout(3000);
  const project = path.join(temp, 'projects', id);
  const read = file => fs.readFile(path.join(project, file), 'utf8').catch(() => null);
  const s = {
    app: launched.app, home: launched.page, name, page, frame, read,
    write: (file, source) => fs.writeFile(path.join(project, file), source),
    lab: () => read('src/component-pages/Lab.astro'),
    site: () => read('src/pages/index.astro'),
    component: n => read(`src/components/${n}.astro`),
    components: async () => (await fs.readdir(path.join(project, 'src/components'))).filter(f => f.endsWith('.astro')).sort(),
    rows: () => page.getByTestId('layer-item').allInnerTexts(),
    row: name => page.getByTestId('layer-item').filter({ has: page.getByText(name, { exact: true }) }),
    selected: () => page.locator('[data-testid="layer-item"].bg-bg-selected').allInnerTexts(),
    blur: () => page.evaluate(() => document.activeElement?.blur?.()),
    async pick(target) { await select(page, target); await page.waitForTimeout(500); await s.blur(); },
    /** Toasts that say something went wrong. */
    trouble: (on = page) => on.evaluate(() => window.__toasts.filter(t => /not saved|couldn't|could not|error|failed|changed before|can't/i.test(t))),
    async openLab() {
      await page.getByRole('tab', { name: 'Assets', exact: true }).click();
      await page.locator('input[value="Lab"]').click();
      await expect(frame.locator('#one').first()).toBeVisible({ timeout: BOOT });
      await page.waitForTimeout(2000);
    },
    async openSite() {
      await page.getByRole('tab', { name: 'File', exact: true }).click();
      await page.getByTestId('page-item').first().click();
      await expect(frame.getByText('Release fixture')).toBeVisible({ timeout: BOOT });
      await page.waitForTimeout(2000);
    },
  };
  return s;
}

function scenario(title, run, lab = LAB, site = SITE, files = {}) {
  test(title, async ({}, info) => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-create-component-'));
    let app, s;
    try { s = await open(temp, title.split(':')[0], lab, site, files); app = s.app; await run(s, info); }
    catch (error) {
      await s?.page.screenshot({ path: info.outputPath('editor.png') }).catch(() => {});
      logs.push('[toasts] ' + JSON.stringify(await s?.page.evaluate(() => window.__toasts).catch(() => null)));
      logs.push('[lab] ' + await s?.lab(), '[site] ' + await s?.site(), '[rows] ' + JSON.stringify(await s?.rows().catch(() => null)));
      await fail(app, temp, info, error);
    }
    finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
  });
}

scenario('CC1: ⌥⌘K mashed makes one component, one row, still selected; never a duplicated layer', async (s) => {
  const { page, frame } = s;
  await s.openLab();
  await s.pick(frame.locator('#one'));
  const at = await frame.locator('#one').boundingBox();
  // Every state the Layers list goes through while the layer turns into a component.
  await page.evaluate(() => {
    window.__rows = [];
    const read = () => [...document.querySelectorAll('[data-testid="layer-item"]')].map(r => r.textContent.trim()).join('|');
    const tick = () => { const now = read(); if (now !== window.__rows.at(-1)) window.__rows.push(now); window.__raf = requestAnimationFrame(tick); };
    tick();
  });
  for (let i = 0; i < 5; i++) await page.keyboard.press(CREATE);
  await expect.poll(s.lab, { timeout: 30_000 }).toContain('  <P class="absolute left-[80px] top-[260px]" />\n');
  await expect.poll(s.rows, { timeout: 30_000 }).toEqual(['div', 'P', 'p', 'a']);
  await page.waitForTimeout(2500);
  const seen = await page.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__rows; });
  expect(seen.filter(rows => rows.split('|').length !== 4), 'the list never shows a layer twice, nor loses one').toEqual([]);
  expect(await s.selected()).toEqual(['P']);
  await expect(page.getByTestId('design-bar-heading')).toHaveText('P');
  await expect(page.locator('input[readonly][value="P"]')).toHaveCount(0); // its layer row is its one row
  expect(await s.components()).toEqual(['Icon.astro', 'P.astro']);
  const after = await frame.locator('#one').boundingBox();
  expect(Math.abs(after.x - at.x) + Math.abs(after.y - at.y)).toBeLessThanOrEqual(1);
  expect(await s.trouble()).toEqual([]);

  // Closed, the page lists it.
  await page.getByRole('tab', { name: 'File', exact: true }).click();
  await page.getByTestId('page-item').first().click();
  await page.getByRole('tab', { name: 'Assets', exact: true }).click();
  await expect(page.locator('input[readonly][value="P"]')).toHaveCount(1, { timeout: 30_000 });
});

scenario('CC2: ⌘D and ⌘C ⌘V make instances that follow the main', async (s) => {
  const { page, frame } = s;
  await s.openLab();
  await s.pick(frame.locator('#one'));
  await page.keyboard.press(CREATE);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+d'); // at once, before the canvas refreshed
  await expect.poll(async () => (await s.lab()).match(/<P /g)?.length, { timeout: 30_000 }).toBe(4);
  await expect(frame.getByText('One', { exact: true })).toHaveCount(4, { timeout: 30_000 });
  const lefts = (await frame.getByText('One', { exact: true }).evaluateAll(els => els.map(e => e.getBoundingClientRect().left))).sort((a, b) => a - b);
  for (let i = 1; i < 4; i++) expect(lefts[i] - lefts[i - 1], 'no copy hides another').toBeGreaterThan(100);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']); // the last copy, never nothing
  await page.waitForTimeout(1500);
  expect(await s.selected()).toEqual(['P']);
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v'); // at once: the paste waits for the copy
  await expect(frame.getByText('One', { exact: true })).toHaveCount(5, { timeout: 30_000 });
  expect(await s.lab()).not.toMatch(/>One</);

  // The main's text changes in every instance.
  await expect(async () => {
    await select(page, frame.getByText('One', { exact: true }).first());
    await page.waitForTimeout(500);
    await page.keyboard.press('Enter');
    await expect(frame.locator('[contenteditable="plaintext-only"]')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Uno');
  await page.keyboard.press('Escape');
  await expect(frame.getByText('Uno', { exact: true })).toHaveCount(5, { timeout: 30_000 });

  // On a site page it is an instance too, laid out by the page.
  await s.pick(frame.getByText('Uno', { exact: true }).first());
  await page.keyboard.press('ControlOrMeta+c');
  await page.waitForTimeout(400);
  await page.getByRole('tab', { name: 'File', exact: true }).click();
  await page.getByTestId('page-item').first().click();
  await expect(frame.getByText('Release fixture')).toBeVisible({ timeout: BOOT });
  await page.waitForTimeout(2000);
  await s.pick(frame.getByText('First editable paragraph'));
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(s.site, { timeout: 30_000 }).toContain('    <P />\n');
  await expect(frame.getByText('Uno', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(await s.trouble()).toEqual([]);
});

scenario('CC3: components inside components; undo everything, redo everything', async (s, info) => {
  const { page, frame } = s;
  await s.openLab();
  // Two layers together, from the button.
  await s.pick(frame.locator('#two'));
  const three = await frame.locator('#three').boundingBox();
  await page.keyboard.down('ControlOrMeta'); await page.keyboard.down('Shift');
  try { await page.mouse.click(three.x + 5, three.y + 5); } finally { await page.keyboard.up('Shift'); await page.keyboard.up('ControlOrMeta'); }
  await expect(page.getByText('2 elements', { exact: true })).toBeVisible();
  const two = await frame.locator('#two').boundingBox();
  await page.getByTitle('Create component', { exact: true }).click();
  await expect.poll(s.lab, { timeout: 30_000 }).toContain('<Div class="absolute left-[80px] top-[320px]" />');
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['Div']);
  for (const [id, was] of [['#two', two], ['#three', three]]) {
    const now = await frame.locator(id).boundingBox();
    expect(Math.abs(now.x - was.x) + Math.abs(now.y - was.y), `${id} stays where it stood`).toBeLessThanOrEqual(1);
  }

  // A frame that holds a component, from the right-click menu: the page still renders.
  const box = await frame.locator('#frame').boundingBox();
  const edge = [box.x + box.width - 6, box.y + box.height - 6];
  await page.keyboard.down('ControlOrMeta');
  try { await page.mouse.click(...edge); } finally { await page.keyboard.up('ControlOrMeta'); }
  await page.waitForTimeout(500);
  await page.mouse.click(...edge, { button: 'right' });
  await page.getByRole('menuitem', { name: /Create component/ }).click();
  await expect.poll(() => s.component('Div2'), { timeout: 30_000 }).toContain("import Icon from './Icon.astro';");
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['Div2']);
  await expect(frame.locator('svg circle')).toHaveCount(1);

  // A layer inside that component becomes one too.
  await s.pick(frame.locator('#inner'));
  await page.keyboard.press(CREATE);
  await expect.poll(() => s.component('Div2'), { timeout: 30_000 }).toContain('<P class="absolute left-[60px] top-[40px]" />');
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  await expect(frame.getByText('Inner text')).toBeVisible();
  const final = await s.lab();
  await page.screenshot({ path: info.outputPath('nested.png') });

  // It is a component: neither the menu nor the shortcut makes it one again.
  await page.locator('[data-testid="layer-item"].bg-bg-selected').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /Create container/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Create component/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await s.blur();
  await page.keyboard.press(CREATE);

  for (let i = 0; i < 9; i++) await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(s.lab, { timeout: 30_000 }).toBe(LAB);
  await expect.poll(s.components, { timeout: 30_000 }).toEqual(['Icon.astro']);
  for (let i = 0; i < 9; i++) await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(s.lab, { timeout: 30_000 }).toBe(final);
  await expect.poll(s.components, { timeout: 30_000 }).toEqual(['Div.astro', 'Div2.astro', 'Icon.astro', 'P.astro']);
  await expect(frame.getByText('Inner text')).toBeVisible({ timeout: 30_000 });
  expect(await s.trouble()).toEqual([]);
});

scenario('CC4: a site page: a heading, then a loop item with its data and its look', async (s) => {
  const { page, frame } = s;
  await s.pick(frame.getByText('Release fixture'));
  await page.keyboard.press(CREATE);
  await expect.poll(s.site, { timeout: 30_000 }).toContain('    <H1 />\n');
  await expect(frame.getByText('Release fixture')).toHaveCSS('font-weight', '600');
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['H1']);
  // Undo gives the layer back, selected.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(s.site, { timeout: 30_000 }).toBe(SITE);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['h1']);

  await s.pick(frame.getByText('Second post'));
  await page.keyboard.press(CREATE);
  await expect.poll(s.site, { timeout: 30_000 }).toContain('<Li post={post} />');
  await expect(frame.locator('li')).toHaveText(['First post', 'Second post'], { timeout: 30_000 });
  await expect(frame.getByText('First post')).toHaveCSS('color', 'rgb(200, 0, 0)');
  expect(await s.trouble()).toEqual([]);
});

scenario('CC5: ⌘K puts an instance on a free spot, drawing inside a component lands in it, a new colour reaches every copy', async (s, info) => {
  const { page, frame } = s;
  await s.openLab();
  // The frame, with its placed text, becomes a component.
  const box = await frame.locator('#frame').boundingBox();
  await page.keyboard.down('ControlOrMeta');
  try { await page.mouse.click(box.x + box.width - 6, box.y + box.height - 6); } finally { await page.keyboard.up('ControlOrMeta'); }
  await page.waitForTimeout(500);
  await s.blur();
  await page.keyboard.press(CREATE);
  await expect.poll(() => s.component('Div'), { timeout: 30_000 }).toContain("className ?? 'relative'");
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['Div']);

  // ⌘K → Div → Enter: an instance below everything, not on top of anything, and it can be dragged.
  await expect(async () => {
    await s.blur();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 30_000 });
  await page.getByPlaceholder('Search components...').fill('Div');
  const card = page.getByTestId('template-item').filter({ has: page.getByText('Div', { exact: true }) }).first();
  await card.hover();
  await card.getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(async () => (await s.lab()).match(/<Div class="absolute left-\[40px\] top-\[\d+px\]" \/>/)?.length ?? 0, { timeout: 30_000 }).toBe(1);
  await expect(frame.locator('#frame')).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByTestId('design-bar-heading')).toHaveText('Div', { timeout: 30_000 });
  // …where the user can see it: on the artboard, clear of what is there.
  const spots = await frame.locator('body').evaluate(() => [...document.querySelectorAll('#frame, #one, #two, #three')].map(e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
  const added = spots.at(-1), others = spots.slice(0, -1);
  expect(added.top, JSON.stringify(spots)).toBeGreaterThan(Math.max(...others.map(r => r.bottom)));
  expect(added.bottom, JSON.stringify(spots)).toBeLessThan(900);

  // A new colour, set on the main and then on the copy, reaches both — and neither leaves its place.
  const places = () => frame.locator('#frame').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top]; }));
  const placed = await places();
  const recolour = async (n, from, to, css) => {
    await page.keyboard.press('Escape');
    const box = await frame.locator('#frame').nth(n).boundingBox();
    await page.keyboard.down('ControlOrMeta');
    try { await page.mouse.click(box.x + box.width - 6, box.y + box.height - 6); } finally { await page.keyboard.up('ControlOrMeta'); }
    await page.waitForTimeout(500);
    await page.getByRole('tab', { name: 'Classes', exact: true }).click();
    const classes = page.getByPlaceholder('Enter Tailwind classes...');
    await expect(classes).toHaveValue(new RegExp(from));
    await classes.fill((await classes.inputValue()).replace(from, to));
    await page.getByTestId('design-bar').getByRole('button', { name: 'Apply', exact: true }).click();
    await expect.poll(() => s.component('Div'), { timeout: 30_000 }).toContain(to);
    for (const i of [0, 1]) await expect(frame.locator('#frame').nth(i)).toHaveCSS('background-color', css, { timeout: 30_000 });
    await page.waitForTimeout(6000); // the save lands and the canvas checks itself against the file
    expect(await places(), `after ${to}`).toEqual(placed);
    await page.getByRole('tab', { name: 'Design', exact: true }).click();
  };
  await recolour(0, 'bg-red-200', 'bg-green-200', 'rgb(187, 247, 208)');
  await recolour(1, 'bg-green-200', 'bg-blue-200', 'rgb(191, 219, 254)');
  expect(await s.component('Div')).toMatch(/class:list=\{\["w-\[300px\] h-\[120px\] bg-blue-200", className \?\? 'relative'\]\}/);
  const first = await frame.locator('#frame').first().boundingBox();
  await page.keyboard.press('Escape');

  // A text drawn on the main goes into the component, so both copies get it.
  await s.blur();
  await page.keyboard.press('t');
  await page.mouse.move(first.x + first.width * 0.55, first.y + first.height * 0.55); await page.mouse.down();
  await page.mouse.move(first.x + first.width * 0.9, first.y + first.height * 0.85, { steps: 4 }); await page.mouse.up();
  await page.keyboard.press('v');
  await expect.poll(() => s.component('Div'), { timeout: 30_000 }).toContain('Type here');
  await expect(frame.getByText('Type here', { exact: true })).toHaveCount(2, { timeout: 30_000 });
  await page.screenshot({ path: info.outputPath('drawn-inside.png') });
  expect(await s.trouble()).toEqual([]);
});

// The owner's own session (2026-12-26): a colour set on a component with copies took 5 s to reach them, and ⌘Z stopped at it.
scenario('CC6: a colour reaches every copy at once, and ⌘Z goes back past it to the very start', async (s) => {
  const { page, frame } = s;
  await s.openLab();
  await s.pick(frame.locator('#one'));
  await page.keyboard.press(CREATE);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  await expect.poll(() => s.component('P'), { timeout: 30_000 }).not.toBeNull();
  await page.waitForTimeout(1500);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+d');
  await expect(frame.locator('#one')).toHaveCount(4, { timeout: 30_000 });
  await page.waitForTimeout(1500);
  const places = () => frame.locator('#one').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top]; }));
  const placed = await places();

  await s.pick(frame.locator('#one').first());
  await page.getByRole('tab', { name: 'Classes', exact: true }).click();
  const classes = page.getByPlaceholder('Enter Tailwind classes...');
  await expect(classes).toHaveValue(/bg-blue-100/);
  await classes.fill((await classes.inputValue()).replace('bg-blue-100', 'bg-red-500'));
  await page.getByTestId('design-bar').getByRole('button', { name: 'Apply', exact: true }).click();
  for (const i of [0, 1, 2, 3]) await expect(frame.locator('#one').nth(i), `copy ${i} at once`).toHaveCSS('background-color', 'rgb(239, 68, 68)', { timeout: 1000 });
  expect(await places()).toEqual(placed);
  await expect.poll(() => s.component('P'), { timeout: 30_000 }).toContain('bg-red-500');
  await page.waitForTimeout(1500);
  expect(await places()).toEqual(placed);

  // Something after it, as the owner did, then all the way back.
  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  await s.pick(frame.locator('#two'));
  await page.keyboard.press(CREATE);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P2']);
  await s.blur();
  for (let i = 0; i < 12; i++) { await page.keyboard.press('ControlOrMeta+z'); await page.waitForTimeout(150); }
  await expect.poll(s.lab, { timeout: 30_000 }).toBe(LAB);
  await expect.poll(s.components, { timeout: 30_000 }).toEqual(['Icon.astro']);
  await expect(frame.locator('#one')).toHaveCount(1, { timeout: 30_000 });
  await expect(frame.locator('#one')).toHaveCSS('background-color', 'rgb(219, 234, 254)', { timeout: 30_000 });
  for (let i = 0; i < 12; i++) { await page.keyboard.press('ControlOrMeta+Shift+z'); await page.waitForTimeout(150); }
  await expect.poll(async () => [(await s.lab()).match(/<P /g)?.length, await s.components()], { timeout: 30_000 }).toEqual([4, ['Icon.astro', 'P.astro', 'P2.astro']]);
  await expect.poll(() => s.component('P'), { timeout: 30_000 }).toContain('bg-red-500');
  for (const i of [0, 1, 2, 3]) await expect(frame.locator('#one').nth(i)).toHaveCSS('background-color', 'rgb(239, 68, 68)', { timeout: 30_000 });
  expect(await places()).toEqual(placed);
  expect(await s.trouble()).toEqual([]);
});

scenario('CC7: recolouring one copy and then another right away never shows an old colour again', async (s) => {
  const { page, frame } = s;
  await s.openLab();
  await s.pick(frame.locator('#one'));
  await page.keyboard.press(CREATE);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  await expect.poll(() => s.component('P'), { timeout: 30_000 }).not.toBeNull();
  await page.waitForTimeout(1500);
  for (let i = 0; i < 2; i++) await page.keyboard.press('ControlOrMeta+d');
  await expect(frame.locator('#one')).toHaveCount(3, { timeout: 30_000 });
  await page.waitForTimeout(1500);
  // Every colour each copy shows, in order.
  await frame.locator('body').evaluate(body => {
    const seen = window.__sqColours = [[], [], []];
    const look = () => {
      body.ownerDocument.querySelectorAll('#one').forEach((el, i) => {
        const colour = [...el.classList].find(c => c.startsWith('bg-')) ?? 'none';
        if (seen[i] && seen[i].at(-1) !== colour) seen[i].push(colour);
      });
      requestAnimationFrame(look);
    };
    look();
  });
  const recolour = async (copy, from, to) => {
    await s.pick(frame.locator('#one').nth(copy));
    await page.getByRole('tab', { name: 'Classes', exact: true }).click();
    const classes = page.getByPlaceholder('Enter Tailwind classes...');
    await expect(classes).toHaveValue(new RegExp(from));
    await classes.fill((await classes.inputValue()).replace(from, to));
    await page.getByTestId('design-bar').getByRole('button', { name: 'Apply', exact: true }).click();
    for (const i of [0, 1, 2]) await expect(frame.locator('#one').nth(i), `copy ${i} shows ${to} at once`).toHaveClass(new RegExp(to), { timeout: 1000 });
  };
  await recolour(0, 'bg-blue-100', 'bg-red-500');
  await recolour(1, 'bg-red-500', 'bg-green-500');
  await expect.poll(() => s.component('P'), { timeout: 30_000 }).toContain('bg-green-500');
  await page.waitForTimeout(3000);
  const colours = ['bg-blue-100', 'bg-red-500', 'bg-green-500'];
  expect(await frame.locator('body').evaluate(() => window.__sqColours)).toEqual([colours, colours, colours]);
  // The file carries it now: the canvas lets every copy go, so a later change of the file shows on all of them.
  await expect.poll(() => frame.locator('body').evaluate(() => Object.keys(window.__SQ_BRIDGE__._classHoldByKey)), { timeout: 15_000 }).toEqual([]);
  expect(await s.trouble()).toEqual([]);
});

// Owner 2026-12-26: pinned right, made into a component, then dragged, a layer was pinned on both sides and stretched.
const PINNED = LAB.replace(/<\/div>\n$/, '  <div id="pin" class="bg-green-200 absolute right-4 top-[600px]">Pinned right</div>\n</div>\n');
scenario('CC8: a layer pinned to the right keeps its place and its width as a component, dragged and copied', async (s) => {
  const { page, frame } = s;
  await s.openLab();
  const pins = () => frame.locator('#pin').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width) }; }));
  const [start] = await pins();
  const height = await frame.locator('#pin').evaluate(e => e.getBoundingClientRect().height);
  await s.pick(frame.locator('#pin'));
  await page.keyboard.press(CREATE);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['Div']);
  await expect.poll(() => s.component('Div'), { timeout: 30_000 }).not.toBeNull();
  await page.waitForTimeout(1500);
  expect(await pins()).toEqual([start]);

  const iframe = page.locator('iframe[data-viewport]').first();
  const drag = async (nth, dx, dy) => {
    const box = await frame.locator('#pin').nth(nth).boundingBox();
    const zoom = (await iframe.boundingBox()).width / await frame.locator('body').evaluate(() => innerWidth);
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + dx * zoom, y + dy * zoom, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(1500);
  };
  await drag(0, -200, -40);
  const [moved] = await pins();
  expect(moved.width).toBe(start.width);
  expect(Math.abs(moved.left - (start.left - 200))).toBeLessThanOrEqual(2);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(pins, { timeout: 30_000 }).toEqual([start]);
  await page.waitForTimeout(1000);

  // A copy of the one still pinned right stands beside it, not on top, and follows it.
  await s.blur();
  await page.keyboard.press('ControlOrMeta+d');
  await expect(frame.locator('#pin')).toHaveCount(2, { timeout: 30_000 });
  await expect.poll(pins, { timeout: 30_000 }).toEqual([start, { ...start, top: start.top + Math.round(height) + 16 }]);
  await page.waitForTimeout(1500);
  const placed = await pins();
  await s.pick(frame.locator('#pin').first());
  await page.getByRole('tab', { name: 'Classes', exact: true }).click();
  const classes = page.getByPlaceholder('Enter Tailwind classes...');
  await expect(classes).toHaveValue(/bg-green-200/);
  await classes.fill((await classes.inputValue()).replace('bg-green-200', 'bg-red-500'));
  await page.getByTestId('design-bar').getByRole('button', { name: 'Apply', exact: true }).click();
  for (const i of [0, 1]) await expect(frame.locator('#pin').nth(i), `copy ${i} at once`).toHaveClass(/bg-red-500/, { timeout: 1000 });
  await expect.poll(() => s.component('Div'), { timeout: 30_000 }).toContain('bg-red-500');
  await page.waitForTimeout(2000);
  expect(await pins()).toEqual(placed);
  expect(await s.component('Div')).not.toMatch(/right-|left-|top-|absolute/);

  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  await s.blur();
  for (let i = 0; i < 6; i++) { await page.keyboard.press('ControlOrMeta+z'); await page.waitForTimeout(150); }
  await expect.poll(s.lab, { timeout: 30_000 }).toBe(PINNED);
  await expect.poll(pins, { timeout: 30_000 }).toEqual([start]);
  expect(await s.trouble()).toEqual([]);
}, PINNED);

// Deleting a component (2026-12-26 design, part 1): the pages that use it stay as they are, and any instance brings it back.
scenario('DEL1: a component deleted in Assets leaves the page alone; Restore brings its row back, undo goes back through both', async (s, info) => {
  const { page, frame } = s;
  const heading = frame.getByText('Release fixture'), error = page.getByText('Page has an error'), row = page.locator('input[readonly][value="H1"]');
  await s.pick(heading);
  await page.keyboard.press(CREATE);
  await expect.poll(s.site, { timeout: 30_000 }).toContain('    <H1 />\n');
  await expect.poll(() => s.component('H1'), { timeout: 30_000 }).toContain('Release fixture');
  const [site, h1] = [await s.site(), await s.component('H1')];
  const openAssets = () => page.getByRole('tab', { name: 'Assets', exact: true }).click(); // the canvas shows no site page there

  await openAssets();
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(row).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => s.component('H1'), { timeout: 30_000 }).toContain('// @sq-deleted');
  await s.openSite();
  await page.waitForTimeout(3000); // rendered with the changed file
  await expect(heading).toBeVisible();
  await expect(heading).toHaveCSS('font-weight', '600');
  await expect(error).toHaveCount(0);
  expect(await s.site()).toBe(site);
  const deleted = await s.component('H1');
  await page.screenshot({ path: info.outputPath('deleted.png') });

  await s.pick(heading);
  await page.getByTitle('Restore component', { exact: true }).click();
  await expect.poll(() => s.component('H1'), { timeout: 30_000 }).toBe(h1);
  await expect(page.getByTitle('Restore component', { exact: true })).toHaveCount(0, { timeout: 30_000 });
  await openAssets();
  await expect(row).toHaveCount(1, { timeout: 30_000 });

  await s.blur();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => s.component('H1'), { timeout: 30_000 }).toBe(deleted);
  await expect(row).toHaveCount(0, { timeout: 30_000 });
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => s.component('H1'), { timeout: 30_000 }).toBe(h1);
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  expect(await s.site()).toBe(site);
  await s.openSite();
  await expect(error).toHaveCount(0);
  expect(await s.trouble()).toEqual([]);
});

scenario('DEL2: deleting the main leaves its instances; Restore from a site page puts it back in its place; deleted again, the site survives a reopen, and one nobody uses is gone', async (s, info) => {
  const { page, frame } = s;
  const rects = () => frame.locator('#one').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }));
  const usages = async () => (await s.lab()).match(/<P /g)?.length ?? 0;
  // A main and two copies on the board, one on the site page.
  await s.openLab();
  await s.pick(frame.locator('#one'));
  await page.keyboard.press(CREATE);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  await expect.poll(() => s.component('P'), { timeout: 30_000 }).not.toBeNull();
  await page.waitForTimeout(1500);
  for (let i = 0; i < 2; i++) await page.keyboard.press('ControlOrMeta+d');
  await expect(frame.locator('#one')).toHaveCount(3, { timeout: 30_000 });
  await expect.poll(usages, { timeout: 30_000 }).toBe(3);
  await page.waitForTimeout(1500);
  await page.keyboard.press('ControlOrMeta+c');
  await page.waitForTimeout(400);
  await s.openSite();
  await s.pick(frame.getByText('First editable paragraph'));
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(s.site, { timeout: 30_000 }).toContain('    <P />\n');
  const site = await s.site();
  await s.openLab();
  await expect(frame.locator('#one')).toHaveCount(3, { timeout: 30_000 });
  const before = await rects(), board = await s.lab();
  const main = '<P class="absolute left-[80px] top-[260px]" />';
  expect(board.match(/<P [^>]*>/)[0]).toBe(main);

  const deleteMain = async () => {
    await s.pick(frame.locator('#one').first());
    await page.keyboard.press('Backspace');
    await expect.poll(usages, { timeout: 30_000 }).toBe(2);
    await expect(frame.locator('#one')).toHaveCount(2, { timeout: 30_000 });
    await expect.poll(s.rows, { timeout: 30_000 }).toEqual(['div', 'P', 'P', 'p', 'a']);
    expect(await s.lab()).not.toContain('@sq-main');
    expect(await s.component('P')).toContain('// @sq-deleted');
    expect(await rects()).toEqual(before.slice(1));
  };
  await deleteMain();

  await s.openSite();
  await s.pick(frame.getByText('One', { exact: true }));
  await page.getByTitle('Restore component', { exact: true }).click();
  await expect.poll(s.lab, { timeout: 30_000 }).toContain(main);
  await expect.poll(() => s.component('P'), { timeout: 30_000 }).not.toContain('@sq-deleted');
  expect(await s.lab()).toContain('// @sq-main P\n');
  expect(await s.site()).toBe(site);
  await s.openLab();
  await expect(frame.locator('#one')).toHaveCount(3, { timeout: 30_000 });
  const after = await rects();
  after.forEach((rect, i) => rect.forEach((n, j) => expect(Math.abs(n - before[i][j]), JSON.stringify({ before, after })).toBeLessThanOrEqual(1)));
  await page.screenshot({ path: info.outputPath('restored.png') });

  await deleteMain();
  const component = await s.component('P');

  // Another one: deleted while a copy uses it, then that copy goes too. Its file waits for the next open.
  await page.waitForTimeout(1500); // the canvas has caught up with the delete
  await s.pick(frame.locator('#two'));
  await page.keyboard.press(CREATE);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P2']);
  await page.keyboard.press('ControlOrMeta+d');
  for (const left of [1, 0]) {
    await expect(frame.locator('#two')).toHaveCount(left + 1, { timeout: 30_000 });
    await page.waitForTimeout(1500);
    await s.pick(frame.locator('#two').first());
    await page.keyboard.press('Backspace');
    await expect.poll(async () => (await s.lab()).match(/<P2 /g)?.length ?? 0, { timeout: 30_000 }).toBe(left);
    await expect.poll(() => s.component('P2'), { timeout: 30_000 }).toContain('// @sq-deleted');
  }
  expect(await s.trouble()).toEqual([]);

  // Close the project's tab, open it again from Home.
  const editorUrl = page.url();
  await page.getByTestId('project-tab').hover();
  await page.getByRole('button', { name: `Close ${s.name}`, exact: true }).click();
  await expect.poll(() => page.isClosed(), { timeout: 30_000 }).toBe(true);
  const reopened = await reopenedProject(s.app, s.home, editorUrl, s.name);
  await prepare(reopened);
  await expect(preview(reopened).getByText('One', { exact: true })).toBeVisible({ timeout: BOOT });
  await expect(preview(reopened).getByText('Release fixture')).toBeVisible();
  await reopened.getByRole('tab', { name: 'Assets', exact: true }).click();
  await expect(reopened.locator('input[value="Lab"]')).toHaveCount(1, { timeout: 30_000 }); // the components are read
  await expect.poll(s.components, { timeout: 30_000 }).toEqual(['Icon.astro', 'P.astro']); // the clean-up has run
  expect(await s.component('P')).toBe(component);
  expect(await s.site()).toBe(site);
  await reopened.getByRole('tab', { name: 'File', exact: true }).click();
  await expect(preview(reopened).getByText('One', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(reopened.getByText('Page has an error')).toHaveCount(0);
  expect(await s.trouble(reopened)).toEqual([]);
});

scenario('DEL3: a frame that holds a main: Cut keeps the component, Delete deletes it; so does deleting its component page', async (s, info) => {
  const { page, frame } = s;
  const row = page.locator('input[readonly][value="P"]'), labRow = page.locator('input[value="Lab"]');
  const inner = frame.getByText('Inner text', { exact: true });
  const looks = () => inner.evaluate(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height, getComputedStyle(e).fontSize]; });
  // The text in the frame is a component, with an instance on the site page.
  await s.openLab();
  await s.pick(frame.locator('#inner'));
  await page.keyboard.press(CREATE);
  await expect.poll(s.lab, { timeout: 30_000 }).toContain('// @sq-main P\n');
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  await page.waitForTimeout(1500);
  await page.keyboard.press('ControlOrMeta+c');
  await page.waitForTimeout(400);
  await s.openSite();
  await s.pick(frame.getByText('First editable paragraph'));
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(s.site, { timeout: 30_000 }).toContain('    <P />\n');
  await expect(inner).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  const site = await s.site(), look = await looks();
  const board = await s.lab(), component = await s.component('P');

  const pickFrame = async () => {
    const box = await frame.locator('#frame').boundingBox();
    await page.keyboard.down('ControlOrMeta');
    try { await page.mouse.click(box.x + box.width - 6, box.y + box.height - 6); } finally { await page.keyboard.up('ControlOrMeta'); }
    await page.waitForTimeout(500);
    await s.blur();
    expect((await s.selected()).length).toBe(1);
  };
  /** The site page is as it was; then Assets with no component page open, where every component has its row. */
  const assets = async (rows) => {
    await s.openSite();
    await expect(inner).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Page has an error')).toHaveCount(0);
    expect(await s.site()).toBe(site);
    expect(await looks()).toEqual(look);
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    await expect(row).toHaveCount(rows, { timeout: 30_000 });
  };
  /** One undo, in Assets. */
  const undone = async () => {
    await s.blur();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(s.lab, { timeout: 30_000 }).toBe(board);
    await expect.poll(() => s.component('P'), { timeout: 30_000 }).toBe(component);
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    await expect(labRow).toHaveCount(1, { timeout: 30_000 });
    expect(await s.site()).toBe(site);
    await s.openLab();
    await expect(frame.locator('#frame')).toHaveCount(1, { timeout: 30_000 });
    await expect(inner).toBeVisible({ timeout: 30_000 });
  };

  await assets(1);
  await s.openLab();

  // Cut: the frame goes, the component stays.
  await pickFrame();
  await page.keyboard.press('ControlOrMeta+x');
  await expect.poll(s.lab, { timeout: 30_000 }).not.toContain('id="frame"');
  await expect(frame.locator('#frame')).toHaveCount(0, { timeout: 30_000 });
  await assets(1);
  expect(await s.component('P')).toBe(component);
  await undone();

  // Delete: the component goes with the frame.
  await pickFrame();
  await page.keyboard.press('Backspace');
  await expect.poll(s.lab, { timeout: 30_000 }).not.toContain('id="frame"');
  await expect.poll(() => s.component('P'), { timeout: 30_000 }).toContain('// @sq-deleted');
  await assets(0);
  await page.screenshot({ path: info.outputPath('frame-deleted.png') });
  await undone();

  // The open component page, deleted in Assets.
  await labRow.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(labRow).toHaveCount(0, { timeout: 30_000 });
  await expect(row).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(s.lab, { timeout: 30_000 }).toBeNull();
  await expect.poll(() => s.component('P'), { timeout: 30_000 }).toContain('// @sq-deleted');
  await expect(frame.locator('#frame')).toHaveCount(0, { timeout: 30_000 }); // the view is left
  await page.screenshot({ path: info.outputPath('page-deleted.png') });
  await assets(0);
  await undone();
  expect(await s.trouble()).toEqual([]);
});

// Owner 2026-12-28: Delete in the component's own view emptied the component, and every copy with it.
const CARD = `---
const { class: className } = Astro.props;
---
{/* The card of the home page */}
<article class:list={["w-[320px] p-12 bg-green-200", className]}>
  <h3 class="text-xl">Card title</h3>
  <p><slot /></p>
</article>
`;
const SPARE = '<p>Spare part</p>\n'; // on no component page: its own row can be renamed
const BADGE = '<b class="mr-2">New</b>\n'; // the page imports it only for the main
const CARD_LAB = LAB.replace("// @sq-page-name Lab\n", "import Card from '../components/Card.astro';\nimport Badge from '../components/Badge.astro';\n// @sq-page-name Lab\n// @sq-main Card\n")
  .replace(/<\/div>\n$/, '  <Card class="absolute left-[80px] top-[600px]"><Badge />Main text</Card>\n</div>\n');
const CARD_SITE = SITE.replace('---\n', "---\nimport Card from '../components/Card.astro';\n")
  .replace('  </main>', '    <Card>First copy</Card>\n    <Card class="mt-4">Second copy</Card>\n  </main>');
scenario('DEL4: a component deleted in its own view keeps its copies; undo, redo and Restore work; inner layers, Cut and renaming stay as they were', async (s, info) => {
  const { page, frame } = s;
  const row = page.locator('input[value="Card"]'), cards = frame.locator('article'), title = frame.getByText('Card title');
  await expect(cards).toHaveCount(2, { timeout: BOOT });
  const looks = async () => [await look(cards.nth(0)), await look(cards.nth(1))];
  const original = await looks();
  const files = async () => [await s.component('Card'), await s.lab(), await s.site()];
  const before = [CARD, CARD_LAB, CARD_SITE];
  expect(await files()).toEqual(before);
  const assets = () => page.getByRole('tab', { name: 'Assets', exact: true }).click();
  /** One click on the row; the view shows the component with its outermost layer selected. No other click. */
  const openCard = async () => {
    await row.click();
    await expect(cards).toHaveCount(1, { timeout: BOOT });
    await expect.poll(s.selected, { timeout: BOOT }).toHaveLength(1);
  };
  const pickOutermost = async () => {
    // In its padding, clear of the resize handles.
    const [box, inner] = [await cards.boundingBox(), await title.boundingBox()];
    await page.keyboard.down('ControlOrMeta');
    try { await page.mouse.click((box.x + inner.x) / 2, (box.y + inner.y) / 2); } finally { await page.keyboard.up('ControlOrMeta'); }
    await page.waitForTimeout(500);
  };
  const deleted = async () => {
    await expect.poll(() => s.component('Card'), { timeout: 30_000 }).toContain('// @sq-deleted');
    expect((await s.component('Card')).replace(/^\/\/ @sq-deleted.*\n/m, '')).toBe(CARD);
    await expect.poll(s.lab, { timeout: 30_000 }).not.toContain('<Card');
    expect(await s.site()).toBe(CARD_SITE);
    await expect(row).toHaveCount(0, { timeout: 30_000 });
    await expect(cards).toHaveCount(0, { timeout: 30_000 }); // the view is closed
  };
  const undone = async () => {
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(files, { timeout: 30_000 }).toEqual(before);
    await expect(row).toHaveCount(1, { timeout: 30_000 });
  };
  const copiesAsBefore = async () => {
    await s.openSite();
    await expect(cards).toHaveCount(2, { timeout: 30_000 });
    await expect(page.getByText('Page has an error')).toHaveCount(0);
    expect(await looks()).toEqual(original);
  };

  await assets();
  await openCard();
  await page.keyboard.press('Backspace');
  await deleted();
  await page.screenshot({ path: info.outputPath('own-view-deleted.png') });
  await copiesAsBefore();

  await assets();
  await undone();
  await openCard();
  await pickOutermost();
  await page.keyboard.press('Backspace');
  await deleted();
  await undone();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await deleted();
  await copiesAsBefore();

  // Any copy brings it back.
  await s.pick(frame.getByText('First copy')); // opens the list down to it
  await s.row('Card').first().click();
  await page.getByTitle('Component options', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Restore component', exact: true }).click();
  await expect.poll(() => s.component('Card'), { timeout: 30_000 }).toBe(CARD);
  await assets();
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  const [, lab] = await files();

  // An inner layer takes only itself.
  await openCard();
  await s.pick(title);
  await page.keyboard.press('Backspace');
  await expect.poll(() => s.component('Card'), { timeout: 30_000 }).toBe(CARD.replace('  <h3 class="text-xl">Card title</h3>\n', ''));
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => s.component('Card'), { timeout: 30_000 }).toBe(CARD);
  await expect(title).toBeVisible({ timeout: 30_000 });

  // Cut on the outermost layer leaves the component as it is.
  await pickOutermost();
  await page.keyboard.press('ControlOrMeta+x');
  await page.waitForTimeout(2000);
  expect(await files()).toEqual([CARD, lab, CARD_SITE]);
  await expect(title).toBeVisible();

  // A name being typed keeps its Backspace. No component is open: its layers fold away on the first click and move the rows.
  await s.openSite();
  await assets();
  await page.locator('input[value="Spare"]').dblclick();
  const name = page.locator('input:focus');
  await expect(name).toHaveValue('Spare');
  await page.keyboard.type('Sparexy'); // over the selected name
  await page.keyboard.press('Backspace');
  await expect(name).toHaveValue('Sparex');
  await page.keyboard.press('Escape');
  expect(await files()).toEqual([CARD, lab, CARD_SITE]);
  expect(await s.component('Spare')).toBe(SPARE);
  expect(await s.trouble()).toEqual([]);
}, CARD_LAB, CARD_SITE, { 'src/components/Badge.astro': BADGE, 'src/components/Card.astro': CARD, 'src/components/Spare.astro': SPARE });

// Detach (2026-12-26 design, part 2): an instance becomes layers of its own again and looks exactly as before.
// `Icon` stands first: Detach puts an import that comes back where the component's own import was.
const FRAMED = SITE.replace('---\n', "---\nimport Icon from '../components/Icon.astro';\n")
  .replace('  </main>', '    <div id="frame" class="mt-4 w-[300px] h-[120px] p-4 bg-red-200">\n      <Icon />\n    </div>\n  </main>');
scenario('DET1: ⌥⌘K then ⌥⌘B on a heading, a list item and a frame with a component gives the page back, looking the same', async (s, info) => {
  const { page, frame } = s;
  const error = page.getByText('Page has an error');
  const squeezed = text => text.replace(/\s+/g, ' ').trim();
  const layers = [
    { layer: frame.getByText('Release fixture'), name: 'H1', tag: 'h1' },
    { layer: frame.getByText('Second post'), name: 'Li', tag: 'li' },
    { layer: frame.locator('#frame'), name: 'Div', tag: 'div' },
  ];
  const looks = async () => { const all = []; for (const { layer } of layers) all.push(await look(layer)); return all; };
  await expect(layers[0].layer).toBeVisible({ timeout: BOOT });
  const original = await looks();
  expect(original[2].html).toContain('<circle'); // the frame shows its component

  for (const [i, { layer, name, tag }] of layers.entries()) {
    await s.pick(layer);
    await page.keyboard.press(CREATE);
    await expect.poll(s.site, { timeout: 30_000 }).toMatch(new RegExp(`<${name}\\b`));
    await expect.poll(s.selected, { timeout: 30_000 }).toEqual([name]);
    const before = await look(layer);
    expect(before, `${name} as a component`).toEqual(original[i]);

    await page.keyboard.press(DETACH);
    await expect.poll(async () => squeezed(await s.site()), { timeout: 30_000 }).toBe(squeezed(FRAMED));
    await expect.poll(s.selected, { timeout: 30_000 }).toEqual([tag]); // the canvas shows the new page
    expect(await look(layer), `${name} detached`).toEqual(before);
    await expect(error).toHaveCount(0);
  }
  expect(await looks()).toEqual(original);
  expect(await s.components(), 'no private copy').toEqual(['Div.astro', 'H1.astro', 'Icon.astro', 'Li.astro']);
  expect(await s.trouble()).toEqual([]);
  await page.screenshot({ path: info.outputPath('detached.png') });

  await page.reload();
  await prepare(page);
  await expect(frame.locator('#frame')).toBeVisible({ timeout: BOOT });
  await expect.poll(looks, { timeout: 30_000 }).toEqual(original);
  expect(squeezed(await s.site())).toBe(squeezed(FRAMED));
  await expect(error).toHaveCount(0);
  expect(await s.trouble()).toEqual([]);
}, LAB, FRAMED);

scenario('DET2: a detached copy no longer follows its main; the main and the other copies do, and all stay in place', async (s, info) => {
  const { page, frame } = s;
  const error = page.getByText('Page has an error');
  const ones = frame.locator('#one'), detached = ones.nth(2);
  const usages = async () => (await s.lab()).match(/<P /g)?.length ?? 0;
  const places = () => ones.evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top]; }));
  const colours = () => ones.evaluateAll(els => els.map(e => getComputedStyle(e).backgroundColor));
  const [blue, red] = ['rgb(219, 234, 254)', 'rgb(239, 68, 68)'];
  // A main and three copies.
  await s.openLab();
  await s.pick(ones);
  await page.keyboard.press(CREATE);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(usages, { timeout: 30_000 }).toBe(4);
  await expect(ones).toHaveCount(4, { timeout: 30_000 });
  await expect.poll(s.rows, { timeout: 30_000 }).toEqual(['div', 'P', 'P', 'P', 'P', 'p', 'a']);
  const placed = await places();
  const stay = async () => {
    const now = await places();
    expect(now).toHaveLength(4);
    now.forEach((at, i) => at.forEach((n, j) => expect(Math.abs(n - placed[i][j]), JSON.stringify({ placed, now })).toBeLessThanOrEqual(1)));
  };

  await s.pick(detached);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  const before = await look(detached);
  // The frame of the selection: purple around a copy, yellow around a normal container.
  const [purple, yellow] = ['component', 'active'].map(name => page.locator(`[data-canvas-keys] .border-stroke-${name}`));
  await expect(purple).not.toHaveCount(0);
  await page.keyboard.press(DETACH);
  await expect.poll(usages, { timeout: 30_000 }).toBe(3);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['p']); // the canvas shows the new page
  await expect(yellow).not.toHaveCount(0);
  await expect(purple).toHaveCount(0);
  expect(await look(detached)).toEqual(before);
  await stay();

  // The main gets another colour.
  await s.pick(ones.first());
  await page.getByRole('tab', { name: 'Classes', exact: true }).click();
  const classes = page.getByPlaceholder('Enter Tailwind classes...');
  await expect(classes).toHaveValue(/bg-blue-100/);
  await classes.fill((await classes.inputValue()).replace('bg-blue-100', 'bg-red-500'));
  await page.getByTestId('design-bar').getByRole('button', { name: 'Apply', exact: true }).click();
  await expect.poll(() => s.component('P'), { timeout: 30_000 }).toContain('bg-red-500');
  await expect.poll(colours, { timeout: 30_000 }).toEqual([red, red, blue, red]);
  await stay();
  expect(await look(detached)).toEqual(before);
  await expect(error).toHaveCount(0);
  expect(await s.trouble()).toEqual([]);
  await page.screenshot({ path: info.outputPath('recoloured.png') });

  // From the files alone.
  await page.reload();
  await prepare(page);
  await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
  await s.openLab();
  await expect.poll(colours, { timeout: 30_000 }).toEqual([red, red, blue, red]);
  await stay();
  expect(await look(detached)).toEqual(before);
  await expect(error).toHaveCount(0);
  expect(await s.trouble()).toEqual([]);
});

/** Every version of the files, by the clock the presses are logged with: what a rare failure needs to be explained. */
function watch(read) {
  const versions = [], started = Date.now();
  const say = what => logs.push(`[detach] ${Date.now() - started} ms ${what}`);
  let last, changed = started, done = false;
  const running = (async () => {
    while (!done) {
      const now = JSON.stringify(await read());
      if (now !== last) { last = now; changed = Date.now(); versions.push(now); say(`version ${versions.length}: ${now}`); }
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  })();
  return { say, versions, quiet: () => Date.now() - changed, stop: async () => { done = true; await running; } };
}

// The first paragraph is the one that becomes a component; a copy of it is recoloured.
const TINTED = SITE.replace('    <p class="mt-4 text-lg">First editable paragraph</p>\n', '    <p class="mt-4 w-[200px] bg-blue-100">Tinted</p>\n    <p class="mt-4 text-lg">First editable paragraph</p>\n');
scenario('DET3: a colour set less than half a second before ⌥⌘B is in the detached layer', async (s, info) => {
  const { page, frame } = s;
  const error = page.getByText('Page has an error');
  const tints = frame.getByText('Tinted', { exact: true }), copy = tints.nth(1);
  const [blue, red] = ['rgb(219, 234, 254)', 'rgb(239, 68, 68)'];
  const colours = () => tints.evaluateAll(els => els.map(e => getComputedStyle(e).backgroundColor));
  await expect(tints).toBeVisible({ timeout: BOOT });
  await s.pick(tints);
  await page.keyboard.press(CREATE);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(async () => (await s.site()).match(/<P\b/g)?.length, { timeout: 30_000 }).toBe(2);
  await expect(tints).toHaveCount(2, { timeout: 30_000 });
  await s.pick(copy);
  // Both rows are named P. The first one is no longer selected, even while the canvas has yet to show the copy's own row.
  const picked = () => s.row('P').evaluateAll(rows => rows.map(row => row.classList.contains('bg-bg-selected')));
  expect((await picked())[0], 'the first copy is not selected after a click on the second').toBe(false);
  await expect.poll(picked, { timeout: 30_000 }).toEqual([false, true]);
  await page.getByRole('tab', { name: 'Classes', exact: true }).click();
  const classes = page.getByPlaceholder('Enter Tailwind classes...');
  await expect(classes).toHaveValue(/bg-blue-100/);
  await classes.fill((await classes.inputValue()).replace('bg-blue-100', 'bg-red-500'));
  // Both moments by the editor's own clock: the click that sets the colour, and the key.
  await page.evaluate(() => {
    window.__pressed = {};
    document.addEventListener('click', e => { if (e.target.closest('button')?.textContent.trim() === 'Apply') window.__pressed.colour = e.timeStamp; }, true);
    document.addEventListener('keydown', e => { if (e.code === 'KeyB') window.__pressed.key = e.timeStamp; }, true);
  });
  const files = watch(async () => ({ site: await s.site(), component: await s.component('P') }));
  try {
    await page.getByTestId('design-bar').getByRole('button', { name: 'Apply', exact: true }).click();
    files.say('colour applied');
    await page.keyboard.press(DETACH);
    files.say('detach pressed');
    const pressed = await page.evaluate(() => window.__pressed);
    files.say(`pressed at ${JSON.stringify(pressed)}, ${pressed.key - pressed.colour} ms apart`);
    expect(pressed.key - pressed.colour).toBeGreaterThan(0);
    expect(pressed.key - pressed.colour).toBeLessThan(500);

    await expect.poll(s.site, { timeout: 30_000 }).toMatch(/<p class="[^"]*\bbg-red-500\b[^"]*">Tinted<\/p>/);
    await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['p']); // the canvas shows the new page
    await expect.poll(colours, { timeout: 30_000 }).toEqual([blue, red]);
    await expect.poll(files.quiet, { timeout: 30_000 }).toBeGreaterThan(3000); // nothing written later takes it back
  } finally { await files.stop(); }
  const site = await s.site();
  expect(site.match(/<P\b/g), 'the other one is still an instance').toHaveLength(1);
  expect(site).toMatch(/<p class="[^"]*\bbg-red-500\b[^"]*">Tinted<\/p>/);
  expect(await s.component('P')).toContain('bg-blue-100');
  expect(await s.component('P')).not.toContain('bg-red-500');
  expect(await s.components(), 'no private copy').toEqual(['Icon.astro', 'P.astro']);
  expect(await colours()).toEqual([blue, red]);
  await expect(error).toHaveCount(0);
  expect(await s.trouble()).toEqual([]);
  const before = await look(copy);
  await page.screenshot({ path: info.outputPath('detached.png') });

  await page.reload();
  await prepare(page);
  await expect(tints).toHaveCount(2, { timeout: BOOT });
  await expect.poll(colours, { timeout: 30_000 }).toEqual([blue, red]);
  expect(await look(copy)).toEqual(before);
  expect(await s.site()).toBe(site);
  await expect(error).toHaveCount(0);
  expect(await s.trouble()).toEqual([]);
}, LAB, TINTED);

scenario('DET4: two selected copies detach in one step; quick ⌘Z, ⇧⌘Z, ⌘Z give every file back', async (s, info) => {
  const { page, frame } = s;
  const error = page.getByText('Page has an error');
  const ones = frame.locator('#one');
  const all = async () => {
    const out = { lab: await s.lab() };
    for (const file of await s.components()) out[file] = await s.component(file.replace(/\.astro$/, ''));
    return out;
  };
  const looks = async () => [await look(ones.nth(1)), await look(ones.nth(2))];
  await s.openLab();
  await s.pick(ones);
  await page.keyboard.press(CREATE);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  for (let i = 0; i < 2; i++) await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(async () => (await s.lab()).match(/<P /g)?.length, { timeout: 30_000 }).toBe(3);
  await expect(ones).toHaveCount(3, { timeout: 30_000 });
  const instances = ['div', 'P', 'P', 'P', 'p', 'a'];
  await expect.poll(s.rows, { timeout: 30_000 }).toEqual(instances);

  await s.pick(ones.nth(1));
  const second = await ones.nth(2).boundingBox();
  await page.keyboard.down('ControlOrMeta'); await page.keyboard.down('Shift');
  try { await page.mouse.click(second.x + 5, second.y + 5); } finally { await page.keyboard.up('Shift'); await page.keyboard.up('ControlOrMeta'); }
  await expect(page.getByText('2 elements', { exact: true })).toBeVisible();
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P', 'P']);
  await s.blur();
  const original = await all(), before = await looks();

  const files = watch(all);
  try {
    files.say('detach pressed');
    await page.keyboard.press(DETACH);
    await expect.poll(async () => (await s.lab()).match(/<P /g)?.length, { timeout: 30_000 }).toBe(1);
    expect((await s.lab()).match(/<p id="one"/g), 'both are plain layers').toHaveLength(2);
    await expect.poll(s.rows, { timeout: 30_000 }).toEqual(['div', 'P', 'p', 'p', 'p', 'a']);
    await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['p', 'p']);
    await expect(page.getByText('2 elements', { exact: true })).toBeVisible();
    expect(await looks()).toEqual(before);
    await page.screenshot({ path: info.outputPath('detached.png') });

    for (const key of ['ControlOrMeta+z', 'ControlOrMeta+Shift+z', 'ControlOrMeta+z']) {
      files.say(`${key} pressed`);
      await page.keyboard.press(key);
      await page.waitForTimeout(100);
    }
    // The first undo gives the same bytes: only files that stay as they are answer for all three.
    await expect.poll(async () => files.quiet() > 4000 && await all(), { timeout: 40_000 }).toEqual(original);
  } finally { await files.stop(); }
  await expect.poll(s.rows, { timeout: 30_000 }).toEqual(instances);
  await expect(ones).toHaveCount(3);
  expect(await looks()).toEqual(before);
  for (const i of [1, 2]) {
    await s.pick(ones.nth(i));
    await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  }
  await expect(error).toHaveCount(0);
  expect(await all()).toEqual(original);
  expect(await s.trouble()).toEqual([]);
  await page.screenshot({ path: info.outputPath('undone.png') });
});

// The owner, 28 December 2026: ⌘Z right after ⌥⌘B did nothing, only after a click outside.
scenario('DET7: ⌘Z in the same moment as ⌥⌘B takes the detach back, and only the detach', async (s, info) => {
  const { page, frame } = s;
  const ones = frame.locator('#one');
  const usages = async () => (await s.lab()).match(/<P\b/g)?.length ?? 0;
  await s.openLab();
  await s.pick(ones);
  await page.keyboard.press(CREATE);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  await page.keyboard.press('ControlOrMeta+d'); // the step before
  await expect.poll(usages, { timeout: 30_000 }).toBe(2);
  await expect(ones).toHaveCount(2, { timeout: 30_000 });
  await s.pick(ones.nth(1));
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  await page.waitForTimeout(2000); // everything before is saved
  const before = await s.lab(), looks = await look(ones.nth(1));

  const files = watch(s.lab);
  try {
    await page.keyboard.press(DETACH);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => files.versions.length, { timeout: 30_000 }).toBeGreaterThan(1); // it was detached
    await expect.poll(s.lab, { timeout: 30_000 }).toBe(before);
    await expect.poll(files.quiet, { timeout: 30_000 }).toBeGreaterThan(3000);
  } finally { await files.stop(); }
  expect(await s.lab()).toBe(before);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  await expect(ones).toHaveCount(2);
  expect(await look(ones.nth(1))).toEqual(looks);

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(usages, { timeout: 30_000 }).toBe(1);
  await expect(ones).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(s.lab, { timeout: 30_000 }).toBe(before);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(usages, { timeout: 30_000 }).toBe(1);
  await expect(ones).toHaveCount(1, { timeout: 30_000 });
  expect(await s.trouble()).toEqual([]);
  await page.screenshot({ path: info.outputPath('undone.png') });
});

// Data of its own cannot become plain layers without freezing it: there is no Detach.
const NAME = `---
const { class: className } = Astro.props;
const items = ['Alpha', 'Beta', 'Gamma'];
---
<ul class:list={["name w-[260px] p-4 bg-blue-100", className]}>
  {items.map((item) => <li class="py-1 text-lg">{item}</li>)}
</ul>
`;
const NAMED = SITE.replace('---\n', "---\nimport Name from '../components/Name.astro';\n")
  .replace('  </main>', '    <Name class="mt-4" />\n    <Name class="mt-8" />\n  </main>');
/** The selected instance has no Detach: not on right-click on `row`, not in ⋮, and ⌥⌘B changes nothing. */
async function noDetach(s, row) {
  const { page } = s;
  const item = page.getByRole('menuitem', { name: 'Detach instance' });
  const all = async () => [await s.site(), await s.lab(), await s.components()];
  const before = await all(), selected = await s.selected();
  await row.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Create container' })).toBeVisible();
  await page.waitForTimeout(1000); // the item comes a moment later where there is one
  await expect(item).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByTitle('Component options', { exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Go to main component' })).toBeVisible();
  await expect(item).toHaveCount(0);
  await page.keyboard.press('Escape');
  await s.blur();
  await page.keyboard.press(DETACH);
  await page.waitForTimeout(2000);
  expect(await all()).toEqual(before);
  expect(await s.selected()).toEqual(selected);
  expect((await page.evaluate(() => window.__toasts)).filter(text => /detach/i.test(text))).toEqual([]);
}
scenario('DET5: a component with data of its own has no Detach, and the page still draws', async (s, info) => {
  const { page, frame } = s;
  const lists = frame.locator('ul.name'), second = lists.nth(1);
  await expect(lists).toHaveCount(2, { timeout: BOOT });
  const before = await look(second);
  expect(before.html).toContain('Gamma');

  await s.pick(second.locator('li').first()); // opens the list of layers down to it
  await s.row('Name').nth(1).click();
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['Name']);
  await noDetach(s, s.row('Name').nth(1));
  expect(await s.component('Name')).toBe(NAME);
  await expect(lists).toHaveCount(2);
  expect(await look(second)).toEqual(before);
  await expect(page.getByText('Page has an error')).toHaveCount(0);

  await page.getByRole('tab', { name: 'Assets', exact: true }).click();
  await expect(page.locator('input[readonly][value="Name"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator('input[readonly][value="Name2"]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('assets.png') });
  expect(await s.trouble()).toEqual([]);
}, LAB, NAMED, { 'src/components/Name.astro': NAME });

// The card could be plain layers. In a blog list it must not: the panel knows the list by its card.
const work = (title, day) => `---\ntitle: ${title}\ndate: 2024-0${day}-01\n---\n${title}.\n`;
const BLOG_CARD = `---
const { post } = Astro.props;
---
<article class="p-4 bg-blue-100"><h3 class="text-lg">{post.data.title}</h3></article>
`;
const BLOG = SITE.replace("---\nimport Layout from '../layouts/Layout.astro';\n", `---
import { getCollection } from 'astro:content';
import Layout from '../layouts/Layout.astro';
import BlogSlot from '../components/BlogSlot.astro';
import BlogCard from '../components/BlogCard.astro';
`).replace("const posts = [{ title: 'First post' }, { title: 'Second post' }];\n", `const posts = (await getCollection('works'))
  .sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
`).replace(/    <ul>[\s\S]*<\/ul>\n/, `    <BlogSlot>
      <Fragment slot="posts">
        {posts.map((post) => <div data-sq-post-slug={post.slug}><BlogCard post={post} /></div>)}
      </Fragment>
    </BlogSlot>
`);
const BLOG_FILES = {
  'src/components/BlogSlot.astro': await fs.readFile(path.resolve(import.meta.dirname, '../../preview-template/src/components/library/BlogSlot.astro'), 'utf8'),
  'src/components/BlogCard.astro': BLOG_CARD,
  'src/content/works/one.md': work('Bravo', 1), 'src/content/works/two.md': work('Alpha', 2), 'src/content/works/three.md': work('Charlie', 3),
};
scenario('DET6: a blog list\'s card has no Detach, and the blog panel keeps working', async (s, info) => {
  const { page, frame } = s;
  const error = page.getByText('Page has an error');
  const cards = frame.locator('article'), item = page.getByRole('menuitem', { name: 'Detach instance' });
  const byDate = ['Charlie', 'Alpha', 'Bravo'];
  await expect(cards).toHaveText(byDate, { timeout: BOOT });
  const before = await look(cards.first());

  await s.pick(cards.first()); // its title: opens the list of layers down to it
  await s.row('BlogCard').first().click();
  await expect.poll(s.selected, { timeout: 30_000 }).toContain('BlogCard');
  await noDetach(s, s.row('BlogCard').first());
  await expect(cards).toHaveText(byDate);
  expect(await look(cards.first())).toEqual(before);
  await expect(error).toHaveCount(0);

  // The list itself: its panel is whole, and it has no Detach.
  const slot = s.row('BlogSlot');
  await slot.click();
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual([expect.stringMatching(/^BlogSlot\b/)]);
  const sort = page.getByLabel('Sort', { exact: true }), card = page.getByLabel('Card', { exact: true });
  await expect(sort).toHaveValue('date-desc');
  await expect(card).toHaveValue('src/components/BlogCard.astro');
  await expect(card.locator('option:checked')).toHaveText('BlogCard');
  await expect(page.getByLabel('Pagination', { exact: true })).toHaveValue('none');
  await page.screenshot({ path: info.outputPath('panel.png') });
  await page.getByTitle('Component options', { exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Go to main component' })).toBeVisible();
  await expect(item).toHaveCount(0);
  await page.keyboard.press('Escape');
  await slot.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Create container' })).toBeVisible();
  await expect(item).toHaveCount(0);
  await page.keyboard.press('Escape');

  await sort.selectOption('title-asc');
  await expect.poll(s.site, { timeout: 30_000 }).toContain('.sort((a, b) => a.data.title.localeCompare(b.data.title));');
  expect(await s.site()).toContain('<BlogCard post={post} />');
  await expect(cards).toHaveText(['Alpha', 'Bravo', 'Charlie'], { timeout: 30_000 });
  await expect(error).toHaveCount(0);
  await sort.selectOption('date-desc');
  await expect.poll(s.site, { timeout: 30_000 }).toContain('.sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());');
  await expect(cards).toHaveText(byDate, { timeout: 30_000 });
  expect(await s.trouble()).toEqual([]);

  await page.reload();
  await prepare(page);
  await expect(cards).toHaveText(byDate, { timeout: BOOT });
  await expect.poll(() => look(cards.first()), { timeout: 30_000 }).toEqual(before);
  await expect(error).toHaveCount(0);
  expect(await s.trouble()).toEqual([]);
}, LAB, BLOG, BLOG_FILES);

scenario('FOC1: right after a click on a panel tab the shortcuts still act on the selected layer, and Backspace deletes nothing', async (s, info) => {
  const { page, frame } = s;
  const ones = frame.getByText('One', { exact: true });
  const usages = async () => (await s.lab()).match(/<P\b/g)?.length ?? 0;
  const tab = page.getByRole('tab', { name: 'Classes', exact: true });
  const clickTab = async () => { await tab.click(); await expect(tab).toBeFocused(); };
  await s.openLab();
  await s.pick(ones);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['p']);
  const before = await s.lab();

  // A row's menu in Assets is marked as open, so the shortcuts wait for it.
  const menu = page.locator('[data-open-menu]');
  await page.locator('input[value="Lab"]').click({ button: 'right' });
  await expect(menu).toHaveCount(1);
  await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
  await clickTab();
  await expect(menu).toHaveCount(0);

  await page.keyboard.press('Backspace');
  await page.waitForTimeout(1500);
  expect(await s.lab()).toBe(before);
  expect(await s.selected()).toEqual(['p']);

  await page.keyboard.press('ControlOrMeta+d');
  await expect(ones).toHaveCount(2, { timeout: 30_000 });
  await expect.poll(async () => (await s.lab()).match(/>One</g)?.length, { timeout: 30_000 }).toBe(2);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['p']);

  await clickTab();
  await page.keyboard.press(CREATE);
  await expect.poll(usages, { timeout: 30_000 }).toBe(1);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);
  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(usages, { timeout: 30_000 }).toBe(2);
  await expect(ones).toHaveCount(3, { timeout: 30_000 });
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['P']);

  await clickTab();
  await page.keyboard.press(DETACH);
  await expect.poll(usages, { timeout: 30_000 }).toBe(1);
  await expect.poll(s.selected, { timeout: 30_000 }).toEqual(['p']); // the canvas shows the new page
  await expect(ones).toHaveCount(3);
  expect((await s.lab()).match(/>One</g)).toHaveLength(2);
  expect(await s.components()).toEqual(['Icon.astro', 'P.astro']);
  await expect(page.getByText('Page has an error')).toHaveCount(0);
  expect(await s.trouble()).toEqual([]);
  await page.screenshot({ path: info.outputPath('detached.png') });
});
