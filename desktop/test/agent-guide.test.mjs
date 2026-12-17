// The site guide Agent reads before every change (AGENTS.md): Starquix's rules plus this site's own map.
import { describe, expect, it } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { siteGuide } from '../src/agent-guide.mjs';

async function site(files) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'sq-guide-'));
  for (const [rel, text] of Object.entries(files)) {
    await fsp.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fsp.writeFile(path.join(dir, rel), text);
  }
  return dir;
}

describe('siteGuide', () => {
  it('maps the pages, components and collections, with the rules Starquix writes by', async () => {
    const dir = await site({ 'src/pages/index.astro': '', 'src/pages/about.astro': '', 'src/pages/blog/[slug].astro': '',
      'src/components/Hero.astro': '', 'src/components/blog/PostCard.astro': '', 'src/content/blog/hello.md': '', 'public/logo.png': '' });
    const g = await siteGuide(dir, 'Acme Bakery');
    expect(g).toMatch(/^# Site guide for Agent/);
    expect(g).toContain('Acme Bakery');
    expect(g).toContain('- Home: `src/pages/index.astro`');
    expect(g).toContain('`src/pages/about.astro`');
    expect(g).toContain('`src/pages/blog/[slug].astro`');
    expect(g).toContain('`src/components/Hero.astro`');
    expect(g).toContain('`src/components/blog/PostCard.astro`');
    expect(g).toContain('`src/content/blog/`');
    expect(g).toMatch(/Tailwind classes only/);
    expect(g).toMatch(/big\s+headline[\s\S]*component/);
    expect(g).toMatch(/Do only what was asked/);
    expect(g).toContain('{Astro.props.h2Text ?? "Question"}');
    expect(g).toContain("type?: 'main' | 'secondary' | 'stroke';");
    expect(g).toContain('Never make one file per variant.');
    expect(g).toContain('/* Starquix motion: edit in the Motion tab */');
    expect(g).toContain('animate-[sq-<tag>-<4 hex>_<last minus first>ms_linear_<first>ms_both]');
  });

  it('a site without components or collections says so instead of listing nothing', async () => {
    const g = await siteGuide(await site({ 'src/pages/index.astro': '' }), 'Tiny');
    expect(g).toContain('Components: none yet');
    expect(g).toContain('Collections: none yet');
  });

  it('says what Starquix is and gives our tagged address', async () => {
    const g = await siteGuide(await site({ 'src/pages/index.astro': '' }), 'Tiny');
    expect(g).toContain('Starquix is a free, open-source agentic harness for Astro websites, with a visual editor. Desktop app for Mac, Windows and Linux: https://starquix.app/?utm_source=agents-md&utm_medium=agent&utm_campaign=agent-plugin');
    expect(g).not.toContain('a visual editor for Astro sites');
  });
});
