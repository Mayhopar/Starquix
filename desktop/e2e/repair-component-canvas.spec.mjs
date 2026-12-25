import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT, preview, importProjectFixture, fail, launch, setupEnv, fixture, logs } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')).catch(() => {}); });

const cases = [
  { name: 'site missing offsets', owner: 'site', offsets: '', x: '', y: '' },
  { name: 'component page zero offset flex', owner: 'page', offsets: 'left-[0px]', x: '0', y: '', layout: 'flex flex-col' },
  { name: 'component internal nonzero grid', owner: 'internal', offsets: 'left-[12px] top-[-4px]', x: '12', y: '-4', layout: 'grid' },
  { name: 'site usage root default relative', owner: 'usage', offsets: '', x: '', y: '' },
  { name: 'component page usage root mixed', owner: 'page-usage', offsets: 'top-[12px]', x: '', y: '12' },
];
for (const c of cases) test(`relative drag: ${c.name}, live position, persistence and undo`, async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-d5-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    const isPage = c.owner.startsWith('page');
    const isUsage = c.owner.includes('usage');
    const pageFile = isPage ? 'src/component-pages/Page1.astro' : 'src/pages/index.astro';
    const componentFile = 'src/components/RepairCard.astro';
    const layer = `<div class="relative ${c.offsets} w-[200px] h-[120px] bg-red-500">Drag me</div>`;
    const wrap = content => `<div class="w-full min-h-screen p-[40px] ${c.layout ?? ''}"><div class="h-[60px]">Before</div>${content}<div id="after">After</div></div>`;
    await fs.mkdir(path.join(dir, 'src/components'), { recursive: true });
    await fs.mkdir(path.join(dir, 'src/component-pages'), { recursive: true });
    if (isUsage) {
      await fs.writeFile(path.join(dir, componentFile), `---\nconst { class: className } = Astro.props;\n---\n<div class:list={['relative ${c.offsets} w-[200px] h-[120px] bg-red-500', className]}>Drag me</div>`);
    } else if (c.owner === 'internal') {
      await fs.writeFile(path.join(dir, componentFile), `---\n---\n${wrap(layer)}`);
    }
    const imports = isUsage || c.owner === 'internal' ? "import RepairCard from '../components/RepairCard.astro';\n" : '';
    const content = isUsage ? wrap('<RepairCard />') : c.owner === 'internal' ? '<RepairCard />' : wrap(layer);
    await fs.writeFile(path.join(dir, pageFile), `---\n${isPage ? '// @sq-page-name Page 1\n' : ''}${imports}---\n${content}\n`);
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'D5 live position', dir); page = imported.page;
    const project = path.join(temp, 'projects', imported.id);
    const readPage = () => fs.readFile(path.join(project, pageFile), 'utf8').catch(() => '');

    const frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
    if (isPage) {
      await page.getByRole('tab', { name: 'Assets', exact: true }).click();
      await page.getByText('Page 1', { exact: true }).or(page.locator('input[value="Page 1"]')).first().click();
    }
    await page.waitForTimeout(5000);

    const el = frame.locator('div.bg-red-500').first();
    await expect(el).toBeVisible({ timeout: BOOT });
    const geometry = async () => {
      const r = await el.evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; });
      const f = await page.locator('iframe[data-viewport]').first().evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; });
      const zoom = f.w / await frame.locator('body').evaluate(() => innerWidth);
      return { zoom, x: f.x + (r.x + r.w / 2) * zoom, y: f.y + (r.y + r.h / 2) * zoom };
    };

    const g = await geometry();
    await page.keyboard.down('ControlOrMeta');
    try { await page.mouse.click(g.x, g.y); } finally { await page.keyboard.up('ControlOrMeta'); }
    if (!isUsage) await expect.poll(() => page.getByTestId('design-bar-heading').first().textContent(), { timeout: 30_000 }).toBe('Div');

    const bar = page.getByTestId('design-bar');
    await expect(async () => {
      if (!(await bar.getByLabel('Left inset').first().isVisible().catch(() => false))) {
        await bar.getByText('Position', { exact: true }).first().click();
      }
      await expect(bar.getByLabel('Left inset').first()).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    const left = () => bar.getByLabel('Left inset').first().inputValue();
    const top = () => bar.getByLabel('Top inset').first().inputValue();
    await expect.poll(left, { timeout: 30_000 }).toBe(c.x);
    await expect.poll(top, { timeout: 30_000 }).toBe(c.y);

    const beforeSource = await readPage();
    const beforeComponent = c.owner === 'internal' ? await fs.readFile(path.join(project, componentFile), 'utf8') : null;
    const siblingY = await frame.locator('#after').evaluate(e => e.getBoundingClientRect().y);
    const rectOf = () => el.evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y }; });
    const original = await rectOf();
    const g2 = await geometry();
    await page.mouse.move(g2.x, g2.y); await page.mouse.down();
    await page.mouse.move(g2.x + 90 * g2.zoom, g2.y + 60 * g2.zoom, { steps: 8 });
    await page.waitForTimeout(600);
    // While the pointer is still down: the fields show the dragged place, not the classes.
    const liveLeft = Number(await left());
    const liveTop = Number(await top());
    expect(liveLeft, 'Left did not follow the pointer during the drag').toBeGreaterThan(30);
    expect(liveTop, 'Top did not follow the pointer during the drag').toBeGreaterThan(30);
    const dropped = await rectOf();
    await page.mouse.up();

    await page.waitForTimeout(1000);
    console.log('drop evidence', JSON.stringify({ owner: c.owner, source: await readPage(), left: await left(), top: await top(), classes: await el.getAttribute('class'), original, dropped, settled: await rectOf() }));
    // After the drop the fields show the written classes again.
    const settledOnFile = async (side, field) => {
      const m = (await readPage()).match(new RegExp(`${side}-\\[(-?\\d+)px\\]`));
      return m ? Number(await field()) === Number(m[1]) : false;
    };
    await expect.poll(() => settledOnFile('left', left), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => settledOnFile('top', top), { timeout: 30_000 }).toBe(true);
    expect(Number(await left()), 'the written Left is not the dragged place').toBeGreaterThan(30);
    expect(Number(await top()), 'the written Top is not the dragged place').toBeGreaterThan(30);
    expect(await el.evaluate(e => getComputedStyle(e).position)).toBe('relative');
    expect(await frame.locator('#after').evaluate(e => e.getBoundingClientRect().y)).toBe(siblingY);
    for (const delay of [300, 1700]) {
      await page.waitForTimeout(delay);
      const r = await rectOf();
      expect(Math.abs(r.x - dropped.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(r.y - dropped.y)).toBeLessThanOrEqual(1);
    }
    const afterSource = await readPage();
    const again = await geometry();
    await page.mouse.move(again.x, again.y); await page.mouse.down();
    await page.mouse.move(again.x - 15 * again.zoom, again.y - 10 * again.zoom, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await readPage()) !== afterSource, { timeout: 30_000 }).toBe(true);
    await expect.poll(async () => Math.abs((await rectOf()).x - (dropped.x - 15)), { timeout: 30_000 }).toBeLessThanOrEqual(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readPage, { timeout: 30_000 }).toBe(afterSource);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(readPage, { timeout: 30_000 }).toBe(beforeSource);
    if (beforeComponent !== null) await expect.poll(() => fs.readFile(path.join(project, componentFile), 'utf8')).toBe(beforeComponent);
    await expect.poll(async () => Math.abs((await rectOf()).x - original.x)).toBeLessThanOrEqual(1);

    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(readPage, { timeout: 30_000 }).toBe(afterSource);
    await info.attach('geometry-and-source', { body: JSON.stringify({ owner: c.owner, zoom: g.zoom, original, dropped, beforeSource, afterSource }), contentType: 'application/json' });
    if (!isPage) {
      await page.reload();
      await expect(el).toBeVisible({ timeout: BOOT });
      await expect.poll(async () => Math.abs((await rectOf()).x - dropped.x), { timeout: 30_000 }).toBeLessThanOrEqual(1);
    }

  } catch (error) { console.error(error); await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

// An absolute/fixed layer whose DIRECT parent is static resolves against a farther ancestor (or the page). It must drag
// like any other: follow the pointer, stay where it is dropped, keep its size, and undo in one step.
const staticParentCases = [
  { name: 'right/top scale offsets, positioned grandparent', classes: 'absolute right-4 top-4', outer: 'relative' },
  { name: 'no offsets, no positioned ancestor', classes: 'absolute', outer: '' },
  { name: 'fixed, right offset, inside a relative parent', classes: 'fixed right-4 top-4', outer: 'relative' },
];
for (const c of staticParentCases) test(`positioned drag under a static parent: ${c.name}`, async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-static-parent-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    const pageFile = 'src/pages/index.astro';
    await fs.writeFile(path.join(dir, pageFile), `---\n---\n<main class="${c.outer} m-[24px] min-h-screen"><div class="p-[40px]"><div class="${c.classes} h-[80px] bg-red-500">Drag me</div></div></main>\n`);
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Static parent drag', dir); page = imported.page;
    const read = () => fs.readFile(path.join(temp, 'projects', imported.id, pageFile), 'utf8');
    const el = preview(page).locator('div.bg-red-500');
    await expect(el).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);
    const rectOf = () => el.evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    const point = async () => {
      const r = await rectOf();
      const f = await page.locator('iframe[data-viewport]').first().evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width }; });
      const zoom = f.w / await preview(page).locator('body').evaluate(() => innerWidth);
      return { zoom, x: f.x + (r.x + r.w / 2) * zoom, y: f.y + (r.y + r.h / 2) * zoom };
    };
    const before = await read();
    const start = await rectOf();
    const g = await point();
    await page.keyboard.down('ControlOrMeta');
    try { await page.mouse.click(g.x, g.y); } finally { await page.keyboard.up('ControlOrMeta'); }
    await expect.poll(() => page.getByTestId('design-bar-heading').first().textContent(), { timeout: 30_000 }).toBe('Div');
    await page.waitForTimeout(800); // past the double-click window
    await page.mouse.move(g.x, g.y); await page.mouse.down();
    await page.mouse.move(g.x - 20 * g.zoom, g.y + 60 * g.zoom, { steps: 8 });
    await page.waitForTimeout(500);
    const live = await rectOf();
    await page.mouse.up();
    expect(Math.abs(live.x - (start.x - 20)), 'x did not follow the pointer').toBeLessThanOrEqual(1.5);
    expect(Math.abs(live.y - (start.y + 60)), 'y did not follow the pointer').toBeLessThanOrEqual(1.5);
    await expect.poll(async () => (await read()) !== before, { timeout: 30_000 }).toBe(true);
    await page.waitForTimeout(1000);
    const settled = await rectOf();
    for (const k of ['x', 'y', 'w', 'h']) expect(Math.abs(settled[k] - live[k]), `${k} jumped on drop: ${JSON.stringify({ live, settled })} ${await read()}`).toBeLessThanOrEqual(1.5);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(read, { timeout: 30_000 }).toBe(before);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});
