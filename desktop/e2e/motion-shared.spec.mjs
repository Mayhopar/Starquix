// Packaged preview proof for shared Motion playback: six scoped effects, group edits,
// detachment, undo/redo, reload persistence, and the opt-in real-site inventory.
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOOT, fixture, launch, preview, setupEnv } from './helpers.mjs';

const SIX = ['split-box', 'split-pause-in', 'split-t1', 'split-t2', 'split-t3', 'sqm-fx-scene-early'];
const ACTION = 20_000;
const WRITE = 60_000;
const TEST_TIMEOUT = 240_000;

async function makeSite(temp) {
  const dir = path.join(temp, 'site');
  await fs.mkdir(path.join(dir, 'src/pages'), { recursive: true });
  await fs.mkdir(path.join(dir, 'tailwind'));
  for (const f of ['package.json', 'astro.config.mjs'])
    await fs.copyFile(path.join(fixture, f), path.join(dir, f));
  await fs.copyFile(path.join(import.meta.dirname, 'fixtures/motion/index.astro'), path.join(dir, 'src/pages/index.astro'));
  await fs.copyFile(path.resolve(import.meta.dirname,
    '../../app/src/components/Footer/motion/__fixtures__/landing/tailwind/pages.mjs'), path.join(dir, 'tailwind/pages.mjs'));
  await fs.writeFile(path.join(dir, 'tailwind.config.mjs'),
    "import pages from './tailwind/pages.mjs';\nexport default {content:['./src/**/*.astro'],theme:{extend:{animation:pages.animation,keyframes:pages.keyframes}}};\n");
  return dir;
}

/** Desktop opens the project in a separate WebContentsView, so import needs a local helper. */
async function importSite(home, name, dir) {
  await home.getByRole('button', { name: 'Import project', exact: true }).click();
  await home.getByTestId('import-folder-input').setInputFiles(dir);
  await home.getByLabel('Project name', { exact: true }).fill(name);
  const tab = home.context().waitForEvent('page', { timeout: 30_000 });
  await home.getByRole('button', { name: 'Import', exact: true }).click();
  const page = await tab;
  await page.waitForURL(/\/editor\/browser_/, { timeout: BOOT });
  const id = new URL(page.url()).pathname.split('/').pop();
  await page.locator('iframe[data-viewport]').first().waitFor({ timeout: BOOT });
  page.setDefaultTimeout(ACTION);
  return { page, id };
}

async function openHome(page) {
  await page.getByRole('button', { name: /^(xs|xl)/ }).first().waitFor({ timeout: BOOT });
  if (!(await page.getByRole('button', { name: /^xl/ }).count())) {
    await page.getByRole('button', { name: /^xs/ }).first().click();
    await page.getByText('xl', { exact: true }).first().click();
  }
  await expect(page.getByTestId('pages-list')).toBeVisible({ timeout: ACTION });
  const homeLink = page.getByTestId('pages-list').getByText('Home', { exact: true });
  if (await homeLink.count()) await homeLink.first().click();
  await page.locator('iframe[title="xl preview"]').waitFor({ timeout: BOOT });
  let frame = preview(page);
  await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
  const on404 = async () => {
    const frame404 = page.frames().some(f => {
      try { return /(^|\/)404\/?$/.test(new URL(f.url()).pathname); } catch { return false; }
    });
    const body404 = await frame.locator('body')
      .evaluate(b => /^\s*404(?:\b|\s|$)/.test((b.textContent ?? '').trim())).catch(() => false);
    return frame404 || body404;
  };
  if (await on404()) {
    const indexRow = page.getByTestId('pages-list').locator('input[value="/"]').first();
    if (await indexRow.count()) await indexRow.click();
    else {
      const fallback = page.getByTestId('pages-list').getByText('Home', { exact: true });
      if (await fallback.count()) await fallback.first().click();
    }
    await expect.poll(async () => !(await on404()), { timeout: BOOT }).toBe(true);
    frame = preview(page);
    await expect(frame.locator('body')).toBeVisible({ timeout: BOOT });
  }
  return frame;
}

async function closeMotion(page) {
  const timeline = page.getByTestId('motion-timeline');
  if (await timeline.count()) {
    await page.getByTitle('Motion', { exact: true }).click();
    await expect(timeline).toHaveCount(0, { timeout: ACTION });
  }
}

async function selectBox(page, box, axis = 'Scroll', { close = true } = {}) {
  await expect(box).toHaveAttribute('data-key', /\S+/, { timeout: BOOT });
  const key = await box.getAttribute('data-key');
  await page.getByTitle('Motion', { exact: true }).click();
  const timeline = page.getByTestId('motion-timeline');
  await expect(timeline).toBeVisible({ timeout: ACTION });
  await timeline.getByText(axis, { exact: true }).click();
  const point = page.getByTestId(`motion-point-${key}-2`);
  await expect(point).toBeVisible({ timeout: ACTION });
  await point.click();
  const section = page.getByTestId('animations-section');
  await expect(section).toBeVisible({ timeout: ACTION });
  await expect(section.getByLabel('Plays', { exact: true })).toBeVisible({ timeout: ACTION });
  if (close) await closeMotion(page);
  return key;
}

async function computedEffects(frame) {
  return frame.locator('[data-split-track]').evaluate(track => track.getAnimations({ subtree: true })
    .filter(a => getComputedStyle(a.effect.target).animationTimeline === '--split')
    .map(a => a.animationName).sort());
}

async function collectFonts(frame) {
  return frame.locator('body').evaluate(async () => {
    await document.fonts.ready;
    return {
      loaded: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family),
      failed: [...document.fonts].filter(f => f.status === 'error').map(f => f.family),
      pending: [...document.fonts].filter(f => f.status === 'loading').length,
    };
  });
}

async function findCssRules(frame, needles) {
  return frame.locator('body').evaluate((_, list) => {
    const found = Object.fromEntries(list.map(n => [n, false]));
    const walk = rules => {
      for (const rule of rules) {
        const text = rule.cssText ?? '';
        for (const n of list) if (!found[n] && text.includes(n)) found[n] = true;
        if (rule.cssRules) walk(rule.cssRules);
      }
    };
    for (const sheet of document.styleSheets) {
      try { walk(sheet.cssRules); } catch { /* cross-origin sheets are not needed here */ }
    }
    return found;
  }, needles);
}

async function collectSiteInventory(frame) {
  return frame.locator('[data-split-track]').evaluate(track => {
    const css = el => getComputedStyle(el);
    const box = track.querySelector('[class*=":animate-split-box"]');
    const scene = track.querySelector('[class*=":animate-fade-scene"]') || track.querySelector('[class*=":animate-fx-scene-early"]');
    if (!box) throw new Error('Missing split box');
    if (!scene) throw new Error('Missing scene');
    const names = track.getAnimations({ subtree: true })
      .filter(a => css(a.effect.target).animationTimeline === '--split')
      .map(a => a.animationName).sort();
    return {
      width: innerWidth,
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      names,
      box: {
        name: css(box).animationName, timeline: css(box).animationTimeline,
        range: css(box).animationRange, source: box.getAttribute('data-sq-source'),
        key: box.getAttribute('data-key'),
      },
      scene: {
        name: css(scene).animationName, timeline: css(scene).animationTimeline,
        range: css(scene).animationRange, source: scene.getAttribute('data-sq-source'),
        key: scene.getAttribute('data-key'),
        direct: scene.parentElement?.parentElement === box,
        targets: box.querySelectorAll(':scope > div > div').length,
      },
    };
  });
}

async function carrierSourceKeys(frame) {
  return frame.locator('[data-split-track]').evaluate(track => {
    const keys = new Set();
    for (const el of track.querySelectorAll('[data-key]')) {
      const cls = el.getAttribute('class') || '';
      if (/animate-(?:split-box|split-t[123]|split-pause-in|fade-scene|fx-scene-early)/.test(cls)) {
        const key = el.getAttribute('data-key');
        if (key) keys.add(key);
      }
    }
    return [...keys].sort();
  });
}

async function sourceClassAt(project, key) {
  const base = key.split('~')[0];
  const m = /^(.*):(\d+):(\d+)$/.exec(base);
  if (!m) throw new Error(`Cannot parse source key ${key}`);
  const file = path.join(project, m[1]);
  const text = await fs.readFile(file, 'utf8');
  const line = Number(m[2]), column = Number(m[3]);
  let offset = 0;
  for (let i = 0; i < line - 1; i++) { const nl = text.indexOf('\n', offset); if (nl < 0) break; offset = nl + 1; }
  offset += column - 1;
  if (text[offset] !== '<') {
    const lineStart = text.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
    const prev = text.lastIndexOf('<', offset);
    const next = text.indexOf('<', offset);
    offset = prev >= lineStart && offset - prev < 80 ? prev : next;
  }
  if (offset < 0) throw new Error(`Cannot find tag for ${key}`);
  let quote = '', brace = 0, end = -1;
  for (let i = offset + 1; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote && text[i - 1] !== '\\') quote = ''; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') brace++;
    else if (c === '}') brace--;
    else if (c === '>' && brace === 0) { end = i; break; }
  }
  if (end < 0) throw new Error(`Cannot parse tag for ${key}`);
  const opening = text.slice(offset, end + 1);
  const cls = /\bclass\s*=\s*(["'])([\s\S]*?)\1/.exec(opening);
  return cls ? cls[2] : null;
}

async function carrierClasses(project, keys) {
  const pairs = await Promise.all(keys.map(async key => [key, await sourceClassAt(project, key)]));
  return Object.fromEntries(pairs);
}

const editorMockFadeDivClassCount = text => (text.match(/<EditorMockFade\b[^>]*\bdivClass\s*=/g) ?? []).length;

async function readProjectFiles(dir) {
  const out = [];
  const walk = async current => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      if (['node_modules', '.git', 'dist', '.astro', 'public'].includes(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.(?:mjs|cjs|js|ts)$/.test(entry.name)) out.push(full);
    }
  };
  await walk(dir);
  return out;
}

async function authoredSplitKeyframes(project) {
  for (const file of await readProjectFiles(project)) {
    const src = await fs.readFile(file, 'utf8');
    const m = /['"]split-box['"]\s*:\s*\{/.exec(src);
    if (!m) continue;
    let depth = 0, end = src.length;
    for (let i = src.indexOf('{', m.index); i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) { end = i + 1; break; }
    }
    const block = src.slice(m.index, end);
    const stops = new Set();
    for (const key of block.matchAll(/['"]([^'"]+)['"]\s*:/g)) {
      for (const percent of key[1].matchAll(/(\d+(?:\.\d+)?)%/g)) stops.add(parseFloat(percent[1]));
    }
    if (stops.size) return { file, text: src, stops: [...stops].sort((a, b) => a - b) };
  }
  throw new Error('split-box keyframe stops not found in the project');
}

async function authoredSplitStops(project) {
  return (await authoredSplitKeyframes(project)).stops;
}

const roundPoint = value => Math.round(value * 100) / 100;

async function withDesignHeight(page, fn) {
  const iframe = page.locator('iframe[data-viewport]').first();
  const original = await iframe.evaluate(el => {
    const old = { value: el.style.getPropertyValue('height'), priority: el.style.getPropertyPriority('height') };
    el.style.setProperty('height', '900px', 'important');
    return old;
  });
  try {
    await expect.poll(() => preview(page).locator('body').evaluate(() => innerHeight), { timeout: BOOT }).toBe(900);
    return await fn();
  } finally {
    await iframe.evaluate((el, old) => {
      if (old.value) el.style.setProperty('height', old.value, old.priority);
      else el.style.removeProperty('height');
    }, original);
  }
}

async function cleanup(app, temp) {
  try {
    await app.close();
  } finally {
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 10 });
  }
}

async function sampleTrack(frame, points) {
  return frame.locator('[data-split-track]').evaluate(async (track, samples) => {
    await document.fonts.ready;
    const box = track.querySelector('[class*=":animate-split-box"]');
    if (!box) throw new Error('Missing split box');
    const rawStep = getComputedStyle(track).getPropertyValue('--split-step').trim();
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;visibility:hidden;width:0;height:var(--split-step)';
    track.appendChild(probe);
    const measuredStep = parseFloat(getComputedStyle(probe).height);
    probe.remove();
    const step = Number.isFinite(measuredStep) && measuredStep > 0 ? measuredStep : innerHeight;
    const stage = track.querySelector('[data-split-stage]');
    const initialScroll = scrollY;
    const start = scrollY + track.getBoundingClientRect().top -
      parseFloat(getComputedStyle(stage).top);
    const rows = [];
    for (const p of samples) {
      scrollTo(0, start + 3 * step * p / 100);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const effect = box.getAnimations().find(a => a.animationName === 'split-box');
      const scene = box.getAnimations({ subtree: true }).find(a => a.animationName === 'sqm-fx-scene-early');
      const css = getComputedStyle(box);
      rows.push({
        p,
        progress: effect?.effect.getComputedTiming().progress,
        translate: css.translate, width: css.width,
        height: scene && getComputedStyle(scene.effect.target).height,
      });
    }
    scrollTo(0, initialScroll);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return {
      step, stepRaw: rawStep, width: innerWidth,
      range: getComputedStyle(box).animationRange,
      rows,
    };
  }, points);
}

test('six effects change together and restore after reload', async () => {
  test.setTimeout(TEST_TIMEOUT);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-shared-motion-'));
  const { app, page: home } = await launch(setupEnv(temp));
  try {
    const opened = await importSite(home, 'Motion sequence', await makeSite(temp));
    const page = opened.page, id = opened.id;
    const project = path.join(temp, 'projects', id);
    const source = () => fs.readFile(path.join(project, 'src/pages/index.astro'), 'utf8');
    const part = () => fs.readFile(path.join(project, 'tailwind/pages.mjs'), 'utf8');
    const box = () => preview(page).locator('#box');
    await openHome(page);
    await expect(box()).toBeVisible({ timeout: BOOT });
    await expect(box()).toHaveCSS('animation-timeline', '--split', { timeout: ACTION });
    await expect.poll(() => computedEffects(preview(page)), { timeout: BOOT }).toEqual(SIX);
    expect(await preview(page).locator('body').evaluate(() => innerWidth)).toBeGreaterThanOrEqual(1024);
    const pauseButton = preview(page).locator('[data-split-track] button');
    await expect(pauseButton).toHaveCSS('animation-name', 'split-pause-in', { timeout: ACTION });
    await expect.poll(() => computedEffects(preview(page)), { timeout: ACTION }).toEqual(SIX);
    const before = await source(), keyframes = await part();
    await selectBox(page, box(), 'Scroll');
    const section = page.getByTestId('animations-section');
    const plays = section.getByLabel('Plays', { exact: true });
    await expect(section.getByText('Shared trigger · 6 animations')).toBeVisible({ timeout: ACTION });
    await plays.selectOption('once');
    await section.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(plays).toHaveValue('scroll');
    expect(await source()).toBe(before);
    await plays.selectOption('once');
    await section.getByRole('button', { name: 'Edit group', exact: true }).click();
    await expect.poll(async () => (await source()).split('[--sq-motion-play:once]').length - 1, { timeout: WRITE }).toBe(6);
    await expect(box()).toHaveCSS('animation-duration', '1s', { timeout: BOOT });
    await expect(box()).toHaveCSS('animation-timeline', 'auto', { timeout: BOOT });
    await page.reload();
    await openHome(page);
    await expect(box()).toBeVisible({ timeout: BOOT });
    await selectBox(page, box(), 'Time');
    await expect(plays).toHaveValue('once', { timeout: ACTION });
    await plays.selectOption('scroll');
    await section.getByRole('button', { name: 'Edit group', exact: true }).click();
    await expect.poll(source, { timeout: WRITE }).toBe(before);
    await expect(box()).toHaveCSS('animation-timeline', '--split', { timeout: BOOT });
    expect(await part()).toBe(keyframes);
  } finally {
    await cleanup(app, temp);
  }
});

test('detach changes only the direct effect and undo/redo survive reload', async () => {
  test.setTimeout(TEST_TIMEOUT);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-shared-motion-detach-'));
  const { app, page: home } = await launch(setupEnv(temp));
  try {
    const opened = await importSite(home, 'Motion detach', await makeSite(temp));
    const page = opened.page, id = opened.id;
    const project = path.join(temp, 'projects', id);
    const source = () => fs.readFile(path.join(project, 'src/pages/index.astro'), 'utf8');
    const box = () => preview(page).locator('#box');
    const scene = () => preview(page).locator('#scene');
    await openHome(page);
    await expect(box()).toBeVisible({ timeout: BOOT });
    await expect(box()).toHaveCSS('animation-timeline', '--split', { timeout: ACTION });
    await expect.poll(() => computedEffects(preview(page)), { timeout: BOOT }).toEqual(SIX);
    const before = await source();
    await selectBox(page, box(), 'Scroll');
    const section = page.getByTestId('animations-section');
    const plays = section.getByLabel('Plays', { exact: true });
    await expect(section.getByText('Shared trigger · 6 animations')).toBeVisible({ timeout: ACTION });
    await plays.selectOption('loop');
    await section.getByRole('button', { name: 'Detach', exact: true }).click();
    await expect(box()).toHaveCSS('animation-iteration-count', 'infinite', { timeout: BOOT });
    await expect(box()).toHaveCSS('animation-timeline', 'auto', { timeout: BOOT });
    await expect(scene()).toHaveCSS('animation-timeline', '--split', { timeout: BOOT });
    await expect.poll(async () => preview(page).locator('[data-split-track]').evaluate(track =>
      [...track.querySelectorAll('#scene, p, button')].map(el => getComputedStyle(el).animationTimeline)
    ), { timeout: BOOT }).toEqual(['--split', '--split', '--split', '--split', '--split']);
    await expect.poll(source, { timeout: WRITE }).toContain('[--sq-motion-detached:1]');
    const detached = await source();
    const beforeLines = before.split('\n'), afterLines = detached.split('\n');
    expect(afterLines.length).toBe(beforeLines.length);
    const changed = beforeLines.map((line, i) => line === afterLines[i] ? null : i).filter(i => i !== null);
    expect(changed).toEqual([beforeLines.findIndex(line => line.includes('id="box"'))]);
    expect(detached.split('[--sq-motion-detached:1]').length - 1).toBe(1);
    await expect(section.getByText('Shared trigger · 6 animations')).toHaveCount(0, { timeout: BOOT });
    await expect(plays).toHaveValue('loop', { timeout: ACTION });
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(source, { timeout: WRITE }).toBe(before);
    await expect(box()).toHaveCSS('animation-timeline', '--split', { timeout: BOOT });
    await expect(box()).toHaveCSS('animation-iteration-count', '1', { timeout: BOOT });
    await expect(scene()).toHaveCSS('animation-timeline', '--split', { timeout: BOOT });
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(source, { timeout: WRITE }).toContain('[--sq-motion-detached:1]');
    await expect(box()).toHaveCSS('animation-iteration-count', 'infinite', { timeout: BOOT });
    await expect(box()).toHaveCSS('animation-timeline', 'auto', { timeout: BOOT });
    await expect(scene()).toHaveCSS('animation-timeline', '--split', { timeout: BOOT });
    await page.reload();
    await openHome(page);
    await expect(box()).toBeVisible({ timeout: BOOT });
    await expect(box()).toHaveCSS('animation-iteration-count', 'infinite', { timeout: BOOT });
    await expect(box()).toHaveCSS('animation-timeline', 'auto', { timeout: BOOT });
    await expect(scene()).toHaveCSS('animation-timeline', '--split', { timeout: BOOT });
    expect((await source()).split('[--sq-motion-detached:1]').length - 1).toBe(1);
    await selectBox(page, box(), 'Time');
    await expect(page.getByTestId('animations-section').getByLabel('Plays', { exact: true }))
      .toHaveValue('loop', { timeout: ACTION });
    await expect(page.getByTestId('animations-section').getByText('Shared trigger · 6 animations'))
      .toHaveCount(0, { timeout: ACTION });
  } finally {
    await cleanup(app, temp);
  }
});

test('real site inventory and shared playback round trip', async ({}, info) => {
  test.skip(!process.env.SQ_MOTION_SITE, 'Requires a disposable site export');
  test.setTimeout(TEST_TIMEOUT);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-shared-motion-site-'));
  const { app, page: home } = await launch(setupEnv(temp));
  try {
    const dir = process.env.SQ_MOTION_SITE;
    const { page, id } = await importSite(home, 'Motion site', dir);
    const project = path.join(temp, 'projects', id);
    const source = () => fs.readFile(path.join(project, 'src/pages/index.astro'), 'utf8');
    const boxes = () => preview(page).locator('[data-key][class*=":animate-split-box"]');
    const splitKeyframes = await authoredSplitKeyframes(project);
    const stops = splitKeyframes.stops;
    expect(stops.length).toBe(7);
    const boundary = stops.find(s => s > 20 && s < 50);
    expect(boundary).toBeDefined();
    const points = [...new Set([
      0, 100,
      ...stops.filter(s => s > 0 && s < 100).flatMap(s => {
        const near = [roundPoint(s - 0.1), roundPoint(s), roundPoint(s + 0.1)];
        return near.filter(v => v >= 0 && v <= 100);
      }),
    ])].sort((a, b) => a - b);
    const needleRules = ['fade-scene', 'sqm-fx-scene-early', '@keyframes fade-scene', '@keyframes sqm-fx-scene-early'];
    let frame = await openHome(page);
    await expect(frame.locator('[data-split-track]')).toBeVisible({ timeout: BOOT });
    const cold = await collectSiteInventory(frame);
    expect(cold.width).toBeGreaterThanOrEqual(1024);
    expect(cold.names).toEqual(SIX);
    expect(cold.scene.name).toBe('sqm-fx-scene-early');
    expect(cold.scene.timeline).toBe('--split');
    const coldFonts = await collectFonts(frame);
    expect(coldFonts.loaded).toEqual(expect.arrayContaining(['Suisse Intl', 'KTF Rublena']));
    expect(await findCssRules(frame, needleRules)).toEqual(Object.fromEntries(needleRules.map(n => [n, true])));
    await page.reload();
    frame = await openHome(page);
    await expect(frame.locator('[data-split-track]')).toBeVisible({ timeout: BOOT });
    const reloaded = await collectSiteInventory(frame);
    expect(reloaded.width).toBeGreaterThanOrEqual(1024);
    expect(reloaded.names).toEqual(SIX);
    expect(reloaded.scene.name).toBe('sqm-fx-scene-early');
    const fontsAfter = await collectFonts(frame);
    expect(fontsAfter.loaded).toEqual(expect.arrayContaining(['Suisse Intl', 'KTF Rublena']));
    expect(await findCssRules(frame, needleRules)).toEqual(Object.fromEntries(needleRules.map(n => [n, true])));
    expect(reloaded.reduced).toBe(cold.reduced);
    const desktopWidth = reloaded.width;
    await expect(boxes()).toHaveCount(1, { timeout: BOOT });
    const beforeSamples = await withDesignHeight(page, () => sampleTrack(frame, points));
    expect(beforeSamples.rows.every(r => Number.isFinite(r.progress) && r.height != null)).toBe(true);
    const leftP = roundPoint(boundary - 0.1), rightP = roundPoint(boundary + 0.1);
    const left = beforeSamples.rows.find(r => r.p === leftP);
    const right = beforeSamples.rows.find(r => r.p === rightP);
    expect(left).toBeTruthy();
    expect(right).toBeTruthy();
    expect(left.height).not.toBe(right.height);

    const carrierKeys = await carrierSourceKeys(frame);
    expect(carrierKeys.length).toBeGreaterThanOrEqual(5);
    const sourceBefore = await source();
    const sceneKey = await frame.locator('[class*=":animate-fade-scene"]').first().getAttribute('data-key');
    expect(sceneKey).toBeTruthy();
    const keys = [...new Set([...carrierKeys, sceneKey])].sort();
    const beforeClasses = await carrierClasses(project, keys);
    const beforeDivClass = editorMockFadeDivClassCount(sourceBefore);

    const boxKey = await selectBox(page, boxes(), 'Scroll', { close: false });
    expect(boxKey).toBe(reloaded.box.key);
    const section = page.getByTestId('animations-section');
    const plays = section.getByLabel('Plays', { exact: true });
    await expect(section.getByText('Shared trigger · 6 animations')).toBeVisible({ timeout: BOOT });
    const boundaryLabel = `${boundary}%`;
    await expect(section).toContainText(`◆ 3 of 7 · ${boundaryLabel}`, { timeout: ACTION });
    await plays.selectOption('once');
    await section.getByRole('button', { name: 'Edit group', exact: true }).click();
    await expect.poll(async () => (await source()).split('[--sq-motion-play:once]').length - 1, {
      timeout: WRITE, intervals: [250, 500, 1000],
    }).toBe(6);
    const onceTime = `${(boundary / 100).toFixed(2)}s`;
    await expect(section).toContainText(`◆ 3 of 7 · ${onceTime}`, { timeout: WRITE });
    await expect(boxes()).toHaveCSS('animation-timeline', 'auto', { timeout: BOOT });
    const onceSource = await source();
    expect(editorMockFadeDivClassCount(onceSource)).toBe(beforeDivClass);
    expect(await sourceClassAt(project, sceneKey)).toBe(beforeClasses[sceneKey]);
    const onceClasses = await carrierClasses(project, keys);
    const changedOnce = keys.filter(key => onceClasses[key] !== beforeClasses[key]);
    expect(changedOnce).toEqual(keys.filter(key => key !== sceneKey));
    await closeMotion(page);
    await plays.selectOption('scroll');
    await section.getByRole('button', { name: 'Edit group', exact: true }).click();
    await expect.poll(async () => JSON.stringify(await carrierClasses(project, keys)), {
      timeout: WRITE, intervals: [250, 500, 1000],
    }).toBe(JSON.stringify(beforeClasses));
    await expect.poll(async () => (await source()).split('[--sq-motion-play:once]').length - 1, { timeout: WRITE }).toBe(0);
    expect(editorMockFadeDivClassCount(await source())).toBe(beforeDivClass);
    expect(await fs.readFile(splitKeyframes.file, 'utf8')).toBe(splitKeyframes.text);
    expect(await authoredSplitStops(project)).toEqual(stops);
    expect(stops.length).toBe(7);
    const restored = await collectSiteInventory(preview(page));
    expect(restored.names).toEqual(SIX);
    expect(restored.box.timeline).toBe(cold.box.timeline);
    expect(restored.box.range).toBe(cold.box.range);
    expect(restored.scene.name).toBe(cold.scene.name);
    expect(restored.scene.timeline).toBe(cold.scene.timeline);
    expect(restored.scene.range).toBe(cold.scene.range);
    await expect(boxes()).toHaveCSS('animation-timeline', '--split', { timeout: BOOT });
    const afterSamples = await withDesignHeight(page, () => sampleTrack(preview(page), points));
    expect(afterSamples.step).toBe(beforeSamples.step);
    expect(afterSamples.range).toBe(beforeSamples.range);
    for (const row of beforeSamples.rows) {
      const after = afterSamples.rows.find(r => r.p === row.p);
      expect(after, `sample ${row.p}%`).toBeTruthy();
      expect(Math.abs(after.progress - row.progress), `progress ${row.p}%`).toBeLessThanOrEqual(0.01);
      expect(after.height, `scene height ${row.p}%`).toBe(row.height);
    }

    const viewport = page.locator('iframe[data-viewport]').first();
    const originalWidth = await viewport.evaluate(el => el.style.width);
    await viewport.evaluate(el => { el.style.width = '390px'; });
    await expect.poll(() => preview(page).locator('body').evaluate(() => innerWidth), { timeout: BOOT }).toBe(390);
    const mobile = await preview(page).locator('[data-split-track]').evaluate(track => {
      const box = track.querySelector('[class*=":animate-split-box"]');
      const stage = track.querySelector('[data-split-stage]');
      const css = el => getComputedStyle(el);
      return {
        width: innerWidth,
        narrow: matchMedia('(max-width: 1023px)').matches,
        split: track.getAnimations({ subtree: true })
          .filter(a => css(a.effect.target).animationTimeline === '--split').map(a => a.animationName),
        boxPosition: box ? css(box).position : null,
        boxDisplay: box ? css(box).display : null,
        boxName: box ? css(box).animationName : null,
        stagePosition: stage ? css(stage).position : null,
      };
    });
    expect(mobile.width).toBe(390);
    expect(mobile.narrow).toBe(true);
    expect(mobile.split).toEqual([]);
    expect(mobile.boxPosition).not.toBe('absolute');
    expect(mobile.stagePosition).not.toBe('sticky');
    expect(mobile.boxName === 'none' || !/split-box/.test(mobile.boxName ?? '')).toBe(true);
    await viewport.evaluate((el, width) => { el.style.width = width; }, originalWidth);
    await expect.poll(() => preview(page).locator('body').evaluate(() => innerWidth), { timeout: BOOT }).toBe(desktopWidth);

    const originalReduced = cold.reduced;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => preview(page).locator('body').evaluate(() =>
      matchMedia('(prefers-reduced-motion: reduce)').matches), { timeout: BOOT }).toBe(true);
    const reduced = await preview(page).locator('[data-split-track]').evaluate(track => {
      const box = track.querySelector('[class*=":animate-split-box"]');
      const stage = track.querySelector('[data-split-stage]');
      const css = el => getComputedStyle(el);
      const animated = [...track.querySelectorAll('[class*=":animate-"]')]
        .map(el => ({ name: css(el).animationName, timeline: css(el).animationTimeline }));
      return {
        width: innerWidth,
        reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
        split: track.getAnimations({ subtree: true })
          .filter(a => css(a.effect.target).animationTimeline === '--split').map(a => a.animationName),
        boxPosition: box ? css(box).position : null,
        stagePosition: stage ? css(stage).position : null,
        animated,
      };
    });
    expect(reduced.width).toBe(desktopWidth);
    expect(reduced.reduced).toBe(true);
    expect(reduced.split).toEqual([]);
    expect(reduced.boxPosition).not.toBe('absolute');
    expect(reduced.stagePosition).not.toBe('sticky');
    expect(reduced.animated.some(a => /split-box|split-t[123]|split-pause-in|scene-early/.test(a.name))).toBe(false);
    await page.emulateMedia({ reducedMotion: originalReduced ? 'reduce' : 'no-preference' });
    await expect.poll(() => preview(page).locator('body').evaluate(() =>
      matchMedia('(prefers-reduced-motion: reduce)').matches), { timeout: BOOT }).toBe(originalReduced);

    await page.getByTitle('Preview', { exact: true }).click();
    await expect(page.getByTitle('Exit preview (Esc)', { exact: true })).toBeVisible({ timeout: ACTION });
    await expect.poll(() => preview(page).locator('body').evaluate(() => innerWidth), { timeout: ACTION })
      .toBeGreaterThanOrEqual(1024);
    const pause = await preview(page).locator('[data-split-track]').evaluate(async track => {
      const control = track.querySelector('input[data-mock-pause]');
      if (!control) return { error: 'Missing pause control' };
      const frames = async (count = 3) => {
        for (let i = 0; i < count; i++) await new Promise(resolve => requestAnimationFrame(resolve));
      };
      const stage = track.querySelector('[data-split-stage]');
      scrollTo(0, scrollY + track.getBoundingClientRect().top - parseFloat(getComputedStyle(stage).top) + 0.9 * innerHeight);
      await frames(2);
      const roots = [...track.querySelectorAll('[inert]')];
      const read = () => roots.map((el, index) => ({
        index,
        play: getComputedStyle(el).getPropertyValue('--sqm-play').trim(),
        animations: el.getAnimations({ subtree: true }).map(a => ({ name: a.animationName, state: a.playState })),
      }));
      const before = read();
      control.click();
      await frames(3);
      const paused = read();
      const checkedPaused = control.checked;
      control.click();
      await frames(3);
      const resumed = read();
      return { before, paused, resumed, checkedPaused, checkedResumed: control.checked, scrollY, innerHeight };
    });
    expect(pause.error).toBeUndefined();
    expect(pause.checkedPaused).toBe(true);
    expect(pause.checkedResumed).toBe(false);
    expect(pause.before.length).toBeGreaterThan(0);
    const pausedIndexes = pause.paused
      .map((entry, i) => entry.play === 'paused' && pause.before[i]?.play !== 'paused' ? i : -1)
      .filter(i => i >= 0);
    expect(pausedIndexes.length).toBeGreaterThan(0);
    expect(pausedIndexes.every(i => pause.resumed[i]?.play !== 'paused')).toBe(true);
    const flat = reads => reads.flatMap(root => root.animations);
    const anims = [...flat(pause.before), ...flat(pause.paused), ...flat(pause.resumed)];
    const transitions = [...new Set(anims.map(a => a.name))].filter(name => name && name !== 'none'
      && flat(pause.before).some(a => a.name === name && a.state === 'running')
      && flat(pause.paused).some(a => a.name === name && a.state === 'paused')
      && flat(pause.resumed).some(a => a.name === name && a.state === 'running'));
    expect(transitions.length).toBeGreaterThan(0);

    const triggers = await preview(page).locator('body').evaluate(() => [...document.querySelectorAll('[data-sq-source]')]
      .flatMap(el => {
        const classes = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
        const animate = classes.filter(c => /(?:^|:)animate-[A-Za-z0-9_-]+$/.test(c));
        if (!animate.length) return [];
        const computed = getComputedStyle(el).animationName;
        const names = computed === 'none' ? [] : computed.split(',').map(s => s.trim());
        return animate.flatMap(token => {
          const utility = token.slice(token.lastIndexOf('animate-'));
          const keyframe = utility === 'animate-fx-scene-early' ? 'sqm-fx-scene-early' : utility.replace(/^animate-/, '');
          if (names.includes(keyframe)) return [];
          return [{
            file: el.getAttribute('data-sq-source'),
            animation: utility,
            reason: `not in computed animation-name (${computed})`,
          }];
        });
      }));
    console.log('[motion-site]', JSON.stringify({
      width: cold.width, names: cold.names, fonts: coldFonts.loaded.length,
      stops, samples: beforeSamples.rows.length, mobile: mobile.split.length,
      reduced: reduced.split.length, pause: transitions.length, unsupported: triggers.length,
    }));
    await info.attach('motion-site-inventory.json', {
      body: JSON.stringify({
        cold, reloaded, fonts: coldFonts, fontsAfter, stops,
        beforeSamples, afterSamples, mobile, reduced, pause, unsupported: triggers,
        carriers: { keys, before: beforeClasses, once: onceClasses, changedOnce },
      }, null, 2),
      contentType: 'application/json',
    });
  } finally {
    await cleanup(app, temp);
  }
});
