import { describe, expect, it } from 'vitest';
import { readDeletedMark, withDeletedMark, withoutDeletedMark } from '../deletedMark';

const main = { page: 'src/component-pages/Lab.astro', markup: '<Button class="absolute left-[80px]" label={"a\nb"} />' };

describe('the mark of a deleted component', () => {
  it('round trip keeps every other byte', () => {
    for (const source of ['---\nconst a = 1;\n---\n<b />\n', '<b />\n', '---\r\nconst a = 1;\r\n---\r\n<b />\r\n']) {
      for (const m of [main, null]) {
        const marked = withDeletedMark(source, m);
        expect(readDeletedMark(marked)).toEqual(m);
        expect(withoutDeletedMark(marked)).toBe(source);
      }
    }
  });

  it('is one line, also for markup with line breaks and U+2028', () => {
    const marked = withDeletedMark('---\n---\n<b />\n', { ...main, markup: 'a\nb\u2028c' });
    expect(marked.split(/\r\n|[\n\u2028\u2029]/).filter(l => l.includes('@sq-deleted'))).toHaveLength(1);
    expect(marked.split('\n')).toHaveLength(5);
  });

  it('an unmarked file, a mark in the template and broken JSON', () => {
    expect(readDeletedMark('---\n---\n<b>// @sq-deleted</b>\n')).toBeUndefined();
    expect(readDeletedMark('---\n// @sq-deleted {oops\n---\n<b />\n')).toBeNull();
  });

  it.each([
    ['an empty frontmatter that was there before', '---\n---\n<b />\n'],
    ['the same with Windows line endings', '---\r\n---\r\n<b />\r\n'],
    ['a blank line before the fence', '\n---\nconst a = 1;\n---\n<b />\n'],
    ['a BOM before the fence', '\uFEFF---\r\nconst a = 1;\r\n---\r\n<b />\r\n'],
    ['no frontmatter, Windows line endings', '<b />\r\n<i />\r\n'],
    ['no frontmatter, a BOM', '\uFEFF<b />\n'],
    ['a template that starts with blank lines', '\n\n<b />'],
    ['an empty file', ''],
  ])('%s: marked once, and back to the same bytes', (_name, source) => {
    for (const m of [main, null]) {
      const marked = withDeletedMark(source, m);
      expect(readDeletedMark(marked)).toEqual(m);
      expect(marked.match(/^---[ \t]*\r?$/gm)?.length ?? 0).toBe(source.startsWith('\uFEFF---') ? 1 : 2);
      if (source.includes('\r\n')) expect(marked).not.toMatch(/[^\r]\n/);
      expect(withoutDeletedMark(marked)).toBe(source);
    }
  });

  it.each(['"', "'", '&', '<', '{', '\n', '\r\n', '\u2028', '\u2029', '---', '-----', '\n---\n', '\\u002d', '*/ // @sq-deleted'])('markup with %j reads back exactly and leaves the template alone', (text) => {
    const m = { page: 'src/component-pages/a---b.astro', markup: `<Card a=${text}b />` };
    for (const source of ['---\nconst a = 1;\n---\n<b />\n', '<b />\n']) {
      const marked = withDeletedMark(source, m);
      expect(readDeletedMark(marked)).toEqual(m);
      expect(marked.split(/\r\n|[\n\r\u2028\u2029]/).filter(l => l.includes('@sq-deleted'))).toHaveLength(1);
      expect(marked.replace(/^---[\s\S]*?---\s*/, '')).toBe('<b />\n');
      expect(withoutDeletedMark(marked)).toBe(source);
    }
  });

  it('marking again replaces the mark', () => {
    const once = withDeletedMark('<b />\n', main);
    expect(withDeletedMark(once, null)).toBe(withDeletedMark('<b />\n', null));
  });

  it('a line written above or below it later loses neither the mark nor the line', () => {
    const marked = withDeletedMark('<b />\n', main);
    const edited = marked.replace('---\n', '---\nconst x = 1;\n');
    expect(readDeletedMark(edited)).toEqual(main);
    expect(withoutDeletedMark(edited)).toBe('---\nconst x = 1;\n---\n<b />\n');
  });

  it('JSON of another shape is a mark without a main; other words are no mark', () => {
    expect(readDeletedMark('---\n// @sq-deleted {"page":1}\n---\n')).toBeNull();
    expect(readDeletedMark('---\n// @sq-deleted null\n---\n')).toBeNull();
    expect(readDeletedMark('---\n// @sq-deletedish\n---\n')).toBeUndefined();
    expect(withoutDeletedMark('---\n// @sq-deletedish\n---\n')).toBe('---\n// @sq-deletedish\n---\n');
  });
});
