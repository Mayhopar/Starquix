/** A component marked as deleted stays in the scan, says so, and leaves its component page's list. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanComponents } from '../../../../../preview-template/src/plugins/sq-project-fs.js';
import { withDeletedMark } from '@/services/durableEdits/deletedMark';

const CARD = '---\nconst { class: className } = Astro.props;\n---\n<p class:list={["p-1", className]}>Card</p>\n';
const HERO = '---\n---\n<h1>// @sq-deleted</h1>\n';
const LAB = `---
import Card from '../components/Card.astro';
import Hero from '../components/Hero.astro';
// @sq-page-name Lab
// @sq-main Card
---
<div class="relative w-full min-h-screen">
  <Card class="absolute left-[80px] top-[60px]" />
  <Hero />
</div>
`;
// Stored markup that looks like what the scan reads from a component's own code.
const MAIN = { page: 'src/component-pages/Lab.astro', markup: "<Card label='@category Odd'><slot name='x' /><slot /></Card>" };
let dir: string;
const put = (file: string, text: string) => writeFileSync(join(dir, file), text);
const row = async (path: string) => (await scanComponents(dir)).find(c => c.path === path)! as unknown as Record<string, unknown>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sq-deleted-'));
  mkdirSync(join(dir, 'src/components'), { recursive: true });
  mkdirSync(join(dir, 'src/component-pages'), { recursive: true });
  put('package.json', '{}');
  put('src/components/Card.astro', CARD);
  put('src/components/Hero.astro', HERO);
  put('src/component-pages/Lab.astro', LAB);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('scanComponents and the mark', () => {
  it('without marks no row has the key and the page lists both', async () => {
    expect((await scanComponents(dir)).some(c => 'deleted' in c)).toBe(false);
    expect((await row('src/component-pages/Lab.astro')).components).toEqual(['src/components/Card.astro', 'src/components/Hero.astro']);
  });

  it.each([['LF', CARD], ['CRLF', CARD.replace(/\n/g, '\r\n')], ['BOM', `\uFEFF${CARD}`], ['no frontmatter', '<p>Card</p>\n']])('a marked file (%s) is deleted, and nothing else in its row changes', async (_name, source) => {
    put('src/components/Card.astro', source);
    const before = await row('src/components/Card.astro');
    for (const main of [MAIN, null]) {
      put('src/components/Card.astro', withDeletedMark(source, main));
      const after = await row('src/components/Card.astro');
      expect(after.deleted).toBe(true);
      const { deleted: _deleted, html, ...rest } = after;
      const { html: htmlBefore, ...restBefore } = before;
      expect(rest).toEqual(restBefore);
      if (!source.startsWith('\uFEFF')) expect(html).toBe(htmlBefore);
      expect((await scanComponents(dir)).filter(c => 'deleted' in c)).toHaveLength(1);
      expect((await row('src/component-pages/Lab.astro')).components).toEqual(['src/components/Hero.astro']);
    }
  });
});
