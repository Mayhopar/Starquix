import { describe, it, expect } from 'vitest';
import { splitSite } from '../site';
import type { OutNode } from '../decode';

const el = (tag: string, classes: string[], children: Array<OutNode | string> = [], attrs: Record<string, string> = {}): OutNode =>
  ({ tag, attrs, classes, children });
const nav = (active: string) => el('nav', ['flex'], ['/', '/posts/'].map((href) =>
  el('a', href === active ? ['text-black'] : ['text-gray'], [href], { href })));
const page = (content: string, active = '/', footer = '© 2026') => el('body', ['m-0'], [
  el('div', ['flex', 'flex-col'], [nav(active), el('main', ['grow'], [el('p', [], [content])]), el('footer', ['border-t'], [footer])]),
]);

// Pages at /, /posts/, /posts/x/: a nav link's active look is the one it has on its own target page.
const at = (bodies: OutNode[]) => bodies.map((body, i) => ({ route: ['/', '/posts/', '/posts/x/'][i], body }));

describe('splitSite', () => {
  it('the page column’s shared first and last parts become header and footer; the rest is each page’s content', () => {
    const site = splitSite(at([page('a'), page('b'), page('c')]));
    expect(site.frame.map((n) => n.tag)).toEqual(['div']);
    expect(site.header.map((n) => n.tag)).toEqual(['nav']);
    expect(site.footer.map((n) => n.tag)).toEqual(['footer']);
    expect(site.pages.map((p) => (p.content[0] as OutNode).tag)).toEqual(['main', 'main', 'main']);
  });

  it('a part that differs only by the highlighted link is one component with an active prop', () => {
    const site = splitSite(at([page('a', '/'), page('b', '/posts/'), page('c', '/posts/')]));
    expect(site.header.map((n) => n.tag)).toEqual(['nav']);
    expect(site.pages.map((p) => p.active)).toEqual(['/', '/posts/', '/posts/']);
    const [home, posts] = (site.header[0].children as OutNode[]);
    expect(home.expr?.class).toBe('active === "/" ? "text-black" : "text-gray"');
    expect(posts.expr?.class).toBe('active === "/posts/" ? "text-black" : "text-gray"');
  });

  it('a part that differs in any other way stays in each page', () => {
    const site = splitSite(at([page('a', '/', '© 2025'), page('b'), page('c')]));
    expect(site.footer).toEqual([]);
    expect(site.pages.every((p) => p.content.some((c) => typeof c !== 'string' && c.tag === 'footer'))).toBe(true);
  });

  it('fewer than 3 pages share nothing (two pages alike is no evidence of chrome)', () => {
    const site = splitSite(at([page('a'), page('b')]));
    expect([site.header, site.footer]).toEqual([[], []]);
    expect(site.pages[0].content.map((c) => (c as OutNode).tag)).toEqual(['nav', 'main', 'footer']);
  });

  it('parts only some pages have beside the column (an infinite-scroll bar) are theirs, in a named slot there', () => {
    const home = page('a');
    const bar = el('div', ['fixed'], ['Older posts'], { id: 'infinite-footer' });
    home.children = [el('span', ['sr-only'], [], { id: 'aria' }), ...home.children, bar];
    const site = splitSite(at([home, page('b'), page('c')]));
    expect(site.frame.map((n) => n.tag)).toEqual(['div']);
    expect([site.header.map((n) => n.tag), site.footer.map((n) => n.tag)]).toEqual([['nav'], ['footer']]);
    expect(site.pages.map((p) => p.slots)).toEqual([{ 'before-0': [home.children[0]], 'after-0': [bar] }, {}, {}]);
  });
});

// Most pages, not every page (docs/plans/2026-11-26-wordpress-import-growth-ledger.md, E).
describe('splitSite: the chrome most pages share', () => {
  const e = (tag: string, children: Array<OutNode | string> = [], attrs: Record<string, string> = {}, classes: string[] = []) => el(tag, classes, children, attrs);
  const link = (text: string, href: string, classes: string[] = []) => e('a', [text], { href }, classes);
  const nav = () => e('nav', [link('Home', '/'), link('About', '/about/')]);
  const page = (route: string, ...children: Array<OutNode | string>) => ({ route, url: `https://ex.com${route}`, body: e('body', children) });
  const full = (route: string) => page(route, nav(), e('main', [route]), e('footer', ['© 2026']));

  it('a page without the header does not veto it: the outsider has none, the others share it', () => {
    const site = splitSite([full('/'), full('/about/'), full('/contact/'), page('/landing/', e('main', ['/landing/']), e('footer', ['© 2026']))]);
    expect(site.header.map((n) => n.tag)).toEqual(['nav']);
    expect(site.footer.map((n) => n.tag)).toEqual(['footer']);
    expect(site.pages.map((p) => [p.noHeader ?? false, p.content.length])).toEqual([[false, 1], [false, 1], [false, 1], [true, 1]]);
  });

  it('a page with another header keeps it as its own content', () => {
    const other = page('/shop/', e('nav', [link('Cart', '/cart/')]), e('main', ['/shop/']), e('footer', ['© 2026']));
    const site = splitSite([full('/'), full('/about/'), full('/contact/'), other]);
    expect(site.pages[3]).toMatchObject({ noHeader: true });
    expect((site.pages[3].content[0] as OutNode).tag).toBe('nav');
  });

  it('a page outside the wrappers most pages share is bare: all of it is its content', () => {
    const wrapped = (route: string) => page(route, e('div', [nav(), e('main', [route]), e('footer', ['©'])], { id: 'page' }));
    const site = splitSite([wrapped('/'), wrapped('/a/'), wrapped('/b/'), page('/landing/', e('div', [e('main', ['x'])], {}, ['canvas']))]);
    expect(site.frame.map((n) => n.attrs.id)).toEqual(['page']);
    expect(site.pages.map((p) => p.bare ?? false)).toEqual([false, false, false, true]);
    expect((site.pages[3].content[0] as OutNode).classes).toEqual(['canvas']);
    expect(site.header.map((n) => n.tag)).toEqual(['nav']);
  });

  it('fewer than half the pages, or fewer than 3, share nothing', () => {
    const plain = (route: string) => page(route, e('main', [route]));
    expect(splitSite([full('/'), full('/a/'), plain('/b/'), plain('/c/'), plain('/d/')]).header).toEqual([]);
    expect(splitSite([full('/'), full('/a/')]).header).toEqual([]);
  });

  // The page's own address without its last slash; the site's habit (with or without one) is the constant after it.
  const PATH = "Astro.url.pathname.replace(/\\/$/, '')";
  const FULL = "new URL(Astro.url.pathname, Astro.site ?? Astro.url).href.replace(/\\/$/, '')";
  it('a link that is a constant plus the page’s own address is one expression: a language switcher, a share link', () => {
    const header = (route: string) => e('header', [link('Home', '/'), link('Deutsch', `https://ex.com/de${route}`),
      link('Share', `https://x.com/share?url=${encodeURIComponent(`https://ex.com${route}`)}&via=ex`), link('Post', `https://x.com/post?url=https://ex.com${route}`)]);
    const site = splitSite(['/', '/about/', '/blog/post/'].map((route) => page(route, header(route), e('main', [route]))));
    const [, de, share, post] = site.header[0].children as OutNode[];
    expect(de.attrs.href).toBeUndefined();
    expect(de.expr).toEqual({ href: `"https://ex.com/de" + ${PATH} + "/"` });
    expect(share.expr).toEqual({ href: `"https://x.com/share?url=" + encodeURIComponent(${FULL}) + "%2F&via=ex"` });
    expect(post.expr).toEqual({ href: `"https://x.com/post?url=" + ${FULL} + "/"` }); // the whole address is the page's: the copy's own origin, not the old one frozen
  });

  it('the address is the live site’s own: written without a last slash (the home link may have one), a slug in another script', () => {
    const live = { '/': 'https://ex.com/', '/about/': 'https://ex.com/about', '/über-uns/': 'https://ex.com/%C3%BCber-uns' };
    const pages = Object.entries(live).map(([route, url]) => ({ route, url, body: e('body', [
      e('header', [link('Home', '/'), link('Deutsch', route === '/' ? 'https://ex.com/de/' : `https://ex.com/de${new URL(url).pathname}`)]), e('main', [route])]) }));
    const [, de] = splitSite(pages).header[0].children as OutNode[];
    expect(de.expr).toEqual({ href: `"https://ex.com/de" + ${PATH}` });
  });

  it('deep pages cost what their size is: comparing whole page bodies took a page-builder site’s renderer down', () => {
    // A key built as nested JSON escapes every quote once more per level: 2^depth bytes. 24 levels were gigabytes.
    const deep = (text: string, depth = 24): OutNode => (depth ? e('div', [deep(text, depth - 1)], { id: `level "${depth}"` }) : e('p', [text]));
    const pages = ['/', '/a/', '/b/'].map((route) => page(route, nav(), deep(route), e('footer', ['©'])));
    const started = performance.now();
    expect(splitSite(pages).header.map((n) => n.tag)).toEqual(['nav']);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('links that differ per page any other way keep the pages apart', () => {
    const header = (route: string, to: string) => e('header', [link('Next', to)]);
    const site = splitSite([page('/', header('/', '/a/'), e('main', ['1'])), page('/a/', header('/a/', '/b/'), e('main', ['2'])), page('/b/', header('/b/', '/'), e('main', ['3']))]);
    expect(site.header).toEqual([]);
  });
});
