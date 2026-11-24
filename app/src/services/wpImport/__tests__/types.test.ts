import { describe, it, expect } from 'vitest';
import { parseIr, valueAt } from '../types';
import { makeIr, six } from './fixtures';

describe('parseIr', () => {
  it('accepts a well-formed capture', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'p', children: ['Hi'] }]);
    expect(parseIr(ir)).toBe(ir);
  });
  it.each([
    ['no body first', { nodes: [null] }],
    ['a tag that is not a tag', { nodes: [{ ...makeIr([{ tag: 'body' }]).nodes[0], tag: 'x y' }] }],
    ['a child pointing backwards', { nodes: makeIr([{ tag: 'body', children: [0] }]).nodes }],
    ['a style with the wrong sample count', { nodes: makeIr([{ tag: 'body', style: { color: ['a'] } }]).nodes }],
  ])('rejects %s', (_name, patch) => {
    expect(() => parseIr({ ...makeIr([{ tag: 'body' }]), ...patch })).toThrow(/Bad capture/);
  });
});

describe('valueAt', () => {
  it('reads the breakpoint’s sample, inherits from the parent, else the UA default', () => {
    const ir = makeIr([
      { tag: 'body', style: { color: six('a', 'b', 'c', 'd', 'e', 'f') }, children: [1] },
      { tag: 'p', children: ['x'] },
    ]);
    expect(valueAt(ir, 0, 'color', 1)).toBe('b');
    expect(valueAt(ir, 1, 'color', 5)).toBe('f');
    expect(valueAt(ir, 1, 'padding-top', 0)).toBe('0px');
  });
});
