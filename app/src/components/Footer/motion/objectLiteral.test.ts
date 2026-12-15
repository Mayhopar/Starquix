import { describe, expect, it } from 'vitest';
import { readObject } from './objectLiteral';

const at = (src: string) => readObject(src, src.indexOf('{'));

describe('readObject', () => {
  it('reads quoted and bare keys, strings and numbers, with positions', () => {
    const src = `x = { 'dl-z': { '0%, 49.9%': { zIndex: '0' } }, "a": 1, b: "two" };`;
    const o = at(src);
    expect(o.entries.map(e => e.key)).toEqual(['dl-z', 'a', 'b']);
    expect(o.entries.map(e => e.quoted)).toEqual(["'", '"', '']);
    const dl = o.entries[0].value;
    if (dl.kind !== 'object') throw new Error('object expected');
    expect(dl.entries[0].key).toBe('0%, 49.9%');
    expect(src.slice(dl.entries[0].start, dl.entries[0].end)).toBe(`'0%, 49.9%': { zIndex: '0' }`);
    expect(o.entries[1].value).toMatchObject({ kind: 'number', value: '1' });
    expect(o.entries[2].value).toMatchObject({ kind: 'string', value: 'two', quote: '"' });
    expect(src.slice(o.start, o.end)).toBe(src.slice(4, -1));
  });

  it('skips comments and a trailing comma', () => {
    const o = at(`{\n  // note\n  a: '1', /* b */\n  c: '2',\n}`);
    expect(o.entries.map(e => e.key)).toEqual(['a', 'c']);
  });

  it('returns code for spreads, calls, templates and shorthands', () => {
    const o = at('{ ...base, a: f(1, { b: 2 }), c: `t${x}`, keyframes, d: \'ok\' }');
    expect(o.entries.map(e => [e.key, e.value.kind])).toEqual([
      ['', 'code'], ['a', 'code'], ['c', 'code'], ['', 'code'], ['d', 'string'],
    ]);
  });

  it('keeps calc() strings whole', () => {
    const o = at(`{ to: { translate: 'calc(var(--dl-rx) * cos(var(--dl-tilt))) 0px' } }`);
    const to = o.entries[0].value;
    if (to.kind !== 'object') throw new Error('object expected');
    expect(to.entries[0].value).toMatchObject({ kind: 'string', value: 'calc(var(--dl-rx) * cos(var(--dl-tilt))) 0px' });
  });

  it('throws on an unclosed object', () => {
    expect(() => at('{ a: 1')).toThrow();
  });
});
