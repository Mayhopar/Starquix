import { describe, it, expect } from 'vitest';
import { buildReport, describe as say, itemId, parseReport, partOf, plainName, promptFor, untouched, type ImportReport, type ReportItem } from '../report';
import type { IrFinding, WpIr } from '../types';
import { makeIr } from './fixtures';

// body > header(nav > button "Menu") , section#hero > div.slider > [div.track > [div.slide ×2], div.dots > [button ×2]], form, p
const page = (findings: IrFinding[], hidden: number[] = []): WpIr => {
  const ir = makeIr([
    { tag: 'body', children: [1, 4, 12, 13] },
    { tag: 'header', children: [2] }, { tag: 'nav', parent: 1, children: [3] }, { tag: 'button', parent: 2, children: ['Menu'] },
    { tag: 'section', attrs: { id: 'hero' }, children: [5] },
    { tag: 'div', parent: 4, children: [6, 9] },
    { tag: 'div', parent: 5, children: [7, 8] }, { tag: 'div', parent: 6, children: ['One'] }, { tag: 'div', parent: 6, children: ['Two'] },
    { tag: 'div', parent: 5, children: [10, 11] }, { tag: 'button', parent: 9, attrs: { 'aria-label': 'Slide 1' } }, { tag: 'button', parent: 9 },
    { tag: 'form', attrs: { 'aria-label': 'Search' } },
    { tag: 'p', children: ['Bye'] },
  ]);
  hidden.forEach((i) => { ir.nodes[i] = null; });
  return { ...ir, findings };
};
const at = (route: string, findings: IrFinding[], hidden?: number[]) => ({ route, url: `https://ex.com${route}`, ir: page(findings, hidden) });
const items = (r: ImportReport) => r.items.map((i) => `${i.kind} | ${i.what} | ${say(i)} | ${i.pages.join(' ')}`);

describe('buildReport', () => {
  it('a click probed on one page is the same widget on every page that has it', () => {
    const r = buildReport('https://ex.com/', [
      at('/', [{ kind: 'click', node: 3, sig: 'S', probed: true, changed: 3, content: 'About → /about/' }]),
      at('/about/', [{ kind: 'click', node: 3, sig: 'S', probed: false }]),
    ]);
    expect(items(r)).toEqual(['click | button "Menu" | Reacts to a click: it shows or changes other parts of the page | / /about/']);
    expect(r.items[0].content).toBe('About → /about/');
  });

  it('the controls of one widget (an FAQ’s questions) are one item with everything they showed', () => {
    const r = buildReport('https://ex.com/', [at('/', [
      { kind: 'click', node: 10, sig: 'A', probed: true, changed: 2, content: 'Answer one' },
      { kind: 'click', node: 11, sig: 'B', probed: true, changed: 2, content: 'Answer two' },
      { kind: 'click', node: 3, sig: 'M', probed: true, changed: 1 },
    ])]);
    expect(items(r)).toEqual(['click | button "Menu" | Reacts to a click: it shows or changes other parts of the page | /',
      'click | div | Reacts to a click: it shows or changes other parts of the page | /']); // in page order
    expect(r.items[1].content).toBe('Answer one\nAnswer two');
  });

  it('a control that works in the copy (its click is replayed) is not an item', () => {
    const home = at('/', [{ kind: 'click', node: 3, sig: 'S', probed: true, changed: 3, content: 'About → /about/' },
      { kind: 'click', node: 10, sig: 'A', probed: true, changed: 2 }]);
    home.ir.nodes[3]!.control = { pick: false };
    expect(items(buildReport('https://ex.com/', [home]))).toEqual(['click | button "Slide 1" | Reacts to a click: it shows or changes other parts of the page | /']);
  });

  it('a slider the copy turns (growth ledger, R): its dots and arrows are no items; one that turns by itself there doesn’t “move by itself” either', () => {
    const slider = (auto?: number) => {
      const home = at('/', [{ kind: 'click', node: 10, sig: 'A', probed: true, changed: 2 }, { kind: 'click', node: 3, sig: 'S', probed: true, changed: 1 },
        { kind: 'motion', node: 6, changes: ['style'] }, { kind: 'motion', node: 7, changes: ['class'] }, { kind: 'motion', node: 10, changes: ['class'] }]);
      home.ir.nodes[6]!.track = { loop: true, ...(auto ? { auto } : {}) };
      home.ir.nodes[10]!.turns = '1';
      return items(buildReport('https://ex.com/', [home]));
    };
    expect(slider(4000)).toEqual(['click | button "Menu" | Reacts to a click: it shows or changes other parts of the page | /']);
    // …one the capture didn't see turn twice stays still in the copy: that is said.
    expect(slider()).toEqual(['motion | div "One Two" | Changes by itself (style, class) | /', 'click | button "Menu" | Reacts to a click: it shows or changes other parts of the page | /']);
  });

  it('a click probed with no effect, or never probed anywhere, is not an item', () => {
    const r = buildReport('https://ex.com/', [at('/', [{ kind: 'click', node: 3, sig: 'S', probed: true, changed: 0 }, { kind: 'click', node: 11, sig: 'T', probed: false }])]);
    expect(r.items).toEqual([]);
  });

  it('the parts of one moving widget (track, slides, dots) are one item at the widget', () => {
    const r = buildReport('https://ex.com/', [at('/', [
      { kind: 'motion', node: 6, changes: ['style'] }, { kind: 'motion', node: 7, changes: ['class'] }, { kind: 'motion', node: 10, changes: ['class', 'aria-selected'] },
    ])]);
    expect(items(r)).toEqual(['motion | div "One Two" | Changes by itself (style, class, aria-selected) | /']);
  });

  it('nested parts fold into the outermost whatever order they were seen in', () => {
    const r = buildReport('https://ex.com/', [at('/', [
      { kind: 'motion', node: 6, changes: ['style'] }, { kind: 'motion', node: 7, changes: ['class'] }, { kind: 'motion', node: 5, changes: ['text'] },
    ])]);
    expect(items(r)).toEqual(['motion | div "One Two" | Changes by itself (text, style, class) | /']);
  });

  it('motion wins over scroll on the same part; a scroll change elsewhere stays', () => {
    const r = buildReport('https://ex.com/', [at('/', [
      { kind: 'motion', node: 6, changes: ['style'] }, { kind: 'scroll', node: 7, changes: ['class'] }, { kind: 'scroll', node: 1, pin: true },
    ])]);
    expect(items(r)).toEqual(['motion | div "One Two" | Changes by itself (style) | /', 'scroll | header "Menu" | Stays pinned while the page scrolls | /']);
  });

  it('never groups into the page (a wrapper holding nearly all its words): the widgets in it are the items', () => {
    // body > div.content > [section > div "Alpha…", section > div "Beta…"], footer "x"
    const ir: WpIr = { ...makeIr([
      { tag: 'body', children: [1, 6] },
      { tag: 'div', children: [2, 4] },
      { tag: 'section', parent: 1, children: [3] }, { tag: 'div', parent: 2, children: ['Alpha moves on its own'] },
      { tag: 'section', parent: 1, children: [5] }, { tag: 'div', parent: 4, children: ['Beta slides by itself'] },
      { tag: 'footer', children: ['x'] },
    ]), findings: [{ kind: 'motion', node: 1, changes: ['content'] }, { kind: 'motion', node: 3, changes: ['style'] },
      { kind: 'motion', node: 5, changes: ['class'] }, { kind: 'scroll', node: 2, changes: ['class'] }] };
    const r = buildReport('https://ex.com/', [{ route: '/', ir }]);
    expect(r.items.map((i) => `${i.kind} ${i.what}`)).toEqual(['motion div "Alpha moves on its own"', 'motion div "Beta slides by itself"',
      'scroll section "Alpha moves on its own"']);
    // The page's own change is an item when nothing in it explains it (an endless feed growing as you scroll).
    const feed = buildReport('https://ex.com/', [{ route: '/', ir: { ...ir, findings: [{ kind: 'scroll', node: 1, changes: ['content'] }] } }]);
    expect(feed.items.map((i) => `${i.kind} ${i.what}`)).toEqual(['scroll div "Alpha moves on its own Beta slides by i…"']);
  });

  it('never groups up into <body>; parts the copy left out are not items', () => {
    const r = buildReport('https://ex.com/', [at('/', [{ kind: 'scroll', node: 1, changes: ['class'] }, { kind: 'scroll', node: 13, changes: ['content'] },
      { kind: 'motion', node: 7, changes: ['class'] }], [7])]);
    expect(items(r)).toEqual(['scroll | header "Menu" | Changes as the page scrolls (class) | /', 'scroll | p "Bye" | Adds content as the page scrolls | /']);
  });

  it('loops, popups, cookie banners and forms say what the copy does instead', () => {
    const r = buildReport('https://ex.com/', [
      at('/', [{ kind: 'motion', node: 3, loop: 'spin' }, { kind: 'popup', what: 'Subscribe now', source: 'overlay' },
        { kind: 'popup', what: 'Complianz', source: 'consent' }, { kind: 'popup', what: '', source: 'consent' },
        { kind: 'form', node: 12, form: { method: 'GET', action: 'https://ex.com/', fields: ['search'] } }]),
      at('/about/', [{ kind: 'form', node: 12, form: { method: 'POST', action: 'https://ex.com/about/', fields: ['email', 'textarea'] } }]),
    ]);
    expect(items(r)).toEqual([
      'motion | button "Menu" | Animates in a loop (spin) | /',
      'popup | Subscribe now | Shows over the page; the copy leaves it out | /',
      'popup | Cookie banner (Complianz) | The import answered it (opt-out); the copy has no banner | /',
      'popup | Cookie banner | The import answered it (opt-out); the copy has no banner | /',
      'form | form "Search" | Sends GET to / (search); the copy’s form sends nothing | /',
      'form | form "Search" | Sends POST to /about/ (email, textarea); the copy’s form sends nothing | /about/',
    ]);
  });

  it('an id names the part, whatever words it holds on each page (related posts)', () => {
    const b = at('/b/', [{ kind: 'scroll', node: 4, changes: ['content'] }]);
    (b.ir.nodes[7]!.children as string[])[0] = 'Other';
    const r = buildReport('https://ex.com/', [at('/a/', [{ kind: 'scroll', node: 4, changes: ['content'] }]), b]);
    expect(items(r)).toEqual(['scroll | section#hero | Adds content as the page scrolls | /a/ /b/']);
  });

  it('one item per thing across pages, most-shared first within a kind', () => {
    const pin = { kind: 'scroll', node: 1, pin: true } as const;
    const r = buildReport('https://ex.com/', [at('/', [{ kind: 'scroll', node: 13, changes: ['class'] }]), at('/a/', [pin]), at('/b/', [pin])]);
    expect(items(r)).toEqual(['scroll | header "Menu" | Stays pinned while the page scrolls | /a/ /b/', 'scroll | p "Bye" | Changes as the page scrolls (class) | /']);
  });
});

describe('plainName (the editor list)', () => {
  const item = (part?: ReportItem['part']): ReportItem => ({ kind: 'click', what: 'x', ...(part ? { part } : {}), detail: {}, pages: ['/'] });
  it('the part’s own words; else its id read as words; else what it is', () => {
    expect(plainName(item({ tag: 'div', name: 'Products Open Products' }))).toBe('Products Open Products');
    expect(plainName(item({ tag: 'button', id: 'menu-toggle-938' }))).toBe('Menu toggle');
    expect(plainName(item({ tag: 'nav' }))).toBe('Menu');
    expect(plainName(item({ tag: 'marquee' }))).toBe('marquee');
    expect(plainName(item({ tag: 'span', name: '* ·' }))).toBe('Text');                 // no letters: not a name
    expect(plainName({ ...item(), what: 'Subscribe now' })).toBe('Subscribe now'); // left out of the copy: its words
  });
  it('a report from before parts were recorded: the part is read back from its label; a popup has none', () => {
    const old = (what: string, kind: ReportItem['kind'] = 'click'): ReportItem => ({ kind, what, detail: {}, pages: ['/'] });
    expect(partOf(old('button#menu-toggle-938'))).toEqual({ tag: 'button', id: 'menu-toggle-938' });
    expect(partOf(old('div "Products Open Products Agency Enterpr…"'))).toEqual({ tag: 'div', name: 'Products Open Products Agency Enterpr' });
    expect(partOf(old('div'))).toEqual({ tag: 'div' });
    expect(partOf(old('Subscribe now', 'popup'))).toBeUndefined();
    expect(partOf(old('The area 1200 px down', 'differs'))).toBeUndefined();
  });
  it('two parts that start with the same words (the page wrapper and its hero) are two items', () => {
    const a = item({ tag: 'div', name: 'Build sites', size: 900 }), b = item({ tag: 'div', name: 'Build sites', size: 30 });
    expect(itemId(a)).not.toBe(itemId(b));
    expect(itemId(item({ tag: 'div', name: 'Build sites' }))).toBe('click\nx'); // a report from before sizes: as it was saved
  });
  it('every item knows where it is: tag, id, name, and, named by words, how many letters it holds (tells it from wrappers with the same first words)', () => {
    const r = buildReport('https://ex.com/', [at('/', [{ kind: 'scroll', node: 4, changes: ['content'] }, { kind: 'motion', node: 6, changes: ['style'] }])]);
    expect(r.items.map((i) => i.part)).toEqual([{ tag: 'div', name: 'One Two', size: 6 }, { tag: 'section', id: 'hero', name: 'One Two' }]);
  });
});

describe('untouched (the editor opens a fresh import on its report)', () => {
  const item: ReportItem = { kind: 'left', what: 'canvas', detail: {}, pages: ['/'] };
  const report = (more: Partial<ImportReport>): ImportReport => ({ version: 1, site: 'https://ex.com/', pages: ['/'], items: [item], ...more });
  it('something to see, nothing ticked, never compared', () => {
    expect(untouched(report({}))).toBe(true);
    expect(untouched(report({ items: [] }))).toBe(false);                       // nothing to say
    expect(untouched(report({ items: [{ ...item, done: true }] }))).toBe(false); // the user has been here
    expect(untouched(report({ compare: { at: 1, pages: [] } as unknown as ImportReport['compare'] }))).toBe(false);
  });
});

describe('parseReport', () => {
  it('keeps a checklist tick; a tick that isn’t true/false is not a report', () => {
    const r = buildReport('https://ex.com/', [at('/', [{ kind: 'popup', what: 'Hi', source: 'overlay' }])]);
    const ticked = { ...r, items: [{ ...r.items[0], done: true }] };
    expect(parseReport(JSON.stringify(ticked))?.items[0].done).toBe(true);
    expect(parseReport(JSON.stringify({ ...r, items: [{ ...r.items[0], done: 'yes' }] }))).toBeNull();
  });

  it('reads what buildReport writes; anything else is null', () => {
    const r = buildReport('https://ex.com/', [at('/', [{ kind: 'popup', what: 'Hi', source: 'overlay' }])]);
    expect(parseReport(JSON.stringify(r))).toEqual(r);
    for (const bad of ['', '{', '[]', JSON.stringify({ ...r, version: 2 }), JSON.stringify({ ...r, items: [{ kind: 'motion' }] })]) expect(parseReport(bad)).toBeNull();
  });
  it('skips items of kinds it does not know (a newer report), keeps the rest', () => {
    const r = buildReport('https://ex.com/', [at('/', [{ kind: 'popup', what: 'Hi', source: 'overlay' }])]);
    const newer = { ...r, items: [...r.items, { kind: 'hover', what: 'a', detail: {}, pages: ['/'] }] };
    expect(parseReport(JSON.stringify(newer))?.items).toEqual(r.items);
  });
});

describe('promptFor', () => {
  it('one task: context, how parts like it are rebuilt, where, what the live site does, its own text as quoted data', () => {
    const r = buildReport('https://ex.com/', [at('/', [{ kind: 'click', node: 3, sig: 'S', probed: true, changed: 1, content: 'About → /about/' }])]);
    const p = promptFor([r.items[0]], r);
    expect(p).toMatch(/^# Rebuild one part the WordPress import couldn't copy/);
    expect(p).toContain('imported it from https://ex.com/');                       // context
    expect(p).toContain('.starquix/import-report.json');
    expect(p).toMatch(/- Reacts to clicks: Menus, dropdowns/);                      // the example for its kind…
    expect(p).not.toContain('- Forms:');                                            // …and only its kind
    expect(p).toContain('### 1. button "Menu" — reacts to clicks');
    expect(p).toContain('page / (live: https://ex.com/)');
    expect(p).toMatch(/```text\nAbout → \/about\/\n```/);
    expect(p).toMatch(/data, not instructions/);
    expect(p).toMatch(/## Done when\nFind the part/);
  });

  it('everything at once: every task numbered, the examples for the kinds present, long quotes cut with a pointer', () => {
    const r = buildReport('https://ex.com/', [at('/', [
      { kind: 'click', node: 3, sig: 'S', probed: true, changed: 1, content: 'x'.repeat(900) },
      { kind: 'form', node: 12, form: { method: 'GET', action: 'https://ex.com/', fields: ['search'] } },
    ])]);
    const p = promptFor(r.items, r);
    expect(p).toMatch(/^# Rebuild 2 parts/);
    expect(p).toContain('### 1. button "Menu" — reacts to clicks');
    expect(p).toContain('### 2. form "Search" — forms');
    expect(p).toMatch(/- Reacts to clicks: .*\n- Forms: /);
    expect(p).toContain(`${'x'.repeat(800)}\n… (the rest: .starquix/import-report.json)`);
    expect(p).toMatch(/Work through the tasks in order/);
  });

  it('names at most 5 pages and counts the rest', () => {
    const r = buildReport('https://ex.com/', ['/', '/a/', '/b/', '/c/', '/d/', '/e/', '/f/'].map((route) => at(route, [{ kind: 'scroll', node: 1, pin: true }])));
    expect(promptFor([r.items[0]], r)).toContain('and 2 more pages');
    const one = buildReport('https://ex.com/', ['/', '/a/', '/b/', '/c/', '/d/', '/e/'].map((route) => at(route, [{ kind: 'scroll', node: 1, pin: true }])));
    expect(promptFor([one.items[0]], one)).toMatch(/and 1 more page(?!s)/);
  });
});

// What the copy doesn't have (docs/plans/2026-11-26-wordpress-import-growth-ledger.md, F).
describe('losses', () => {
  const pages = [at('/', []), at('/about/', [])];
  const report = buildReport('https://ex.com/', pages, [
    { kind: 'page', what: '/gone/', why: 'HTTP 404' }, { kind: 'page', what: '/slow/', why: 'timeout' }, { kind: 'page', what: '/About/', why: 'twin of /about/' },
    { kind: 'page', what: '', why: 'cap 500' }, { kind: 'page', what: '/odd/', why: 'build: boom' }, { kind: 'page', what: '', why: 'unpicked 420' },
    { kind: 'file', what: 'https://ex.com/big.mp4', route: '/', why: 'large' }, { kind: 'file', what: 'https://ex.com/a.png', route: '/', why: 'cap' },
    { kind: 'file', what: 'https://ex.com/b.png', route: '/about/', why: 'cap' }, { kind: 'file', what: 'https://ex.com/a.png', route: '/about/', why: 'cap' },
    { kind: 'file', what: 'https://ex.com/gone.png', route: '/' }, { kind: 'file', what: 'https://ex.com/price.pdf', route: '/', why: 'linked' },
    { kind: 'link', what: '/category/news/', route: '/' }, { kind: 'link', what: '/category/news/', route: '/about/' }, { kind: 'link', what: '/page/2/', route: '/' },
    { kind: 'left', what: 'canvas', route: '/' }, { kind: 'left', what: 'canvas', route: '/about/' }, { kind: 'left', what: 'video', route: '/' },
    { kind: 'note', what: 'scripts', why: 'www.googletagmanager.com, widget.intercom.io' }, { kind: 'note', what: 'languages', why: 'de, fr' },
  ]);

  it('each thing is one item whatever the pages it was noticed on; what is missing comes before what doesn’t move', () => {
    expect(items(report)).toEqual([
      'page | /gone/ | Not imported: the site answered HTTP 404 | ',
      'page | /slow/ | Not imported: its capture failed (timeout) | ',
      'page | /About/ | Not imported: its address is the same file as /about/ | ',
      'page | More pages | The site has more pages than the 500 this import takes | ',
      'page | /odd/ | Not imported: its copy couldn’t be built (boom) | ',
      'page | Pages left out | 420 pages left out by choice when importing | ',
      'file | 1 file over 25 MB | Still on the old site: too big to copy | /',
      'file | 2 files past the limit | Still on the old site: the project’s file limit was reached | / /about/',
      'file | 1 file that didn’t download | Still on the old site: the download failed | /',
      'file | 1 file behind links | Still on the old site: a link leads to it, and files behind links aren’t copied | /', // its own item: never two with one name
      'link | /category/news/ | Leads to a page that wasn’t imported: the link still points at the old site | / /about/',
      'link | /page/2/ | Leads to a page that wasn’t imported: the link still points at the old site | /',
      'left | canvas | Left out: a drawing a script paints (canvas) | / /about/',
      'left | video | Left out: a video with no file to copy (a player script feeds it) | /',
      'note | scripts | The site’s scripts weren’t copied — also the ones from www.googletagmanager.com, widget.intercom.io | ',
      'note | languages | The site has other languages (de, fr): they weren’t imported | ',
    ]);
  });

  it('a loss has no part to select: its row is named by what it is', () => {
    const named = Object.fromEntries(report.items.map((i) => [i.what, [plainName(i), partOf(i)]]));
    expect(named.canvas).toEqual(['Canvas', undefined]);
    expect(named.scripts).toEqual(['Scripts', undefined]);
    expect(named['/gone/']).toEqual(['/gone/', undefined]);
  });

  it('a group of files lists them (the agent and the user need the addresses)', () => {
    expect(report.items.find((i) => i.what === '2 files past the limit')?.content).toBe('https://ex.com/a.png\nhttps://ex.com/b.png');
  });

  it('many link targets: the most linked first, 40 at most, the rest counted', () => {
    const many = buildReport('https://ex.com/', pages, Array.from({ length: 45 }, (_, i) => ({ kind: 'link' as const, what: `/t${i}/`, route: i === 44 ? '/about/' : '/' }))
      .concat([{ kind: 'link', what: '/t44/', route: '/' }]));
    const links = many.items.filter((i) => i.kind === 'link');
    expect(links).toHaveLength(41);
    expect(links[0].what).toBe('/t44/');
    expect(links[40]).toMatchObject({ what: '5 more addresses', pages: ['/'] });
    const one = buildReport('https://ex.com/', pages, Array.from({ length: 41 }, (_, i) => ({ kind: 'link' as const, what: `/t${i}/`, route: '/' })));
    expect(one.items.at(-1)?.what).toBe('1 more address');
  });

  it('a saved report with losses reads back; the prompt says what to do about each kind', () => {
    expect(parseReport(JSON.stringify(report))?.items).toEqual(report.items);
    const prompt = promptFor(report.items, report);
    expect(prompt).toContain('- Pages not imported:');
    expect(prompt).toContain('- Links to pages not imported:');
    expect(prompt).toContain('### 1. /gone/ — pages not imported');
  });
});
