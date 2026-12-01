import { describe, it, expect } from 'vitest';
import { parseIr, valueAt } from '../types';
import { makeIr, six } from './fixtures';

describe('parseIr', () => {
  it('accepts a well-formed capture', () => {
    const ir = makeIr([{ tag: 'body', children: [1] }, { tag: 'p', children: ['Hi'] }]);
    expect(parseIr(ir)).toBe(ir);
    const hovered = makeIr([{ tag: 'body', children: [1] }, { tag: 'a', children: ['Hi'], transition: 'color 0.2s', hover: [{ by: 0, style: { color: [null, ...six('red').slice(1)] } }] }]);
    expect(parseIr(hovered)).toBe(hovered);
    const sampled = { ...ir, ranges: [{ width: 375 }, { width: 783 }], nodes: ir.nodes.map((n) => n && { ...n, box: [[1, 1], [1, 1]] as Array<[number, number]> }) };
    expect(parseIr(sampled)).toBe(sampled); // a capture names no breakpoints: it says where it sampled (growth ledger, O)
    const opened = makeIr([{ tag: 'body', children: [1, 2], open: [{ by: 2, style: { color: six('red') } }] }, { tag: 'a', children: ['One'] },
      { tag: 'a', children: ['Two'], control: { pick: true, back: 1 } }]);
    expect(parseIr(opened)).toBe(opened);
    const turned = makeIr([{ tag: 'body', children: [1, 2, 3] }, { tag: 'div', track: { loop: true, auto: 4000 } }, { tag: 'a', turns: '-1' }, { tag: 'a', turns: '3' }]);
    expect(parseIr(turned)).toBe(turned); // a slider's row, an arrow, a dot (growth ledger, R)
    expect(parseIr({ ...ir, findings: [{ kind: 'click', node: 1, sig: 'BUTTON||menu|Menu', probed: true, changed: 2 },
      { kind: 'popup', what: 'Subscribe', source: 'overlay' }, { kind: 'form', node: 0, form: { method: 'GET', action: '/', fields: ['search'] } }] })).toBeTruthy();
  });
  it.each([
    ['no body first', { nodes: [null] }],
    ['a tag that is not a tag', { nodes: [{ ...makeIr([{ tag: 'body' }]).nodes[0], tag: 'x y' }] }],
    ['a child pointing backwards', { nodes: makeIr([{ tag: 'body', children: [0] }]).nodes }],
    ['a style with the wrong sample count', { nodes: makeIr([{ tag: 'body', style: { color: ['a'] } }]).nodes }],
    ['a finding of an unknown kind', { findings: [{ kind: 'hover' }] }],
    ['a finding pointing past the nodes', { findings: [{ kind: 'motion', node: 1, changes: ['class'] }] }],
    ['a finding with oversized text', { findings: [{ kind: 'click', node: 0, probed: true, content: 'x'.repeat(2001) }] }],
    ['a finding with a field of the wrong type', { findings: [{ kind: 'form', node: 0, form: { method: 'GET', action: '/', fields: 'search' } }] }],
    ['too many findings', { findings: Array.from({ length: 501 }, () => ({ kind: 'form', node: 0 })) }],
    ['extra image sizes that are not URLs as text', { assetSizes: [1] }],
    ['a hover look with the wrong sample count', { nodes: makeIr([{ tag: 'body', hover: [{ by: 0, style: { color: ['a'] } }] }]).nodes }],
    ['a hover look waiting for no node', { nodes: makeIr([{ tag: 'body', hover: [{ by: 7, style: {} }] }]).nodes }],
    ['an open look waiting for no node', { nodes: makeIr([{ tag: 'body', open: [{ by: 7, style: {} }] }]).nodes }],
    ['an open look with the wrong sample count', { nodes: makeIr([{ tag: 'body', open: [{ by: 0, style: { color: ['a'] } }] }]).nodes }],
    ['a control without its kind', { nodes: makeIr([{ tag: 'body', control: {} as { pick: boolean } }]).nodes }],
    ['a control whose way back is no node', { nodes: makeIr([{ tag: 'body', control: { pick: true, back: 3 } }]).nodes }],
    ['a track that doesn’t say whether it is endless', { nodes: makeIr([{ tag: 'body', track: {} as { loop: boolean } }]).nodes }],
    ['a track that turns by itself faster than a slide can be read', { nodes: makeIr([{ tag: 'body', track: { loop: true, auto: 20 } }]).nodes }],
    ['a control that turns its track to nowhere', { nodes: makeIr([{ tag: 'body', turns: 'onclick=alert(1)' }]).nodes }],
    ['sample widths that don’t rise', { ranges: [{ width: 783 }, { width: 375 }] }],
    ['a sample width that is no number', { ranges: [{ width: 'wide' }] }],
    ['a transition that is not text', { nodes: makeIr([{ tag: 'body', transition: 5 as unknown as string }]).nodes }],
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
