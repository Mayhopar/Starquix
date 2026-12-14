/**
 * Questions from the Motion tab to the canvas frames (bridge MOTION_QUERY, design:
 * docs/plans/2026-12-14-motion-v3-design.md). Every frame answers; the frame showing `breakpoint` wins, because lg:
 * classes only run there. Another frame's answer is taken after 400 ms, and no answer in 3 s gives null.
 */
type Query = { kind: 'animations' } | { kind: 'resolve'; key: string; base: string[]; add: string[] };
interface Pending { breakpoint: string; settle: (v: unknown) => void; fallback?: unknown; timer: ReturnType<typeof setTimeout> }
const pending = new Map<string, Pending>();
let seq = 0;

/** `breakpoint`: the canvas frame's breakpoint as the Design bar names it ('xs' for the base frame). */
export function askFrames<T>(query: Query, breakpoint: string): Promise<T | null> {
  const requestId = `motion-${++seq}`;
  return new Promise((resolve) => {
    const settle = (v: unknown) => {
      const p = pending.get(requestId);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(requestId);
      resolve((v ?? null) as T | null);
    };
    pending.set(requestId, { breakpoint, settle, timer: setTimeout(() => settle(pending.get(requestId)?.fallback), 3000) });
    window.postMessage({ type: 'SYNC_MOTION_QUERY', payload: { requestId, ...query } }, '*');
  });
}

export function settleMotionQuery(requestId: string, result: unknown, breakpoint: string | null): void {
  const p = pending.get(requestId);
  if (!p) return;
  if (breakpoint === p.breakpoint) { p.settle(result); return; }
  if (p.fallback !== undefined) return;
  p.fallback = result;
  clearTimeout(p.timer);
  p.timer = setTimeout(() => p.settle(p.fallback), 400);
}
