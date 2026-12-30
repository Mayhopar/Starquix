/** Which menu items a selected layer gets (2026-12-26 design, part 2). */
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { WrapNode } from '@/components/Editor/localStructuralOps';
import { applyCommand } from '@/store/commands';
import { instanceActions, layerResets } from '../instanceActions';

const INDEX = 'src/pages/index.astro', LAB = 'src/component-pages/Lab.astro';
const CARD = 'src/components/Card.astro', P1 = '~p1111111111111111', P2 = '~p2222222222222222';
type Entry = [string, WrapNode];
const loc = (file: string, line = 5) => ({ file, line, column: 1 });
const body = (file: string): Entry => [`${file}:4:1`, { parentKey: null, tagName: 'main', sourceLocation: loc(file, 4) } as WrapNode];
const placed = (file: string, usageFile: string, parentKey: string | null = null, placement = P1, line = 2): Entry =>
  [`${file}:${line}:1${placement}`, { parentKey, tagName: 'div', sourceLocation: loc(file, line), usageLocation: loc(usageFile) } as WrapNode];

const actionsFor = (entries: Entry[], over: Partial<Parameters<typeof instanceActions>[0]> = {}) =>
  instanceActions({ key: entries[entries.length - 1][0], scannedByKey: new Map(entries), pageFile: INDEX, isMain: false, deletedPaths: [], ...over });

describe('instanceActions', () => {
  it('T11a.1 an instance on a site page gets everything', () => {
    expect(actionsFor([body(INDEX), placed(CARD, INDEX, body(INDEX)[0])])).toEqual({ goTo: 'main', edits: true, detach: true });
    expect(actionsFor([placed(CARD, INDEX)], { deletedPaths: [CARD] })).toEqual({ goTo: 'restore', edits: true, detach: true });
  });

  it('a layout keeps its items and gets no Detach', () => {
    expect(actionsFor([placed('src/layouts/Base.astro', INDEX)])).toEqual({ goTo: 'main', edits: true, detach: false });
  });

  it('T11a.2 a component page: go-to or restore and Detach on an instance, nothing on a main', () => {
    const scan = [placed(CARD, LAB)];
    expect(actionsFor(scan, { pageFile: LAB })).toEqual({ goTo: 'main', edits: false, detach: true });
    expect(actionsFor(scan, { pageFile: LAB, deletedPaths: [CARD] })).toEqual({ goTo: 'restore', edits: false, detach: true });
    expect(actionsFor(scan, { pageFile: LAB, isMain: true })).toBeNull();
    // Not read yet: it may be the main.
    expect(actionsFor(scan, { pageFile: LAB, isMain: null })?.detach).toBe(false);
  });

  it('T11a.2 a variant in its frame gets no Detach', () => {
    const frame: Entry = [`${LAB}:5:1`, { parentKey: null, tagName: 'div', setName: 'Card', sourceLocation: loc(LAB) } as WrapNode];
    expect(actionsFor([frame, placed(CARD, LAB, frame[0])], { pageFile: LAB, isMain: true })).toBeNull();
    expect(actionsFor([frame, placed(CARD, LAB, frame[0])], { pageFile: LAB })?.detach).toBe(false);
  });

  it('T11a.4 the blog list, Media, page numbers and what another component places get no Detach', () => {
    for (const file of ['src/components/BlogSlot.astro', 'src/components/sq/Media.astro', 'src/components/BlogPaginationNumbered.astro']) {
      expect(actionsFor([placed(file, INDEX)])?.detach, file).toBe(false);
    }
    const card = placed(CARD, INDEX);
    expect(actionsFor([card, placed('src/components/Icon.astro', CARD, card[0], P2)])).toEqual({ goTo: 'main', edits: true, detach: false });
  });

  it('nothing for a layer inside an instance, a plain layer, or nothing selected', () => {
    const card = placed(CARD, INDEX);
    expect(actionsFor([card, placed(CARD, INDEX, card[0], P1, 3)])).toBeNull();
    expect(actionsFor([body(INDEX)])).toBeNull();
    expect(actionsFor([card], { key: null })).toBeNull();
  });

  it('the view of one component: its own layers get nothing, an instance placed in it can be detached', () => {
    const root: Entry = [`${CARD}:2:1`, { parentKey: null, tagName: 'div', sourceLocation: loc(CARD, 2) } as WrapNode];
    expect(actionsFor([root], { pageFile: CARD })).toBeNull();
    expect(actionsFor([root, placed('src/components/Icon.astro', CARD, root[0])], { pageFile: CARD })).toEqual({ goTo: 'main', edits: false, detach: true });
  });

  it('a component outside the library can be detached, and has no main to go to', () => {
    expect(actionsFor([placed('src/ui/Card.astro', INDEX)])).toEqual({ goTo: null, edits: false, detach: true });
  });
});

describe('T15a.1 layerResets', () => {
  const at = (line: number, copy = 0, placement = P1, file = CARD) => `${file}:${line}:3${placement}${copy ? `#${copy}` : ''}`;
  const doc = () => {
    const d = new Y.Doc();
    return Object.assign(d, {
      style: (key: string) => {
        applyCommand(d, { type: 'REGISTER_SOURCE_ELEMENT', sourceKey: key, classes: 'a', sourceLocation: { ...loc(key.split(':')[0], Number(key.split(':')[1])), column: 3 } });
        applyCommand(d, { type: 'UPDATE_SOURCE_CLASSES', sourceKey: key, classes: 'a b' });
      },
      text: (key: string) => applyCommand(d, { type: 'UPDATE_SOURCE_TEXT', sourceKey: key, textContent: 'x', originalText: 'y' }),
      image: (key: string) => applyCommand(d, { type: 'UPDATE_IMAGE_ATTRIBUTE', elementId: key, attribute: 'src', value: '/b.jpg' }),
    });
  };
  const items = (d: Y.Doc, key: string, page: string | null = INDEX) => layerResets(d, key, page).map(r => [r.label, r.entries.map(e => e.key)]);

  it('a style and a text change give those two, in the order of the menu', () => {
    const d = doc(); d.style(at(5)); d.text(at(5)); d.text(at(6)); d.image(at(7));
    expect(items(d, at(5))).toEqual([['Reset text', [at(5)]], ['Reset style', [at(5)]]]);
    expect(items(d, at(7))).toEqual([['Reset image', [at(7)]]]);
    expect(items(d, at(8))).toEqual([]);
  });
  it('a copy in a list has the changes of all copies of that layer, and of no other', () => {
    const d = doc(); for (const copy of [0, 1, 2]) { d.text(at(5, copy)); d.text(at(6, copy)); } d.text(at(5, 0, P2));
    expect(items(d, at(5, 1))).toEqual([['Reset text', [at(5), at(5, 1), at(5, 2)]]]);
  });
  it('a layer of a layout has them on a site page', () => {
    const key = at(5, 0, P1, 'src/layouts/Base.astro'), d = doc(); d.style(key);
    expect(items(d, key)).toEqual([['Reset style', [key]]]);
  });
  it("none on a component page, in a component's or a layout's own view, for sq/, for the page's own layer, or before the page is known", () => {
    const sq = at(5, 0, P1, 'src/components/sq/Media.astro'), own = `${INDEX}:5:3`, d = doc();
    for (const key of [at(5), sq, own]) d.text(key);
    for (const page of [LAB, CARD, 'src/layouts/Base.astro', null]) expect(items(d, at(5), page), String(page)).toEqual([]);
    expect(items(d, sq)).toEqual([]);
    expect(items(d, own)).toEqual([]);
    expect(items(d, 'drawn-1')).toEqual([]);
  });
});
