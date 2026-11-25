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
  it('text kept as written (pre, pre-line) goes out as a string expression, so HTML compression keeps its newlines', () => {
    expect(renderNode({ tag: 'pre', attrs: {}, classes: [], children: ['if (a) {\n  b();\n}'] }, 0))
      .toBe('<pre>{"if (a) {\\n  b();\\n}"}</pre>');
  });
  it('adds no formatting whitespace inside an element that keeps whitespace, or below it', () => {
    const code = { tag: 'code', attrs: {}, classes: [], children: ['x'] };
    expect(renderNode({ tag: 'pre', attrs: {}, classes: [], children: [code] }, 1)).toBe('  <pre><code>x</code></pre>');
    const block = (classes: string[]) => ({ tag: 'div', attrs: {}, classes, children: [{ tag: 'div', attrs: {}, classes: [], children: [{ ...code }] }] });
    expect(renderNode(block(['whitespace-pre-line']), 0)).toBe('<div class="whitespace-pre-line"><div><code>x</code></div></div>');
    expect(renderNode(block([]), 0)).toBe('<div>\n  <div>\n    <code>x</code>\n  </div>\n</div>');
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
    expect(paths).toEqual(expect.arrayContaining(['src/pages/index.astro', 'src/pages/about/index.astro', 'src/layouts/SiteLayout.astro',
      'src/styles/wp-fonts.css', 'src/styles/wp-base.css', 'public/fonts/x.woff2', 'tailwind.config.mjs']));
    expect(paths.some((p) => p.startsWith('public/wp-assets/') && p.endsWith('.png'))).toBe(true);
    expect(paths).not.toContain('../evil');
    expect(text(entries, 'astro.config.mjs')).toContain('markdown: { syntaxHighlight: false, smartypants: false, gfm: false }');
    expect(text(entries, 'tailwind.config.mjs')).toContain('corePlugins: { preflight: false }');
    expect(text(entries, 'astro.config.mjs')).toContain('tailwind()'); // its injected @tailwind directives carry the utilities
    expect(text(entries, 'src/pages/index.astro')).toContain("import SiteLayout from '../layouts/SiteLayout.astro';");
    expect(text(entries, 'src/pages/about/index.astro')).toContain("import SiteLayout from '../../layouts/SiteLayout.astro';");
    expect(text(entries, 'src/pages/index.astro')).toContain('<h1>Hello</h1>');
    expect(text(entries, 'src/styles/wp-base.css')).toContain('box-sizing: border-box');
  });

  it('shared header and footer become components inside the site layout; pages keep only their content', () => {
    const page = (url: string, text: string) => ({ url, ir: { ...makeIr([{ tag: 'body', children: [1, 3, 4] },
      { tag: 'nav', children: [2] }, { tag: 'a', parent: 1, attrs: { href: 'https://ex.com/' }, children: ['Home'] },
      { tag: 'main', children: [text] }, { tag: 'footer', children: ['© 2026'] }]), url } });
    const entries = buildProject([page('https://ex.com/', 'one'), page('https://ex.com/a/', 'two'), page('https://ex.com/b/', 'three')], [],
      { css: '', files: [] });
    expect(text(entries, 'src/components/SiteHeader.astro')).toContain('<a href="/">Home</a>');
    expect(text(entries, 'src/components/SiteFooter.astro')).toContain('© 2026');
    const layout = text(entries, 'src/layouts/SiteLayout.astro');
    expect(layout).toContain("import SiteHeader from '../components/SiteHeader.astro';");
    expect(layout).toMatch(/<SiteHeader \/>\s*<slot \/>\s*<SiteFooter \/>/);
    expect(layout).toContain('interface Props {');
    const home = text(entries, 'src/pages/index.astro');
    expect(home).toContain('<main>one</main>');
    expect(home).not.toContain('© 2026');
  });

  it('a page’s own parts beside the wrapper go to a named layout slot there', () => {
    const page = (url: string, text: string, bar = false) => ({ url, ir: { ...makeIr([{ tag: 'body', children: bar ? [1, 5] : [1] },
      { tag: 'div', attrs: { id: 'page' }, children: [2, 3, 4] }, { tag: 'nav', parent: 1, children: ['Menu'] },
      { tag: 'main', parent: 1, children: [text] }, { tag: 'footer', parent: 1, children: ['© 2026'] },
      { tag: 'div', attrs: { id: 'bar' }, children: ['Older posts'] }]), url } });
    const entries = buildProject([page('https://ex.com/', 'one', true), page('https://ex.com/a/', 'two'), page('https://ex.com/b/', 'three')], [],
      { css: '', files: [] });
    expect(text(entries, 'src/layouts/SiteLayout.astro')).toMatch(/<SiteFooter \/>\s*<\/div>\s*<slot name="after-0" \/>\s*<\/body>/);
    expect(text(entries, 'src/pages/index.astro')).toContain('<div id="bar" slot="after-0">Older posts</div>');
    expect(text(entries, 'src/pages/a/index.astro')).not.toContain('slot=');
  });

  it('collects background images as assets', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'div', style: { 'background-image': six('url("https://ex.com/bg.jpg")') } }]);
    expect(collectAssetUrls([{ ...ir, assets: ['https://ex.com/a.png', 'data:x'] }])).toEqual(['https://ex.com/a.png', 'https://ex.com/bg.jpg']);
  });
});
