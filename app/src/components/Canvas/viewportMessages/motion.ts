/** Motion tab answers from the bridge (MOTION_QUERY_RESULT), tagged with this frame's breakpoint. */
import type { ViewportMessageContext } from './context';
import { settleMotionQuery } from '@/components/Footer/motion/motionQuery';

export function handleMotionQueryResult(ctx: ViewportMessageContext, payload: unknown): void {
  const p = payload as { requestId?: unknown; result?: unknown } | null;
  // The frame holds the store's name for the base breakpoint ('base'); the Motion tab asks with the Design bar's ('xs').
  const breakpoint = ctx.refs.breakpoint.current;
  if (p && typeof p.requestId === 'string') settleMotionQuery(p.requestId, p.result, breakpoint === 'base' ? 'xs' : breakpoint ?? null);
}
