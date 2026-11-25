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
