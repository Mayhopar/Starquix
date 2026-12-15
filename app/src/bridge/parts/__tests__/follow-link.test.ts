/**
 * data-sq-follow: an opt-in link (the web demo tour's "Next step" buttons) is followed on a plain canvas click in design
 * mode, where every other click only selects: the bridge reports it, and the editor decides (previewNavigation.ts).
 * ⌘/Ctrl/Shift-click still selects it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mountBridgeForTest, resetHarnessDom, type HarnessBridge } from './harness';

type LocalWindow = Window & { __SQ_LOCAL_MODE__?: boolean };
type Sent = { type: string; payload?: Record<string, unknown> };

const sent = (bridge: HarnessBridge): Sent[] => (bridge.sendToParent as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0] as Sent);
const click = (target: Element, mods: Partial<MouseEvent> = {}) =>
  ({ target, clientX: 1, clientY: 1, detail: 1, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...mods }) as unknown as MouseEvent;

function mount(local: boolean): HarnessBridge {
  if (local) (window as LocalWindow).__SQ_LOCAL_MODE__ = true;
  const bridge = mountBridgeForTest();
  (bridge.sendToParent as ReturnType<typeof vi.fn>).mockClear();
  return bridge;
}

describe('data-sq-follow links in design mode', () => {
  beforeEach(() => resetHarnessDom());
  afterEach(() => { delete (window as LocalWindow).__SQ_LOCAL_MODE__; vi.restoreAllMocks(); });

  it.each([[true], [false]])('local=%s: reports the page to the editor instead of navigating or selecting', (local) => {
    const bridge = mount(local);
    document.body.innerHTML = '<section data-key="s"><a data-key="a" data-sq-follow href="/2-design?x=1#top"><span id="t">Next</span></a></section>';
    bridge.handleClick(click(document.getElementById('t')!));
    expect(sent(bridge)).toEqual([{ type: 'PREVIEW_NAVIGATE', payload: { href: '/2-design', follow: true } }]);
  });

  it.each([['metaKey'], ['ctrlKey'], ['shiftKey']])('%s-click selects instead of following', (mod) => {
    const bridge = mount(true);
    document.body.innerHTML = '<a id="l" data-key="a" data-sq-follow href="/next">Next</a>';
    bridge.handleClick(click(document.getElementById('l')!, { [mod]: true } as Partial<MouseEvent>));
    expect(sent(bridge).some((m) => m.type === 'PREVIEW_NAVIGATE')).toBe(false);
  });

  it.each([
    ['a link without the attribute', '<a id="l" data-key="a" href="/next">Next</a>'],
    ['another site', '<a id="l" data-key="a" data-sq-follow href="https://example.com/">Out</a>'],
    ['a new tab', '<a id="l" data-key="a" data-sq-follow href="/next" target="_blank">Next</a>'],
    ['an in-page anchor', '<a id="l" data-key="a" data-sq-follow href="#top">Top</a>'],
  ])('%s is not followed', (_label, html) => {
    const bridge = mount(true);
    document.body.innerHTML = html;
    bridge.handleClick(click(document.getElementById('l')!));
    expect(sent(bridge).some((m) => m.type === 'PREVIEW_NAVIGATE')).toBe(false);
  });
});
