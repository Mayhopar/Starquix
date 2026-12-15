import { afterEach, describe, expect, it, vi } from 'vitest';
import { askFrames, settleMotionQuery } from './motionQuery';

describe('askFrames', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  const lastRequestId = (spy: { mock: { calls: unknown[][] } }) =>
    (spy.mock.calls[spy.mock.calls.length - 1][0] as { payload: { requestId: string } }).payload.requestId;

  it('takes the answer from the frame on the asked breakpoint', async () => {
    const post = vi.spyOn(window, 'postMessage');
    const answer = askFrames<number>({ kind: 'animations' }, 'lg');
    const id = lastRequestId(post);
    settleMotionQuery(id, 1, 'xs');
    settleMotionQuery(id, 2, 'lg');
    await expect(answer).resolves.toBe(2);
  });

  it('falls back to another frame after 400 ms', async () => {
    vi.useFakeTimers();
    const post = vi.spyOn(window, 'postMessage');
    const answer = askFrames<number>({ kind: 'animations' }, 'lg');
    settleMotionQuery(lastRequestId(post), 7, 'md');
    await vi.advanceTimersByTimeAsync(400);
    await expect(answer).resolves.toBe(7);
  });

  it('resolves null when no frame answers in 3 s', async () => {
    vi.useFakeTimers();
    const answer = askFrames({ kind: 'animations' }, 'lg');
    await vi.advanceTimersByTimeAsync(3000);
    await expect(answer).resolves.toBeNull();
  });
});
