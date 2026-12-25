// Owner report 2026-12-24: draw a square, set it to Absolute (or Relative), drag it at once. The first drag showed the
// flow-drag ghost, and after a drop the element went back and then to the dropped place. Every rendered frame is recorded
// inside the preview, so a jump of one frame is caught.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT, preview, importProjectFixture, fail, launch, setupEnv, fixture, logs } from './helpers.mjs';

test.afterEach(async ({}, info) => { await fs.writeFile(info.outputPath('console.log'), logs.splice(0).join('\n')).catch(() => {}); });

const SECTION = '<section class="w-[700px] h-[600px] bg-white">\n      <div class="w-[150px] h-[120px] bg-red-500 START"></div>\n    </section>';
const cases = [
  { name: 'Static set to Absolute', start: '', set: 'Absolute' },
  { name: 'Static set to Relative', start: '', set: 'Relative' },
  { name: 'saved absolute', start: 'absolute left-[100px] top-[90px]' },
  { name: 'saved absolute, right offset', start: 'absolute right-4 top-4' },
  { name: 'saved absolute, centered by a transform', start: 'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 transition-all' },
  { name: 'component on the page', start: 'absolute left-[100px] top-[90px]', component: true },
];
for (const c of cases) test(`smooth drag: ${c.name}`, async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-smooth-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    const pageFile = 'src/pages/index.astro';
    if (c.component) {
      await fs.mkdir(path.join(dir, 'src/components'), { recursive: true });
      await fs.writeFile(path.join(dir, 'src/components/Box.astro'), "---\nconst { class: className } = Astro.props;\n---\n<div class:list={['w-[150px] h-[120px] bg-red-500', className]}></div>\n");
      await fs.writeFile(path.join(dir, pageFile), `---\nimport Box from '../components/Box.astro';\n---\n<main>\n    <section class="w-[700px] h-[600px] bg-white">\n      <Box class="${c.start}" />\n    </section>\n</main>\n`);
    } else await fs.writeFile(path.join(dir, pageFile), `---\n---\n<main>\n    ${SECTION.replace(' START', c.start && ` ${c.start}`)}\n</main>\n`);
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Smooth drag', dir); page = imported.page;
    const read = () => fs.readFile(path.join(temp, 'projects', imported.id, pageFile), 'utf8');
    const frame = preview(page);
    const el = frame.locator('div.bg-red-500').first();
    await expect(el).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);
    const rectOf = () => el.evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    const point = async () => {
      const r = await rectOf();
      const f = await page.locator('iframe[data-viewport]').first().evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width }; });
      const zoom = f.w / await frame.locator('body').evaluate(() => innerWidth);
      return { zoom, x: f.x + (r.x + r.w / 2) * zoom, y: f.y + (r.y + r.h / 2) * zoom };
    };
    const g = await point();
    await page.keyboard.down('ControlOrMeta');
    try { await page.mouse.click(g.x, g.y); } finally { await page.keyboard.up('ControlOrMeta'); }
    await page.waitForTimeout(1500);
    if (c.set) {
      const bar = page.getByTestId('design-bar');
      const other = bar.locator('xpath=//button[normalize-space()="Static"]/following-sibling::button[normalize-space()="Other"]').first();
      await expect(async () => {
        if (!(await other.isVisible())) await bar.getByText('Position', { exact: true }).first().click();
        await expect(other).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 20_000 });
      await other.click();
      await page.getByRole('menuitem', { name: c.set, exact: true }).first().click();
      await page.waitForTimeout(300); // a person's quickest: the file is not written yet
    }
    // One sample per rendered frame, kept in the preview.
    await frame.locator('body').evaluate(() => {
      window.__s = [];
      const tick = () => {
        const e = document.querySelector('div.bg-red-500:not([data-drag-ghost])');
        const r = e?.getBoundingClientRect();
        window.__s.push(r ? { t: performance.now(), x: r.x, y: r.y, w: r.width, h: r.height, ghost: !!document.querySelector('[data-drag-ghost]') } : { t: performance.now(), gone: true });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    // The selection outline, once per frame of the editor.
    await page.evaluate(() => {
      window.__o = [];
      const tick = () => {
        const r = [...document.querySelectorAll('[data-handle="se"]')].map(h => h.parentElement.getBoundingClientRect()).find(b => b.width);
        window.__o.push({ t: performance.now(), x: r?.x, y: r?.y });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const report = [];
    for (const [dx, dy] of [[60, 50], [40, 30], [-30, 20]].map(([x, y]) => c.start.includes('right') ? [-Math.abs(x), y] : [x, y])) {
      const from = await rectOf();
      const p = await point();
      await frame.locator('body').evaluate(() => { window.__s.length = 0; });
      await page.mouse.move(p.x, p.y); await page.mouse.down();
      await page.mouse.move(p.x + dx * p.zoom, p.y + dy * p.zoom, { steps: 10 });
      await page.waitForTimeout(250);
      const live = await rectOf();
      const t = await frame.locator('body').evaluate(() => performance.now());
      const outline = await page.evaluate(() => ({ ...window.__o.at(-1) }));
      await page.mouse.up();
      await page.waitForTimeout(report.length === 0 ? 1200 : 9000); // the first gap is a quick second drag, the rest outlast the file write
      const s = await frame.locator('body').evaluate(() => window.__s.slice());
      const off = s.filter(r => r.t > t && (r.gone || ['x', 'y', 'w', 'h'].some(k => Math.abs(r[k] - live[k]) > 1.5)));
      const outlineOff = await page.evaluate(o => window.__o.filter(r => r.t > o.t && !(Math.abs(r.x - o.x) <= 2 && Math.abs(r.y - o.y) <= 2)), outline);
      report.push({ outlineOff: outlineOff.length, outlineSample: [outline, ...outlineOff.slice(0, 2), outlineOff.at(-1)], from, live, moved: [live.x - from.x, live.y - from.y], want: [dx, dy], ghost: s.some(r => r.ghost), frames: s.length, off: off.length,
        offFrom: off[0] && Math.round(off[0].t - t), offTo: off.length ? Math.round(off.at(-1).t - t) : undefined, sample: off.slice(0, 2) });
    }
    console.log('SMOOTH', c.name, JSON.stringify(report, null, 1), await read());
    for (const [i, r] of report.entries()) {
      expect(r.ghost, `drag ${i + 1} showed the flow ghost`).toBe(false);
      expect(Math.abs(r.moved[0] - r.want[0]), `drag ${i + 1}: x did not follow`).toBeLessThanOrEqual(2);
      expect(Math.abs(r.moved[1] - r.want[1]), `drag ${i + 1}: y did not follow`).toBeLessThanOrEqual(2);
      expect(r.off, `drag ${i + 1}: ${r.off} frames off the dropped place`).toBe(0);
      expect(r.outlineOff, `drag ${i + 1}: the selection outline left the dropped place`).toBe(0);
    }
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});

// Owner report 2026-12-24 (second): a drag held without a release blinked back to where it started. The file write of the
// edit before it lands seconds later and refreshes the page under the held pointer.
for (const [still, component] of [[true, false], [false, false], [true, true]]) test(`held drag survives the file write of the edit before it: ${component ? 'component, ' : ''}pointer ${still ? 'still' : 'moving'}`, async ({}, info) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-held-'));
  let app;
  try {
    const dir = path.join(temp, 'fixture');
    await fs.cp(fixture, dir, { recursive: true, filter: f => !f.includes('node_modules') });
    const pageFile = 'src/pages/index.astro';
    if (component) {
      await fs.mkdir(path.join(dir, 'src/components'), { recursive: true });
      await fs.writeFile(path.join(dir, 'src/components/Box.astro'), "---\nconst { class: className } = Astro.props;\n---\n<div class:list={['w-[150px] h-[120px] bg-red-500', className]}></div>\n");
      await fs.writeFile(path.join(dir, pageFile), `---\nimport Box from '../components/Box.astro';\n---\n<main>\n    <section class="w-[700px] h-[600px] bg-white">\n      <Box class="absolute left-[100px] top-[90px]" />\n    </section>\n</main>\n`);
    } else await fs.writeFile(path.join(dir, pageFile), `---\n---\n<main>\n    ${SECTION.replace('START', 'absolute left-[100px] top-[90px]')}\n</main>\n`);
    let page; ({ app, page } = await launch(setupEnv(temp)));
    const imported = await importProjectFixture(page, 'Held drag', dir); page = imported.page;
    const read = () => fs.readFile(path.join(temp, 'projects', imported.id, pageFile), 'utf8');
    const frame = preview(page);
    const el = frame.locator('div.bg-red-500').first();
    await expect(el).toBeVisible({ timeout: BOOT });
    await page.waitForTimeout(5000);
    const point = async () => {
      const r = await el.evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
      const f = await page.locator('iframe[data-viewport]').first().evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width }; });
      const zoom = f.w / await frame.locator('body').evaluate(() => innerWidth);
      return { zoom, x: f.x + r.x * zoom, y: f.y + r.y * zoom };
    };
    let p = await point();
    await page.keyboard.down('ControlOrMeta');
    try { await page.mouse.click(p.x, p.y); } finally { await page.keyboard.up('ControlOrMeta'); }
    await page.waitForTimeout(1500);
    const before = await read();
    // The edit before: a first drag. Its file write is still pending when the second drag starts.
    await page.mouse.move(p.x, p.y); await page.mouse.down();
    await page.mouse.move(p.x + 40 * p.zoom, p.y + 30 * p.zoom, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(component ? 50 : 500); // a component's drag is written at once
    p = await point();
    await page.mouse.move(p.x, p.y); await page.mouse.down();
    await page.mouse.move(p.x + 80 * p.zoom, p.y + 60 * p.zoom, { steps: 6 });
    await page.waitForTimeout(200);
    await frame.locator('body').evaluate(() => {
      window.__h = [];
      const tick = () => { const r = document.querySelector('div.bg-red-500')?.getBoundingClientRect(); window.__h.push({ t: Math.round(performance.now()), x: r?.x, y: r?.y }); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    await page.evaluate(() => {
      window.__o = [];
      const tick = () => { const r = document.querySelector('[data-handle="se"]')?.parentElement.getBoundingClientRect(); window.__o.push({ t: Math.round(performance.now()), x: r?.x, y: r?.y }); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    const outline = await page.evaluate(() => { const r = document.querySelector('[data-handle="se"]').parentElement.getBoundingClientRect(); return { x: r.x, y: r.y }; });
    const written = [];
    let last = before;
    const start = Date.now();
    for (let i = 0; Date.now() - start < 14_000; i++) {
      if (!still) await page.mouse.move(p.x + (80 + i % 2) * p.zoom, p.y + 60 * p.zoom);
      await page.waitForTimeout(100);
      const now = await read();
      if (now !== last) { last = now; written.push(Date.now() - start); }
    }
    await page.mouse.up();
    await page.waitForTimeout(9000); // the refresh that waited runs now and the second write lands: no other place shows
    const h = await frame.locator('body').evaluate(() => window.__h);
    const o = await page.evaluate(() => window.__o);
    const off = h.filter(r => !(Math.abs(r.x - 220) <= 3 && Math.abs(r.y - 180) <= 3));
    const outlineOff = o.filter(r => !(Math.abs(r.x - outline.x) <= 3 && Math.abs(r.y - outline.y) <= 3));
    console.log('HELD', JSON.stringify({ still, written, frames: h.length, off: off.length, first: off[0], last: off.at(-1), begin: h[0], outlineOff: outlineOff.length, outlineSample: outlineOff.slice(0, 2), outline }));
    expect(written.length, 'the file write must land while the drag is held').toBeGreaterThan(0);
    expect(off.length, 'the held element left the pointer').toBe(0);
    expect(outlineOff.length, 'the outline left the pointer').toBe(0);
    await expect.poll(read, { timeout: 30_000 }).toMatch(/left-\[22[01]px\] top-\[180px\]/);
  } catch (error) { await fail(app, temp, info, error); }
  finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 }); }
});
