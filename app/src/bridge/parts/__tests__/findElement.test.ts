// Covers IFrameBridge.prototype.handleFindElement (the import report: a part → its key on the canvas).
import { describe, it, expect, beforeEach } from 'vitest';
import { mountBridgeForTest, resetHarnessDom, type HarnessBridge } from './harness';

type FindBridge = HarnessBridge & { handleFindElement: (p: { requestId: string; tag: string; id?: string; name?: string; size?: number }) => void };
let bridge: FindBridge;
const lastReply = () => {
  const calls = (bridge.sendToParent as unknown as { mock: { calls: Array<[{ type: string; payload?: unknown }]> } })
    .mock.calls.filter(c => c[0]?.type === 'ELEMENT_FOUND');
  return calls.length ? calls[calls.length - 1][0].payload : null;
};

beforeEach(() => {
  resetHarnessDom();
  bridge = mountBridgeForTest() as FindBridge;
  document.body.innerHTML = `
    <header data-key="h"><button data-key="b" aria-label="Open menu">≡</button></header>
    <section data-key="s" id="hero"><div data-key="d"><p data-key="p1">Slide
      one</p><p data-key="p2">Slide two</p></div></section>`;
});

describe('handleFindElement', () => {
  it('by id first', () => {
    bridge.handleFindElement({ requestId: 'r1', tag: 'section', id: 'hero', name: 'whatever' });
    expect(lastReply()).toEqual({ requestId: 'r1', key: 's' });
  });
  it('else an element of the tag whose words start with the name, whitespace ignored', () => {
    bridge.handleFindElement({ requestId: 'r2', tag: 'div', name: 'Slide one Slide two' });
    expect(lastReply()).toEqual({ requestId: 'r2', key: 'd' });
    bridge.handleFindElement({ requestId: 'r3', tag: 'p', name: 'Slide two' });
    expect(lastReply()).toEqual({ requestId: 'r3', key: 'p2' });
  });
  it('among wrappers that start with the same words: the one holding as many letters as the part (the smallest without a size)', () => {
    document.body.innerHTML = `
      <div data-key="page"><div data-key="hero"><h1>Build sites</h1><p>Fast</p></div><div>Pricing Plans and more</div></div>`;
    bridge.handleFindElement({ requestId: 'r6', tag: 'div', name: 'Build sites Fast', size: 14 });
    expect(lastReply()).toEqual({ requestId: 'r6', key: 'hero' });
    bridge.handleFindElement({ requestId: 'r7', tag: 'div', name: 'Build sites' }); // a report from before sizes
    expect(lastReply()).toEqual({ requestId: 'r7', key: 'hero' });
  });
  it('or by its aria-label', () => {
    bridge.handleFindElement({ requestId: 'r4', tag: 'button', name: 'Open menu' });
    expect(lastReply()).toEqual({ requestId: 'r4', key: 'b' });
  });
  it('always replies: key null when nothing matches; ignores a payload without a request', () => {
    bridge.handleFindElement({ requestId: 'r5', tag: 'nav', name: 'Nope' });
    expect(lastReply()).toEqual({ requestId: 'r5', key: null });
    expect(() => bridge.handleFindElement({} as never)).not.toThrow();
  });
});
