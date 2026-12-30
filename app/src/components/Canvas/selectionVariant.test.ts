/**
 * Regression: a plain created section (add_page_content → type 'frame' +
 * staticMarkup, no componentType) must select with the NORMAL blue outline,
 * not the cyan component one. Its rendered root key is `${id}:section-0`
 * (never the bare Yjs id), and the old variant logic returned 'component'
 * for every key that missed the elements map.
 */
import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { selectionVariantForKey, selectionVariantOf } from './selectionVariant';

function docWith(entries: Record<string, Record<string, unknown>>): Y.Doc {
  const doc = new Y.Doc();
  doc.transact(() => {
    const elements = doc.getMap('elements');
    for (const [id, fields] of Object.entries(entries)) {
      const yEl = new Y.Map();
      for (const [k, v] of Object.entries(fields)) yEl.set(k, v);
      elements.set(id, yEl);
    }
  });
  return doc;
}

describe('selectionVariantForKey', () => {
  it('plain frame section selected by child key → normal (the bug)', () => {
    const doc = docWith({
      'el-ai': { type: 'frame', staticMarkup: '<section class="py-16"></section>' },
    });
    expect(selectionVariantForKey(doc, 'el-ai:section-0')).toBe('normal');
  });

  it('component instance child key → component', () => {
    const doc = docWith({
      'el-hero': { type: 'component', componentType: 'Hero', staticMarkup: '<section></section>' },
    });
    expect(selectionVariantForKey(doc, 'el-hero:section-0')).toBe('component');
  });

  it('direct Yjs hits keep their variants', () => {
    const doc = docWith({
      'el-frame': { type: 'frame' },
      'el-inst': { type: 'instance' },
      'el-slot': { type: 'frame', slotType: 'slot' },
      'el-blog': { type: 'frame', slotType: 'blog' },
    });
    expect(selectionVariantForKey(doc, 'el-frame')).toBe('normal');
    expect(selectionVariantForKey(doc, 'el-inst')).toBe('component');
    expect(selectionVariantForKey(doc, 'el-slot')).toBe('slot');
    expect(selectionVariantForKey(doc, 'el-blog')).toBe('blog');
  });

  it('unknown owner keeps the cyan fallback; null key is normal', () => {
    const doc = docWith({});
    expect(selectionVariantForKey(doc, 'el-ghost:div-0')).toBe('component');
    expect(selectionVariantForKey(doc, null)).toBe('normal');
  });
});

/** The owner, 29 December 2026: a detached layer is a normal container, so its frame is yellow, not purple. */
describe('selectionVariantOf: the layers of a project', () => {
  const PAGE = 'src/pages/index.astro', CARD = 'src/components/Card.astro', LAB = 'src/component-pages/Lab.astro';
  const frame = (key: string, openFile: string | null, layer: { tagName?: string; parentKey?: string | null; setName?: string } = {}) =>
    selectionVariantOf(selectionVariantForKey(docWith({}), key), key, { tagName: 'div', parentKey: `${PAGE}:4:1`, ...layer }, openFile);

  it.each<[string, string, string, Parameters<typeof frame>[2], string]>([
    ['a container of the page', `${PAGE}:9:7`, PAGE, {}, 'normal'],
    ['a copy of a component', `${CARD}:5:1~s1`, PAGE, {}, 'component'],
    ['a layer inside that copy', `${CARD}:6:3~s1`, PAGE, { parentKey: `${CARD}:5:1~s1` }, 'component'],
    ['a layer of a component page', `${LAB}:9:3`, LAB, { parentKey: `${LAB}:4:1` }, 'normal'],
    ['the frame of a set', `${LAB}:9:3`, LAB, { parentKey: `${LAB}:4:1`, setName: 'Card' }, 'component'],
    ['the component in its own view', `${CARD}:5:1`, CARD, { parentKey: null }, 'component'],
    ['a layer inside it there', `${CARD}:6:3`, CARD, { parentKey: `${CARD}:5:1` }, 'normal'],
    ['a slot', `${PAGE}:9:7`, PAGE, { tagName: 'slot' }, 'slot'],
  ])('%s', (_what, key, openFile, layer, variant) => {
    expect(frame(key, openFile, layer)).toBe(variant);
  });
});
