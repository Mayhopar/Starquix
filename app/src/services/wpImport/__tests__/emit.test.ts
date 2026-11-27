import { describe, it, expect } from 'vitest';
import { buildProject, collectAssetUrls, pagePath, renderNode, routeOf } from '../emit';
import { validateAstroFolder } from '@/services/projectImport/createFilesTruthProject';
import { readPageSeo, readSiteHead, readStructuredData } from '@/store/seo/headSeo';
import { readSiteConfig } from '@/store/seo/siteConfig';
import type { Loss } from '../report';
import type { WpIr } from '../types';
import { makeIr, six } from './fixtures';

const text = (entries: Array<{ path: string; content: Uint8Array }>, path: string) =>
  new TextDecoder().decode(entries.find((e) => e.path === path)?.content);

describe('paths', () => {
  it.each([
    ['https://ex.com/', 'src/pages/index.astro', '/'],
    ['https://ex.com/about/', 'src/pages/about/index.astro', '/about/'],
    ['https://ex.com/a/b', 'src/pages/a/b/index.astro', '/a/b/'],
    ['https://ex.com/%C3%BCber/', 'src/pages/über/index.astro', '/über/'],                  // letters of any script stay: the address must not change
    ['https://ex.com/%D0%BE-%D0%BD%D0%B0%D1%81/', 'src/pages/о-нас/index.astro', '/о-нас/'],
    ['https://ex.com/_a%5Bb%5D%3Fc/', 'src/pages/-a-b--c/index.astro', '/-a-b--c/'],            // only what a route file can't carry becomes -
  ])('%s → %s', (url, file, route) => {
    expect(pagePath(url)).toBe(file);
    expect(routeOf(url)).toBe(route);
  });
  it('a site that lives in a folder of its address: routes and files are told from that folder (growth ledger, H11)', () => {
    expect([routeOf('https://ex.com/shop/', '/shop/'), routeOf('https://ex.com/shop/tents/', '/shop/')]).toEqual(['/', '/tents/']);
    expect([pagePath('https://ex.com/shop/', '/shop/'), pagePath('https://ex.com/shop/tents/', '/shop/')]).toEqual(['src/pages/index.astro', 'src/pages/tents/index.astro']);
    expect(routeOf('https://ex.com/about/', '/shop/')).toBe('/about/'); // a page outside the folder keeps its whole path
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

  it('a site in a folder is a site of its own: its home is the copy’s home, its links lead to the copy’s pages', () => {
    const page = (url: string, to: string) => ({ url, ir: { ...makeIr([{ tag: 'body', children: [1] }, { tag: 'a', attrs: { href: to }, children: ['go'] }]), url } });
    const entries = buildProject([page('https://ex.com/shop/', 'https://ex.com/shop/tents/'), page('https://ex.com/shop/tents/', 'https://ex.com/shop/')], [],
      { css: '', files: [] }, { url: 'https://ex.com/shop/', sitemap: false });
    expect(entries.map((e) => e.path).filter((f) => f.startsWith('src/pages/')).sort()).toEqual(['src/pages/index.astro', 'src/pages/tents/index.astro']);
    expect(text(entries, 'src/pages/index.astro')).toContain('<a href="/tents/">go</a>');
    expect(text(entries, 'src/pages/tents/index.astro')).toContain('<a href="/">go</a>');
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

  it('a site with a control that opens something gets the one script that flips its state — in the layout; a site without has none', () => {
    const page = (control: boolean) => ({ url: 'https://ex.com/', ir: makeIr([{ tag: 'body', children: [1] }, { tag: 'div', children: [2, 3] },
      { tag: 'a', parent: 1, attrs: { href: '#' }, children: ['Menu'], ...(control ? { control: { pick: false } } : {}) },
      { tag: 'p', parent: 1, style: { display: six('none') }, children: ['Panel'], open: [{ by: 2, style: { display: six('block') } }] }]) });
    const layout = (control: boolean) => text(buildProject([page(control)], [], { css: '', files: [] }), 'src/layouts/SiteLayout.astro');
    expect(layout(true)).toMatch(/<script>[\s\S]*data-sq-toggle[\s\S]*<\/script>\s*<\/body>/);
    expect(layout(false)).not.toContain('<script>');
    const home = text(buildProject([page(true)], [], { css: '', files: [] }), 'src/pages/index.astro');
    expect(home).toContain('<a href="#" data-sq-toggle="d1 c1">Menu</a>');
    expect(home).toContain('group-data-[sq-open=c1]/d1:block');
  });

  it('a site with a slider gets the script that turns it — in the layout; a site without has none', () => {
    const layout = (track: boolean) => text(buildProject([{ url: 'https://ex.com/', ir: makeIr([{ tag: 'body', children: [1] },
      { tag: 'div', children: ['x'], ...(track ? { track: { loop: true } } : {}) }]) }], [], { css: '', files: [] }), 'src/layouts/SiteLayout.astro');
    expect(layout(true)).toMatch(/<script>[\s\S]*data-sq-track[\s\S]*<\/script>\s*<\/body>/);
    expect(layout(true)).not.toContain('data-sq-toggle');
    expect(layout(false)).not.toContain('<script>');
  });

  describe('the script that turns a track', () => {
    // jsdom lays nothing out: slides are 100 px wide, 110 apart, in the order they are in the row; the window shows two.
    const stage = (track: string, more = '', controls = '') => {
      const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'div', children: ['x'], track: { loop: true } }]);
      const script = text(buildProject([{ url: 'https://ex.com/', ir }], [], { css: '', files: [] }), 'src/layouts/SiteLayout.astro').match(/<script>([\s\S]*?)<\/script>/)![1];
      document.body.innerHTML = `<div id="w"><div id="win" style="overflow-x: hidden"><div id="row" ${track}><p>1</p><p>2</p><p>3</p><p>4</p></div></div>
        <a id="next" href="#" data-sq-slide="+1">›</a><button id="prev" data-sq-slide="-1">‹</button>${controls}
        <i id="d0" class="dot on" aria-current="true" data-sq-slide="0"></i><i id="d1" class="dot" data-sq-slide="1"></i><i id="d2" class="dot" data-sq-slide="2"></i><i id="d3" class="dot" data-sq-slide="3"></i></div>${more}`;
      const row = document.getElementById('row')!;
      Object.defineProperty(document.getElementById('win')!, 'clientWidth', { value: 210, configurable: true });
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return 100; } });
      Element.prototype.getBoundingClientRect = function rect(this: Element) {
        const k = this.parentElement === row ? [...row.children].indexOf(this) : 0;
        return { left: k * 110, right: k * 110 + 100, top: 0, bottom: 0, width: 100, height: 0, x: 0, y: 0, toJSON: () => ({}) };
      };
      vi.useFakeTimers();
      new Function(script)();
      return { row, order: () => [...row.children].map((s) => s.textContent).join(''), click: (id: string) => {
        const e = new MouseEvent('click', { bubbles: true, cancelable: true }); document.getElementById(id)!.dispatchEvent(e); return e.defaultPrevented; },
      lit: () => [...document.querySelectorAll('.dot')].map((d) => (d.classList.contains('on') ? d.id + (d.getAttribute('aria-current') ?? '') : '')).join('') };
    };
    afterEach(() => { vi.useRealTimers(); });

    it('an endless one: a step appends copies of the slides that come in, slides, and drops the ones that left — the row rests at its start again; the dot that is on follows', () => {
      const { row, order, click, lit } = stage('data-sq-track="loop"');
      expect(click('next')).toBe(true);                                                  // a "#" link doesn't jump
      expect([order(), row.style.transform]).toEqual(['12341', 'translateX(-110px)']);  // slide 1 again after 4, while it turns
      vi.advanceTimersByTime(300);
      expect([order(), row.style.transform, lit()]).toEqual(['2341', 'translateX(0px)', 'd1true']);
      click('prev'); click('prev');                                                      // a turn cut short ends where it was going
      vi.advanceTimersByTime(300);
      expect([order(), lit()]).toEqual(['4123', 'd3true']);
      click('d1');                                                                       // a dot: to that slide, the way the numbers run
      expect(order()).toBe('234123');
      vi.advanceTimersByTime(300);
      expect([order(), row.style.transform, lit()]).toEqual(['2341', 'translateX(0px)', 'd1true']);
    });

    it('one that ends: it stops with its last slide at the window’s right edge, and at its start — a button that leads no further is disabled there', () => {
      const { row, order, click, lit } = stage('data-sq-track=""', '', '<button id="on" data-sq-slide="+1">›</button>');
      const off = () => ['prev', 'on'].map((id) => (document.getElementById(id) as HTMLButtonElement).disabled);
      document.getElementById('prev')!.setAttribute('disabled', '');                    // as the site had it at rest (generatepress.com's quotes)
      click('next');
      expect([row.style.transform, off()]).toEqual(['translateX(-110px)', [false, false]]);
      click('next'); click('next'); click('next');
      expect([order(), row.style.transform, lit(), off()]).toEqual(['1234', 'translateX(-220px)', 'd2true', [false, true]]); // 4 slides, 2 show: two steps
      click('d0');
      expect([row.style.transform, lit(), off()]).toEqual(['translateX(0px)', 'd0true', [true, false]]);
    });

    it('a control turns the track nearest to it; a sideways swipe on the window turns one step; a row that fits its window stays', () => {
      const { row, order } = stage('data-sq-track="loop"', '<section><div style="overflow-x: hidden"><div id="other" data-sq-track=""><p>a</p><p>b</p></div></div><b id="far" data-sq-slide="+1">›</b></section>');
      document.getElementById('far')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect([order(), row.style.transform]).toEqual(['1234', '']);                     // not this one's control
      const swipe = (dx: number, dy: number) => { const win = document.getElementById('win')!;
        win.dispatchEvent(new MouseEvent('pointerdown', { clientX: 200, clientY: 50 })); win.dispatchEvent(new MouseEvent('pointerup', { clientX: 200 + dx, clientY: 50 + dy })); vi.advanceTimersByTime(300); };
      swipe(-60, 5);
      expect(order()).toBe('2341');
      swipe(10, 80); swipe(-20, 0);                                                      // scrolling the page, a tap
      expect(order()).toBe('2341');
      swipe(60, 0);
      expect(order()).toBe('1234');
      const drag = new Event('dragstart', { bubbles: true, cancelable: true });          // a mouse on a slide's picture: a swipe, not the browser dragging the picture off
      document.querySelector('#row p')!.dispatchEvent(drag);
      expect(drag.defaultPrevented).toBe(true);
      Object.defineProperty(document.getElementById('win')!, 'clientWidth', { value: 500 });
      swipe(-60, 0);
      expect([order(), row.style.transform]).toEqual(['1234', 'translateX(0px)']);
    });
  });

  it('the script: a toggle opens and closes its own group (also on Escape); a pick stays and its way back clears it; aria follows; a "#" link doesn’t jump', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'a', attrs: { href: '#' }, children: ['x'], control: { pick: false }, open: [{ by: 1, style: { color: six('red') } }] }]);
    const script = text(buildProject([{ url: 'https://ex.com/', ir }], [], { css: '', files: [] }), 'src/layouts/SiteLayout.astro').match(/<script>([\s\S]*?)<\/script>/)![1];
    document.body.innerHTML = `<div class="group/d1 x"><a id="menu" href="#" data-sq-toggle="d1 c1" aria-expanded="false"><b id="icon">≡</b></a>
      <a id="real" href="/shop/" data-sq-toggle="d1 c2">Shop</a>
      <div class="group/d2"><a id="one" data-sq-pick="d2" aria-selected="true">One</a><a id="two" data-sq-pick="d2 c1" aria-selected="false">Two</a></div></div>`;
    new Function(script)();
    const el = (id: string) => document.getElementById(id)!;
    const [outer, tabs] = [el('menu').parentElement!, el('one').parentElement!];
    const click = (id: string) => { const e = new MouseEvent('click', { bubbles: true, cancelable: true }); el(id).dispatchEvent(e); return e.defaultPrevented; };
    expect(click('icon')).toBe(true);                                        // a click inside the control; "#" doesn't jump
    expect([outer.dataset.sqOpen, el('menu').getAttribute('aria-expanded')]).toEqual(['c1', 'true']);
    expect(click('real')).toBe(false);                                       // a real link still leads somewhere
    expect([outer.dataset.sqOpen, el('menu').getAttribute('aria-expanded')]).toEqual(['c2', 'false']); // one state a group
    click('real');
    expect(outer.dataset.sqOpen).toBeUndefined();
    click('two'); click('two');
    expect([tabs.dataset.sqOpen, el('two').getAttribute('aria-selected'), el('one').getAttribute('aria-selected')]).toEqual(['c1', 'true', 'false']);
    click('menu');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect([outer.dataset.sqOpen, tabs.dataset.sqOpen]).toEqual([undefined, 'c1']); // Escape closes toggles, never a pick
    click('one');
    expect([tabs.dataset.sqOpen, el('one').getAttribute('aria-selected')]).toEqual([undefined, 'true']);
  });

  // Growth ledger, N and O: the copy switches layout where the site does — at every width a page was sampled at.
  it('the project’s breakpoints are the widths its pages were sampled at: in each of the editor’s ranges the one that holds widest takes the editor’s name, the others their width’s; an editor name the site doesn’t use keeps its own width', () => {
    const fonts = (...values: string[]) => ({ 'font-family': values });
    const page = (url: string, widths: number[], style: Record<string, string[]>) => ({ url, ir: { ...makeIr([{ tag: 'body', children: [1] }, { tag: 'p', style, children: ['x'] }]),
      url, ranges: widths.map((width) => ({ width })), nodes: makeIr([{ tag: 'body', children: [1] }, { tag: 'p', style, children: ['x'] }]).nodes
        .map((n) => n && { ...n, box: widths.map(() => [1000, 100] as [number, number]) }) } });
    const entries = buildProject([
      page('https://ex.com/', [375, 600, 783, 1200], { 'padding-top': ['0px', '4px', '8px', '8px'], ...fonts('Arial', 'Arial', `"A", 'B'`, `"A", 'B'`) }),
      page('https://ex.com/a/', [375, 783, 900], { 'padding-top': ['0px', '8px', '16px'] }),
    ], [], { css: '', files: [] });
    // The config is read as Tailwind reads it: a module whose default export is the object (a comment in the wrong
    // place once cut the rest of its line off — every class of the copy went with it).
    const config = new Function(`return ${text(entries, 'tailwind.config.mjs').replace(/^[\s\S]*?export default/, '').replace(/;\s*$/, '')}`)();
    // 600 is below the editor's ranges; 783 holds 783–899 and 900 holds 900–1199 in `md`'s range: 900 is `md`; 1200 is `lg`.
    expect(Object.entries(config.theme.screens)).toEqual([['w600', '600px'], ['sm', '640px'], ['w783', '783px'], ['md', '900px'], ['lg', '1200px'], ['xl', '1280px'], ['2xl', '1536px']]);
    expect(config.theme.extend).toEqual({});
    expect(config.corePlugins).toEqual({ preflight: false });
    expect(text(entries, 'src/pages/index.astro')).toMatch(/<p class="[^"]*\bw600:pt-\[4px\] w783:pt-\[8px\][^"]*">x<\/p>/);
    expect(text(entries, 'src/pages/a/index.astro')).toContain('<p class="w783:pt-[8px] md:pt-[16px]">x</p>');
    expect(text(entries, 'src/styles/wp-raw.css')).toMatch(/@media \(min-width: 783px\) \{ \.wpx-[0-9a-f]{8}-w783 \{ font-family:/);
    expect(validateAstroFolder(entries)).toEqual({ ok: true });
  });

  it('most pages share the header, one has none: the layout shows it where it belongs, that page says `header={false}`', () => {
    const page = (url: string, text: string, header = true) => ({ url, ir: { ...makeIr([{ tag: 'body', children: header ? [1, 3, 4] : [3, 4] },
      { tag: 'nav', children: [2] }, { tag: 'a', parent: 1, attrs: { href: 'https://ex.com/' }, children: ['Home'] },
      { tag: 'main', children: [text] }, { tag: 'footer', children: ['© 2026'] }]), url } });
    const entries = buildProject([page('https://ex.com/', 'one'), page('https://ex.com/a/', 'two'), page('https://ex.com/b/', 'three'), page('https://ex.com/landing/', 'four', false)], [],
      { css: '', files: [] });
    const layout = text(entries, 'src/layouts/SiteLayout.astro');
    expect(layout).toMatch(/\{header && \(\s*<SiteHeader \/>\s*\)\}\s*<slot \/>\s*<SiteFooter \/>/);
    expect(layout).toContain('header?: boolean;');
    expect(layout).toContain('header = true,');
    expect(text(entries, 'src/pages/landing/index.astro')).toMatch(/<SiteLayout [^>]*header=\{false\}>\s*<main>four<\/main>\s*<\/SiteLayout>/);
    expect(text(entries, 'src/pages/a/index.astro')).not.toContain('header=');
  });

  it('a page outside the wrappers the others share is bare: the layout renders only its content', () => {
    const page = (url: string, text: string, wrapped = true) => ({ url, ir: { ...makeIr([{ tag: 'body', children: [wrapped ? 1 : 5] },
      { tag: 'div', attrs: { id: 'page' }, children: [2, 3, 4] }, { tag: 'nav', parent: 1, children: ['Menu'] },
      { tag: 'main', parent: 1, children: [text] }, { tag: 'footer', parent: 1, children: ['© 2026'] },
      { tag: 'div', attrs: { id: 'canvas' }, children: [text] }]), url } });
    const entries = buildProject([page('https://ex.com/', 'one'), page('https://ex.com/a/', 'two'), page('https://ex.com/b/', 'three'), page('https://ex.com/landing/', 'four', false)], [],
      { css: '', files: [] });
    const layout = text(entries, 'src/layouts/SiteLayout.astro');
    expect(layout).toMatch(/\{bare \? <slot \/> : \(\s*<>\s*<div id="page">\s*<SiteHeader \/>\s*<slot \/>\s*<SiteFooter \/>\s*<\/div>\s*<\/>\s*\)\}/);
    expect(text(entries, 'src/pages/landing/index.astro')).toMatch(/<SiteLayout [^>]* bare>\s*<div id="canvas">four<\/div>\s*<\/SiteLayout>/);
    expect(text(entries, 'src/pages/a/index.astro')).not.toContain(' bare');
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

  it('every image’s own file comes before the extra srcset sizes of any page (the cap cuts sizes first); media files keep their extension', () => {
    const a = { ...makeIr([{ tag: 'body' }]), assets: ['https://ex.com/a.png', 'https://ex.com/v.mp4'], assetSizes: ['https://ex.com/a-400.png', 'https://ex.com/a.png'] };
    const b = { ...makeIr([{ tag: 'body' }]), assets: ['https://ex.com/b.png'] };
    // …and before any video or sound: the byte limit never takes a later page's only image to keep an earlier page's video.
    expect(collectAssetUrls([a, b])).toEqual(['https://ex.com/a.png', 'https://ex.com/b.png', 'https://ex.com/favicon.ico', 'https://ex.com/v.mp4', 'https://ex.com/a-400.png']);
    const entries = buildProject([{ url: 'https://ex.com/', ir: a }], [{ url: 'https://ex.com/v.mp4', bytes: new Uint8Array([1]) }], { css: '', files: [] });
    expect(entries.some((e) => /^public\/wp-assets\/[0-9a-f]{8}\.mp4$/.test(e.path))).toBe(true);
  });

  it('collects background images as assets', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'div', style: { 'background-image': six('url("https://ex.com/bg.jpg")') } }]);
    expect(collectAssetUrls([{ ...ir, assets: ['https://ex.com/a.png', 'data:x'] }])).toEqual(['https://ex.com/a.png', 'https://ex.com/bg.jpg', 'https://ex.com/favicon.ico']);
  });
});

// The head, in the shape the editor's SEO panel reads and edits (docs/plans/2026-11-26-wordpress-import-growth-ledger.md, D).
describe('head', () => {
  const head = { title: 'Home', description: 'Desc', lang: 'de', robots: 'noindex, follow', canonical: 'https://ex.com/other/',
    meta: [{ property: 'og:title', content: 'Home share' }, { property: 'og:description', content: 'Share desc' }, { property: 'og:image', content: 'https://ex.com/og.png' },
      { property: 'og:image:alt', content: 'Alt' }, { property: 'og:type', content: 'website' }, { property: 'og:url', content: 'https://ex.com/' },
      { property: 'og:site_name', content: 'Ex' }, { name: 'twitter:card', content: 'summary' }, { name: 'twitter:site', content: '@ex' }, { name: 'twitter:title', content: 'Home share' }],
    icons: [{ rel: 'icon', href: 'https://ex.com/fav.png', sizes: '32x32', type: 'image/png' }], jsonLd: ['{"@type":"WebSite","name":"Ex"}', '{"@type":"Organization"}'] };
  const page = (url: string, h: Partial<WpIr['head']>) => {
    const ir = makeIr([{ tag: 'body', style: { color: six('rgb(1, 2, 3)') }, children: [1] }, { tag: 'h1', children: [url] }]);
    return { url, ir: { ...ir, url, head: { ...ir.head, ...h } } };
  };
  const bytes = new Uint8Array([1]);
  const entries = buildProject([page('https://ex.com/', head), page('https://ex.com/about/', { title: 'About', lang: 'de', canonical: 'https://ex.com/about' })],
    [{ url: 'https://ex.com/og.png', bytes }, { url: 'https://ex.com/fav.png', bytes }], { css: '', files: [] }, { url: 'https://ex.com/', sitemap: true });
  const sources = Object.fromEntries(entries.filter((e) => e.path.endsWith('.astro')).map((e) => [e.path, new TextDecoder().decode(e.content)]));
  const asset = expect.stringMatching(/^\/wp-assets\/[0-9a-f]{8}\.png$/);

  it('the editor reads every page’s SEO back, editable: the layout’s guarded tags, the page’s values on its layout tag', () => {
    const seo = readPageSeo(sources, 'src/pages/index.astro');
    expect(seo.problem).toBeUndefined();
    expect(Object.fromEntries(Object.entries(seo.fields).map(([k, f]) => [k, f.value]))).toEqual({ title: 'Home', description: 'Desc', image: asset,
      imageAlt: 'Alt', noindex: true, canonical: 'https://ex.com/other/', shareTitle: 'Home share', shareDescription: 'Share desc' });
    expect(Object.values(seo.fields).every((f) => f.editable && !f.duplicateIn)).toBe(true);
    const about = readPageSeo(sources, 'src/pages/about/index.astro').fields;
    expect([about.title.value, about.canonical.value, about.noindex.value, about.image.value]).toEqual(['About', '', false, '']); // a canonical to the page itself says nothing
  });

  it('site-wide tags are literals in the layout (favicon, language, site name, X handle); og:url follows the page, never a frozen copy', () => {
    const site = readSiteHead(sources, ['src/pages/index.astro', 'src/pages/about/index.astro']);
    expect([site.favicon.value, site.lang.value, site.siteName.value, site.xHandle.value]).toEqual([asset, 'de', 'Ex', '@ex']);
    expect(sources['src/layouts/SiteLayout.astro']).toContain('{Astro.site && <meta property="og:url" content={new URL(Astro.url.pathname, Astro.site).href} />}');
    expect(sources['src/pages/index.astro']).not.toContain('og:url');
  });

  it('other metas stay on their page as written; a twitter tag that repeats Open Graph goes', () => {
    expect(sources['src/pages/index.astro']).toContain('meta={[{"property":"og:type","content":"website"},{"name":"twitter:card","content":"summary"}]}');
    expect(sources['src/pages/about/index.astro']).not.toContain('meta=');
  });

  it('structured data is one script in the page, in the editor’s form (several scripts: one array)', () => {
    const data = readStructuredData(sources, 'src/pages/index.astro');
    expect(data).toMatchObject({ kind: 'page', editable: true });
    expect(JSON.parse(data.value)).toEqual([{ '@type': 'WebSite', name: 'Ex' }, { '@type': 'Organization' }]);
    expect(readStructuredData(sources, 'src/pages/about/index.astro').value).toBe('');
  });

  it('what every page has alike is the layout’s own: the body’s classes are written once', () => {
    expect(sources['src/layouts/SiteLayout.astro']).toContain('<body class="text-[rgb(1,2,3)]">');
    expect(sources['src/pages/index.astro']).not.toContain('bodyClass');
  });

  it('the site address is the imported site’s, with the editor’s sitemap switch on', () => {
    expect(readSiteConfig(text(entries, 'astro.config.mjs'))).toEqual({ site: 'https://ex.com', sitemap: true });
    expect(text(entries, 'public/robots.txt')).toContain('Sitemap: https://ex.com/sitemap-index.xml');
    expect(JSON.parse(text(entries, 'package.json')).dependencies['@astrojs/sitemap']).toBeDefined();
  });

  it('a site without an icon tag: /favicon.ico is asked for and becomes the site’s icon like any other (the editor’s favicon field reads it)', () => {
    const plain = page('https://ex.com/', { title: 'Home' });
    expect(collectAssetUrls([plain.ir])).toContain('https://ex.com/favicon.ico');
    const out = buildProject([plain], [{ url: 'https://ex.com/favicon.ico', bytes }], { css: '', files: [] });
    const layout = { 'src/layouts/SiteLayout.astro': text(out, 'src/layouts/SiteLayout.astro'), 'src/pages/index.astro': text(out, 'src/pages/index.astro') };
    expect(readSiteHead(layout, ['src/pages/index.astro']).favicon.value).toMatch(/^\/wp-assets\/[0-9a-f]{8}\.ico$/);
  });

  it('two addresses that become one file: the first is the page, and links to the other lead to it', () => {
    const linking = page('https://ex.com/x/', { title: 'X' });
    linking.ir.nodes[1] = { ...linking.ir.nodes[1]!, tag: 'a', attrs: { href: 'https://ex.com/about/' } };
    const out = buildProject([page('https://ex.com/About/', { title: 'One' }), page('https://ex.com/about/', { title: 'Two' }), linking], [], { css: '', files: [] });
    expect(out.filter((e) => /^src\/pages\/about\/index\.astro$/i.test(e.path)).map((e) => e.path)).toEqual(['src/pages/About/index.astro']);
    expect(text(out, 'src/pages/x/index.astro')).toContain('<a href="/About/">');
  });

  it('block containers stay plain blocks, as captured: the copy opts out of the editor’s margins-inside rule (flow-root)', () => {
    // Measured on wpbakery.com: under `display: flow-root` on every div, Bootstrap's clearfix stops clearing (a page 1,015 px
    // taller) and margins stop collapsing through wrappers. An element selector outranks the editor's `:where()` rule; any utility still wins.
    expect(text(entries, 'src/styles/wp-base.css')).toContain('body, main, section, article, aside, header, footer, nav, div, form, figure, blockquote, fieldset, details { display: block; }');
  });
});

// What the build leaves out is said, never dropped silently (growth ledger, F).
describe('losses', () => {
  it('a page whose copy can’t be built is a page not imported, said with the reason — never the whole import lost after the capture', () => {
    const ok = makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', children: ['Home'] }]);
    // A capture that passes every check and still trips the decoder (a bug in it): here, a style that can't be listed.
    const broken = makeIr([{ tag: 'body', children: [1] }, { tag: 'h1', style: new Proxy({}, { ownKeys() { throw new Error('boom'); } }), children: ['Bad'] }]);
    const losses: Loss[] = [];
    const entries = buildProject([{ url: 'https://ex.com/', ir: ok }, { url: 'https://ex.com/bad/', ir: { ...broken, url: 'https://ex.com/bad/' } }], [], { css: '', files: [] }, undefined, losses);
    expect(entries.some((e) => e.path === 'src/pages/index.astro')).toBe(true);
    expect(entries.some((e) => e.path === 'src/pages/bad/index.astro')).toBe(false);
    expect(losses).toEqual([{ kind: 'page', what: '/bad/', why: 'build: boom' }]);
    expect(() => buildProject([{ url: 'https://ex.com/bad/', ir: broken }], [], { css: '', files: [] })).toThrow('No page of this site could be built.');
  });

  const fonts = { css: '', files: [] };
  it('files that weren’t copied, links to pages not imported, parts with nothing to copy — each with the page it was noticed on', () => {
    const ir = makeIr([{ tag: 'body', children: [1, 2, 3, 4, 5, 6, 7] },
      { tag: 'img', attrs: { src: 'https://ex.com/gone.png' } },
      { tag: 'a', attrs: { href: 'https://ex.com/category/news/?p=2#x' }, children: ['News'] },
      { tag: 'a', attrs: { href: 'https://other.com/' }, children: ['Elsewhere'] },
      { tag: 'canvas' },
      { tag: 'video', attrs: { src: 'blob:https://ex.com/1' } },
      { tag: 'video', attrs: { src: 'https://ex.com/big.mp4' } },
      { tag: 'div', style: { 'background-image': six('url("https://ex.com/bg.jpg")') }, children: ['x'] }]);
    const losses: Loss[] = [];
    buildProject([{ url: 'https://ex.com/', ir }], [{ url: 'https://ex.com/gone.png', bytes: null }, { url: 'https://ex.com/big.mp4', bytes: null, why: 'large' },
      { url: 'https://ex.com/bg.jpg', bytes: null, why: 'cap' }], fonts, undefined, losses);
    expect(losses).toEqual([
      { kind: 'file', what: 'https://ex.com/gone.png', route: '/' },
      { kind: 'link', what: '/category/news/?p=2', route: '/' },
      { kind: 'left', what: 'canvas', route: '/' },
      { kind: 'left', what: 'video', route: '/' },
      { kind: 'file', what: 'https://ex.com/big.mp4', route: '/', why: 'large' },
      { kind: 'file', what: 'https://ex.com/bg.jpg', route: '/', why: 'cap' },
    ]);
  });

  it('a page whose address is another page’s file; a font that stayed remote; what the site says of itself (scripts, languages, hidden pages)', () => {
    const page = (url: string, head: Partial<WpIr['head']> = {}) => { const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'p', children: [url] }]); return { url, ir: { ...ir, url, head: { ...ir.head, ...head } } }; };
    const losses: Loss[] = [];
    buildProject([page('https://ex.com/About/', { scripts: ['www.googletagmanager.com', 'ex.com'], alternates: ['en', 'de', 'x-default'] }),
      page('https://ex.com/about/'), page('https://ex.com/x/', { robots: 'noindex', scripts: ['widget.intercom.io'], alternates: ['fr'] })], [],
    { css: '@font-face{font-family:A;src:url("https://use.typekit.net/a.woff2")} @font-face{font-family:B;src:url("/fonts/b.woff2")}', files: [] }, undefined, losses);
    expect(losses).toEqual([
      { kind: 'page', what: '/about/', why: 'twin of /About/' },
      { kind: 'file', what: 'https://use.typekit.net/a.woff2' },
      { kind: 'note', what: 'scripts', why: 'www.googletagmanager.com, widget.intercom.io' },
      { kind: 'note', what: 'languages', why: 'de, fr' },
      { kind: 'note', what: 'noindex', route: '/x/' },
    ]);
  });
});
