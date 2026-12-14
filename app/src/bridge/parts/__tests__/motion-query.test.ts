/**
 * MOTION_QUERY (Motion tab v3, design: docs/plans/2026-12-14-motion-v3-design.md): the bridge reports the page's CSS
 * animations and resolves classes to CSS. Runs the real geometry part, as grid-geometry.test.ts does.
 */
import { describe, expect, it, vi } from 'vitest';
import { BRIDGE_HEAD_CONSTANTS } from '../head';
import { BRIDGE_UTILS } from '../utils';
import { BRIDGE_GEOMETRY } from '../geometry';

type MotionBridge = {
  sendToParent: ReturnType<typeof vi.fn>;
  handleMotionQuery: (payload: unknown) => void;
  motionAnimations: () => unknown[];
  motionRange: (range: unknown, fallback: number) => number | null;
};

function mount(): MotionBridge {
  function IFrameBridge(this: MotionBridge) {
    this.sendToParent = vi.fn();
  }
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
  new Function('IFrameBridge', `${BRIDGE_HEAD_CONSTANTS}\n${BRIDGE_UTILS}\n${BRIDGE_GEOMETRY}`)(IFrameBridge);
  return new (IFrameBridge as unknown as { new (): MotionBridge })();
}

describe('MOTION_QUERY', () => {
  it('replies null to an unknown kind with the requestId', () => {
    const bridge = mount();
    bridge.handleMotionQuery({ requestId: 'r1', kind: 'nope' });
    expect(bridge.sendToParent.mock.calls.map(c => c[0])).toEqual([{ type: 'MOTION_QUERY_RESULT', payload: { requestId: 'r1', result: null } }]);
  });

  it('reports no animations where getAnimations is missing', () => {
    expect(mount().motionAnimations()).toEqual([]);
  });

  it('places view timeline ranges as % and refuses px offsets', () => {
    const bridge = mount();
    expect(bridge.motionRange('normal', 100)).toBe(100);
    expect(bridge.motionRange({ rangeName: 'cover', offset: { value: 20, unit: 'percent' } }, 0)).toBe(20);
    expect(bridge.motionRange({ rangeName: 'cover', offset: { value: 20, unit: 'px' } }, 0)).toBeNull();
  });
});
