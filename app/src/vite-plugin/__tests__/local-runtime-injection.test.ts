/**
 * Regression 2026-08-04 — the local runtime must not be disarmed by a page
 * that already loads `/scripts/bridge.js`.
 *
 * The injector used ONE guard for two different payloads: the deduped
 * `bridge.js` <script>, and the local runtime (the `__SQ_LOCAL_MODE__` marker
 * plus the write-bridge module) that nothing else can supply. A layout copied
 * from preview-template carries `<script is:inline src="/scripts/bridge.js">`
 * verbatim, so opening such a project in local mode silently produced:
 *
 *   - `window.__SQ_LOCAL_MODE__` undefined → `IFrameBridge.resolvePlacement()`
 *     returns '' → EVERY element key loses its `~p…` placement segment → a
 *     class edit on one page repainted the same element on every other page
 *     and in the master view (the task-149 defect, in full);
 *   - `window.__SQ_WRITE_*` undefined → Push wrote nothing, with no toast and
 *     no cleared badge.
 *
 * Measured on real `astro dev` 4.16.19 bytes before the fix: 0 occurrences of
 * `__SQ_LOCAL_MODE__` in the response for a page whose layout carried the tag,
 * 1 for an otherwise identical page without it.
 */
import { describe, it, expect } from 'vitest';
// eslint-disable-next-line import/no-relative-packages -- cross-tree import, same pattern as snapshot-parity
// @ts-expect-error plain-JS preview-template plugin, no types
import { armLocalRuntimeHtml, WRITE_BRIDGE_ID } from '../../../../preview-template/src/plugins/sq-source-plugin.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { IFRAME_BRIDGE_SCRIPT } from '@/bridge/IFrameBridgeScript';

const arm = armLocalRuntimeHtml as (html: string, screens?: Record<string, string> | null) => string;
const bridgeTags = (html: string) => html.split('src="/scripts/bridge.js"').length - 1;

const PAGE_WITH_OWN_BRIDGE =
  '<html><head><title>t</title></head><body><main>x</main>' +
  '<script src="/scripts/bridge.js"></script></body></html>';
const PAGE_WITHOUT = '<html><head><title>t</title></head><body><main>x</main></body></html>';

describe('armLocalRuntimeHtml', () => {
  it('arms local mode even when the page already loads /scripts/bridge.js', () => {
    const out = arm(PAGE_WITH_OWN_BRIDGE);
    expect(out).toContain('window.__SQ_LOCAL_MODE__=true');
    expect(out).toContain(WRITE_BRIDGE_ID);
  });

  it('does not load bridge.js twice when the page carries its own tag', () => {
    expect(bridgeTags(PAGE_WITH_OWN_BRIDGE)).toBe(1);
    expect(bridgeTags(arm(PAGE_WITH_OWN_BRIDGE))).toBe(1);
  });

  it('adds bridge.js when the page has none', () => {
    expect(bridgeTags(arm(PAGE_WITHOUT))).toBe(1);
    expect(arm(PAGE_WITHOUT)).toContain('window.__SQ_LOCAL_MODE__=true');
  });

  it('injects before </head> so the marker precedes a body-level bridge tag', () => {
    const out = arm(PAGE_WITH_OWN_BRIDGE);
    expect(out.indexOf('__SQ_LOCAL_MODE__')).toBeLessThan(out.indexOf('</head>'));
  });

  it('falls back to prefixing when the page has no </head>', () => {
    const out = arm('<div>fragment</div>');
    expect(out.startsWith('<style>')).toBe(true);
    expect(out).toContain('window.__SQ_LOCAL_MODE__=true');
    expect(out.endsWith('<div>fragment</div>')).toBe(true);
  });

  it('is idempotent — a second pass adds nothing', () => {
    const once = arm(PAGE_WITHOUT);
    expect(arm(once)).toBe(once);
  });

  it('carries the media placeholder style with the rest of the runtime', () => {
    expect(arm(PAGE_WITH_OWN_BRIDGE)).toContain("[data-sq-media='true']");
  });

  // A4/A5 (2026-11-10): without a cross-document view transition Chromium showed ONE blank canvas
  // frame between a new document's commit and first paint (page switch, boundary). The opt-in must
  // be in <head> of BOTH documents at first render; the no-animation rule is scoped to our type so a
  // site's own (astro:transitions) animations are untouched.
  it('opts every page into the paint-hold view transition, in <head>, scoped to its own type', () => {
    const out = arm(PAGE_WITHOUT);
    const hold = out.indexOf('@view-transition{navigation:auto;types:sq-hold}');
    expect(hold).toBeGreaterThan(-1);
    expect(hold).toBeLessThan(out.indexOf('</head>'));
    expect(out).toContain('html:active-view-transition-type(sq-hold)::view-transition-old(*)');
    expect(out).not.toMatch(/(^|[}>])::view-transition-(group|old|new)\(\*\)/); // never unscoped
  });
});

// A project's own breakpoints (its Tailwind `theme.screens`): the canvas's live class engine must use them, or a class
// it writes at its built-in widths (`md:` from 768) lands on top of the project's CSS, where `md:` may start elsewhere
// and other names exist (`w600:`) — a WordPress import's copy rendered 80 % off on the canvas while its build was exact.
describe('the project’s breakpoints reach the canvas', () => {
  const screens = { w600: '600px', sm: '701px', md: '783px' };

  it('armLocalRuntimeHtml hands them to the page before the bridge loads; a project with none adds nothing', () => {
    const out = arm(PAGE_WITHOUT, screens);
    expect(out).toContain(`<script>window.__SQ_SCREENS__=${JSON.stringify(screens)}</script>`);
    expect(out.indexOf('__SQ_SCREENS__')).toBeLessThan(out.indexOf('/scripts/bridge.js'));
    expect(arm(out, screens)).toBe(out); // idempotent
    expect(arm(PAGE_WITHOUT)).not.toContain('__SQ_SCREENS__');
    expect(arm(PAGE_WITHOUT, null)).not.toContain('__SQ_SCREENS__');
    expect(arm(PAGE_WITHOUT, { md: '</script><script>alert(1)//' })).not.toContain('</script><script>alert'); // a value can't close the tag
  });

  it('projectScreens reads them from the project’s Tailwind config; no config, no screens or a broken one: none', async () => {
    // In Node itself, as the dev server runs it: the test runner's own module loader doesn't import a file by address.
    const plugin = pathToFileURL(resolve(process.cwd(), '../preview-template/src/plugins/sq-source-plugin.js')).href;
    const read = (root: string): Record<string, string> | null => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
      `const { projectScreens } = await import(${JSON.stringify(plugin)}); console.log(JSON.stringify(await projectScreens(${JSON.stringify(root)})));`],
    { encoding: 'utf8' }).trim().split('\n').pop()!);
    const dir = await mkdtemp(join(tmpdir(), 'sq-screens-'));
    try {
      expect(read(dir)).toBeNull();
      await writeFile(join(dir, 'tailwind.config.mjs'), `export default { theme: { screens: ${JSON.stringify(screens)}, extend: {} } };`);
      expect(read(dir)).toEqual(screens);
      await writeFile(join(dir, 'tailwind.config.mjs'), 'export default { theme: { extend: {} } };');
      expect(read(dir)).toBeNull();
      await writeFile(join(dir, 'tailwind.config.mjs'), `export default { theme: { screens: { md: { min: '700px' }, lg: '1000px' } } };`);
      expect(read(dir)).toBeNull(); // a shape the canvas engine isn't given: its own widths
      await writeFile(join(dir, 'tailwind.config.mjs'), 'export default {');
      expect(read(dir)).toBeNull();
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 30_000);

  it('the bridge gives them to the live engine', () => {
    expect(IFRAME_BRIDGE_SCRIPT).toMatch(/tailwind\.config = \{[^;]*window\.__SQ_SCREENS__[^;]*\};/);
  });
});
