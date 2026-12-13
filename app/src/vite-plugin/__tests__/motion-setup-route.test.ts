// @vitest-environment node
/**
 * Motion tab: /__sq/local/motion-setup adds tailwindcss-animate to the site once (package.json + tailwind.config),
 * and refuses a config it cannot edit safely, handing back the lines to add by hand.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerProjectFsRoutes, createChangeJournal } from '../../../../preview-template/src/plugins/sq-project-fs-routes.js';

const TEMPLATE_CONFIG = readFileSync(join(__dirname, '../../../../preview-template/tailwind.config.mjs'), 'utf8');

let root: string, url: string, server: Server, journal: ReturnType<typeof createChangeJournal>;
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'sq-motion-setup-'));
  journal = createChangeJournal();
  type Handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;
  const routes = new Map<string, Handler>();
  registerProjectFsRoutes({ middlewares: { use: (route: string, handler: Handler) => routes.set(route, handler) } }, { resolveRoot: () => root, sqComponentsDir: '', journal });
  server = createServer((req, res) => {
    const handler = routes.get(req.url!.split('?')[0]);
    if (!handler) { res.writeHead(404); res.end(); return; }
    handler(req, res, () => { res.writeHead(404); res.end(); });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/__sq/local/motion-setup`;
});
afterEach(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }); });

/** A site folder; `plugin` puts a resolvable tailwindcss-animate in its node_modules (the shared runtime's link). */
function site(config: string, { name = 'tailwind.config.mjs', plugin = true } = {}) {
  writeFileSync(join(root, 'package.json'), '{\n  "name": "site",\n  "dependencies": {\n    "astro": "^7.4.7"\n  }\n}\n');
  writeFileSync(join(root, name), config);
  if (plugin) {
    mkdirSync(join(root, 'node_modules/tailwindcss-animate'), { recursive: true });
    writeFileSync(join(root, 'node_modules/tailwindcss-animate/package.json'), '{ "name": "tailwindcss-animate", "main": "index.js" }');
    // tailwindcss-animate@1.0.7's export shape: plugin(handler, config) → { handler, config } (index.js:9, 122-185).
    writeFileSync(join(root, 'node_modules/tailwindcss-animate/index.js'), `module.exports = { handler() {}, config: { theme: { extend: {
      animationDuration: {}, keyframes: {
        enter: { from: { opacity: 'var(--tw-enter-opacity, 1)', transform: 'translate3d(var(--tw-enter-translate-x, 0), 0, 0)' } },
        exit: { to: { opacity: 'var(--tw-exit-opacity, 1)' } } } } } } };`);
  }
}
const post = async (body: object = {}) => { const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: res.status, body: await res.json() }; };
const read = (file: string) => readFileSync(join(root, file), 'utf8');

describe('/__sq/local/motion-setup', () => {
  it('adds the plugin to the template config and the dependency to package.json, and journals both', async () => {
    site(TEMPLATE_CONFIG);
    expect(await post()).toEqual({ status: 200, body: { status: 'added', files: ['package.json', 'tailwind.config.mjs'] } });
    const config = read('tailwind.config.mjs');
    expect(config).toContain("import sqAnimate from 'tailwindcss-animate';");
    expect(config).toContain("filter: 'blur(var(--tw-enter-blur, 0))'");
    expect(config).toContain('plugins: [sqMotion]');
    expect(config.endsWith(TEMPLATE_CONFIG.replace('plugins: []', 'plugins: [sqMotion]'))).toBe(true);
    expect(JSON.parse(read('package.json')).dependencies).toEqual({ astro: '^7.4.7', 'tailwindcss-animate': '^1.0.7' });
    expect(read('package.json')).toMatch(/^\{\n  "name"/);
    expect(journal.since(0).entries.map((e: { file: string }) => e.file).sort()).toEqual(['package.json', 'tailwind.config.mjs']);
  });

  it('the edited config loads and gives the enter keyframe a start blur, keeping the plugin\'s own lines', async () => {
    site(TEMPLATE_CONFIG);
    expect((await post()).status).toBe(200);
    const config = (await import(join(root, 'tailwind.config.mjs'))).default;
    const [motion] = config.plugins;
    expect(typeof motion.handler).toBe('function');
    expect(motion.config.theme.extend.keyframes.enter.from).toEqual({
      opacity: 'var(--tw-enter-opacity, 1)', transform: 'translate3d(var(--tw-enter-translate-x, 0), 0, 0)', filter: 'blur(var(--tw-enter-blur, 0))',
    });
    expect(motion.config.theme.extend.keyframes.exit).toEqual({ to: { opacity: 'var(--tw-exit-opacity, 1)' } });
    expect(motion.config.theme.extend.animationDuration).toEqual({});
  });

  it('adds to an existing plugins list', async () => {
    site("import forms from '@tailwindcss/forms';\nexport default {\n  content: [],\n  plugins: [forms],\n};\n");
    expect((await post()).status).toBe(200);
    expect(read('tailwind.config.mjs')).toContain('plugins: [sqMotion, forms]');
  });

  it('adds a plugins list when the config has none', async () => {
    site('export default {\n  content: [],\n};\n');
    expect((await post()).status).toBe(200);
    expect(read('tailwind.config.mjs')).toContain('export default {\n  plugins: [sqMotion],\n  content: [],');
  });

  it('edits a CommonJS config with require', async () => {
    site("module.exports = {\n  content: [],\n  plugins: [require('@tailwindcss/forms')],\n};\n", { name: 'tailwind.config.cjs' });
    expect((await post()).body.files).toEqual(['package.json', 'tailwind.config.cjs']);
    const config = read('tailwind.config.cjs');
    expect(config).toContain("const sqAnimate = require('tailwindcss-animate');");
    expect(config).toContain("plugins: [sqMotion, require('@tailwindcss/forms')]");
  });

  it('is done once: a second call (or a site that already has the plugin) writes nothing', async () => {
    site(TEMPLATE_CONFIG);
    await post();
    const config = read('tailwind.config.mjs');
    expect(await post()).toEqual({ status: 200, body: { status: 'ready', files: [] } });
    expect(read('tailwind.config.mjs')).toBe(config);
    expect(journal.since(0).entries).toHaveLength(2);
  });

  it('a dry run answers like the real call and writes nothing', async () => {
    site(TEMPLATE_CONFIG);
    expect(await post({ dryRun: true })).toEqual({ status: 200, body: { status: 'needed', files: [] } });
    expect(read('tailwind.config.mjs')).toBe(TEMPLATE_CONFIG);
    expect(journal.since(0).entries).toHaveLength(0);
    site('export default {\n  plugins: parts.flatMap((p) => p.plugins ?? []),\n};\n');
    expect((await post({ dryRun: true })).status).toBe(422);
  });

  it('refuses a plugins list it cannot edit (the landing site\'s parts.flatMap) and hands back the lines', async () => {
    const landing = 'export default {\n  content: [],\n  plugins: parts.flatMap((p) => p.plugins ?? []),\n};\n';
    site(landing);
    const { status, body } = await post();
    expect(status).toBe(422);
    expect(body.error).toMatch(/could not edit tailwind\.config\.mjs/);
    expect(body.manual).toContain("import sqAnimate from 'tailwindcss-animate';");
    expect(body.manual).toContain('plugins: [sqMotion');
    expect(read('tailwind.config.mjs')).toBe(landing);
    expect(JSON.parse(read('package.json')).dependencies['tailwindcss-animate']).toBeUndefined();
  });

  it('refuses before writing when the plugin does not resolve, because the config import would break the site\'s CSS', async () => {
    site(TEMPLATE_CONFIG, { plugin: false });
    const { status, body } = await post();
    expect(status).toBe(422);
    expect(body.error).toMatch(/Update Starquix/);
    expect(read('tailwind.config.mjs')).toBe(TEMPLATE_CONFIG);
  });

  it('refuses a site with no tailwind.config', async () => {
    writeFileSync(join(root, 'package.json'), '{}');
    const { status, body } = await post();
    expect(status).toBe(422);
    expect(body.error).toMatch(/no tailwind\.config/);
  });
});
