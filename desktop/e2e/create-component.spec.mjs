// Create component, as in Figma: any layer becomes a component where it stands (button, right-click, ⌥⌘K), copies of
// it are instances, one undo takes it back. Each test also does what a curious user does: mash keys, nest, undo it all.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT, preview, importProjectFixture, fail, select, logs, launch, setupEnv, fixture } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')); });

const mac = process.platform === 'darwin';
const CREATE = mac ? 'Meta+Alt+k' : 'Control+Alt+k';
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

async function open(temp, name, lab) {
  const dir = path.join(temp, 'fixture');
  await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
  for (const [file, source] of [['src/components/Icon.astro', '<svg class="h-6 w-6" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /></svg>\n'],
    ['src/component-pages/Lab.astro', lab], ['src/pages/index.astro', SITE]]) {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(path.join(dir, file), source);
  }
  const launched = await launch(setupEnv(temp));
  const { page, id } = await importProjectFixture(launched.page, name, dir);
  // A hidden window never has focus; the editor's shortcuts listen on a focused document.
  await (await page.context().newCDPSession(page)).send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.evaluate(() => {
    window.__toasts = [];
    new MutationObserver(() => document.querySelectorAll('[role="status"]').forEach(n => {
      const t = n.textContent?.trim(); if (t && !window.__toasts.includes(t)) window.__toasts.push(t);
    })).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const frame = preview(page);
  await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
  await page.waitForTimeout(3000);
  const project = path.join(temp, 'projects', id);
  const read = file => fs.readFile(path.join(project, file), 'utf8').catch(() => null);
  const s = {
    app: launched.app, page, frame, read,
    lab: () => read('src/component-pages/Lab.astro'),
    site: () => read('src/pages/index.astro'),
    component: n => read(`src/components/${n}.astro`),
    components: async () => (await fs.readdir(path.join(project, 'src/components'))).filter(f => f.endsWith('.astro')).sort(),
    rows: () => page.getByTestId('layer-item').allInnerTexts(),
    selected: () => page.locator('[data-testid="layer-item"].bg-bg-selected').allInnerTexts(),
    blur: () => page.evaluate(() => document.activeElement?.blur?.()),
    async pick(target) { await select(page, target); await page.waitForTimeout(500); await s.blur(); },
    /** Toasts that say something went wrong. */
    trouble: () => page.evaluate(() => window.__toasts.filter(t => /not saved|couldn't|error|failed|changed before|can't/i.test(t))),
    async openLab() {
      await page.getByRole('tab', { name: 'Assets', exact: true }).click();
      await page.locator('input[value="Lab"]').click();
      await expect(frame.locator('#one')).toBeVisible({ timeout: BOOT });
      await page.waitForTimeout(2000);
    },
  };
  return s;
}

function scenario(title, run, lab = LAB) {
  test(title, async ({}, info) => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-create-component-'));
    let app, s;
    try { s = await open(temp, title.split(':')[0], lab); app = s.app; await run(s, info); }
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
