import { describe, it, expect } from 'vitest';
import { buildProject, collectAssetUrls, pagePath, renderNode, routeOf } from '../emit';
import { validateAstroFolder } from '@/services/projectImport/createFilesTruthProject';
import { makeIr, six } from './fixtures';

const text = (entries: Array<{ path: string; content: Uint8Array }>, path: string) =>
  new TextDecoder().decode(entries.find((e) => e.path === path)?.content);

describe('paths', () => {
  it.each([
    ['https://ex.com/', 'src/pages/index.astro', '/'],
    ['https://ex.com/about/', 'src/pages/about/index.astro', '/about/'],
    ['https://ex.com/a/b', 'src/pages/a/b/index.astro', '/a/b/'],
    ['https://ex.com/%C3%BCber/', 'src/pages/-ber/index.astro', '/-ber/'],
  ])('%s → %s', (url, file, route) => {
    expect(pagePath(url)).toBe(file);
    expect(routeOf(url)).toBe(route);
  });
});

describe('renderNode', () => {
  it('keeps inline content on one line and escapes Astro-significant text', () => {
    expect(renderNode({ tag: 'p', attrs: {}, classes: ['pt-[8px]'], children: ['a {b} <c> ', { tag: 'strong', attrs: {}, classes: [], children: ['x'] }, '.'] }, 1))
      .toBe('  <p class="pt-[8px]">a &#123;b&#125; &lt;c&gt; <strong>x</strong>.</p>');
  });
  it('puts block children on their own lines; void tags self-close', () => {
    expect(renderNode({ tag: 'div', attrs: {}, classes: [], children: [{ tag: 'img', attrs: { src: '/x.png', alt: '' }, classes: ['w-full'], children: [] }] }, 0))
      .toBe('<div>\n  <img src="/x.png" alt="" class="w-full" />\n</div>');
  });
});

describe('buildProject', () => {
  it('writes an Astro + Tailwind project the importer accepts', () => {
    const home = makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: ['Hello'], style: { 'box-sizing': six('border-box') } }]);
    const about = { ...makeIr([{ tag: 'body', children: [1] }, { tag: 'p', children: ['About'] }]), url: 'https://ex.com/about/' };
    const entries = buildProject(
      [{ url: 'https://ex.com/', ir: home }, { url: 'https://ex.com/about/', ir: about }],
      [{ url: 'https://ex.com/a.png', bytes: new Uint8Array([1]) }, { url: 'https://ex.com/gone.png', bytes: null }],
      { css: '@font-face{}', files: [{ path: 'public/fonts/x.woff2', bytes: new Uint8Array([2]) }, { path: '../evil', bytes: new Uint8Array([3]) }] },
    );
    const paths = entries.map((e) => e.path);
    expect(validateAstroFolder(entries)).toEqual({ ok: true });
    expect(paths).toEqual(expect.arrayContaining(['src/pages/index.astro', 'src/pages/about/index.astro', 'src/layouts/WpPage.astro',
      'src/styles/wp-fonts.css', 'src/styles/wp-base.css', 'public/fonts/x.woff2', 'tailwind.config.mjs']));
    expect(paths.some((p) => p.startsWith('public/wp-assets/') && p.endsWith('.png'))).toBe(true);
    expect(paths).not.toContain('../evil');
    expect(text(entries, 'tailwind.config.mjs')).toContain('corePlugins: { preflight: false }');
    expect(text(entries, 'astro.config.mjs')).toContain('tailwind()'); // its injected @tailwind directives carry the utilities
    expect(text(entries, 'src/pages/index.astro')).toContain("import WpPage from '../layouts/WpPage.astro';");
    expect(text(entries, 'src/pages/about/index.astro')).toContain("import WpPage from '../../layouts/WpPage.astro';");
    expect(text(entries, 'src/pages/index.astro')).toContain('<h1>Hello</h1>');
    expect(text(entries, 'src/styles/wp-base.css')).toContain('box-sizing: border-box');
  });

  it('collects background images as assets', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'div', style: { 'background-image': six('url("https://ex.com/bg.jpg")') } }]);
    expect(collectAssetUrls([{ ...ir, assets: ['https://ex.com/a.png', 'data:x'] }])).toEqual(['https://ex.com/a.png', 'https://ex.com/bg.jpg']);
  });
});
