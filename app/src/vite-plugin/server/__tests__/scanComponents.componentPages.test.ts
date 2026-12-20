/** Component pages (2026-12-18): Assets lists a component page as one row and
 *  nests the components only it renders; nothing else changes. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanComponents } from '../../../../../preview-template/src/plugins/sq-project-fs.js';

let dir: string;
const write = (file: string, source: string) => {
  mkdirSync(join(dir, file, '..'), { recursive: true });
  writeFileSync(join(dir, file), source);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sq-component-pages-'));
  write('package.json', JSON.stringify({ dependencies: { astro: '^5' } }));
  write('src/component-pages/ComponentPage1.astro',
    "---\nimport Section from '../components/Section.astro';\n---\n<Section />\n<p>Plain</p>\n");
  write('src/components/Section.astro', '---\n---\n<section>Card</section>\n');
  write('src/components/Header.astro', '---\n---\n<header>Header</header>\n');
  write('src/pages/index.astro', "---\nimport Header from '../components/Header.astro';\n---\n<Header />\n");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('scanComponents with a component page', () => {
  it('lists the page with its component, and keeps page-used components at the root', async () => {
    const scanned = await scanComponents(dir);
    const page = scanned.find(c => c.path === 'src/component-pages/ComponentPage1.astro');
    expect(scanned.map(c => c.path)).toContain('src/components/Section.astro');
    expect(page).toMatchObject({ componentPage: true, name: 'ComponentPage1', components: ['src/components/Section.astro'] });
    expect(scanned.map(c => c.path)).toContain('src/components/Header.astro');
  });

  it('keeps a component at the root when a site page renders it too', async () => {
    write('src/pages/about.astro', "---\nimport Section from '../components/Section.astro';\n---\n<Section />\n");
    const page = (await scanComponents(dir)).find(c => c.path === 'src/component-pages/ComponentPage1.astro');
    expect(page?.components).toEqual([]);
  });

  it('never lists a component page as a site page', async () => {
    const { discoverLocalPages } = await import('../../../../../preview-template/src/plugins/sq-project-fs.js');
    expect(discoverLocalPages(dir).map(p => p.file)).toEqual(['src/pages/index.astro']);
  });
});
