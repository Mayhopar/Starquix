/**
 * THE one in-flight guard for local-mode structural file writes (task-133).
 * Every path that issues a structural write to the user's real files —
 * delete/move (localStructuralOps), ⌘K component insert (localComponentInsert),
 * canvas draw (localDrawInsert), AI tools (commandTools), and undo/redo replay
 * (UndoContext) — must acquire this before writing. Never create a second flag.
 *
 * SEQUENCING RULE (binding): one structural write per gesture; callers must
 * never issue overlapping writes to the same file — a second write computed
 * against pre-HMR line numbers resolves the SAME stale file:line to whichever
 * sibling moved into it (successive-sibling corruption).
 *
 * This module is SIDE-EFFECT FREE (pure + testable). Gestures never get a
 * refusal: they await acquireStructuralWrite() and run in arrival order
 * (2026-11-10; task-148's "Still saving the last change" toast and Undo's
 * "busy" copy are gone). Only automatic background work uses the try form.
 *
 * Lives in store/ (not components/) so context-layer consumers (UndoContext)
 * don't import from the components layer.
 */
/** One hold of the guard. `quiet`: it writes nothing and makes no undo step of its own. */
interface Turn { quiet: boolean; start: () => void; ended: Array<() => void> }
let holder: Turn | null = null;
/** Those waiting their turn, first come first served. */
const turns: Turn[] = [];

/**
 * Automatic background work only (DesignBar's quiet upgrades): false when a
 * write is in flight or a gesture is waiting — skip, the next scan retries.
 * On true the caller MUST release() in a finally.
 */
export function tryAcquireStructuralWrite(): boolean {
  if (holder) return false;
  holder = { quiet: true, start: () => {}, ended: [] };
  return true;
}

/**
 * A user's gesture (or the AI's, or Undo/Redo): resolves when it is this
 * gesture's turn — never refused (owner 2026-11-10: "there should be no
 * refusals … nothing should be lost"). Safe for a gesture captured against an
 * older scan: every write projects its coordinates through the accepted
 * identity maps (sourceGesture.resolve). The caller MUST release() in a finally.
 *
 * 'quiet': a hold ⌘Z must not wait for as a step of the user: a read, or the
 * replay of an undo itself.
 */
export function acquireStructuralWrite(kind?: 'quiet'): Promise<void> {
  const turn: Turn = { quiet: kind === 'quiet', start: () => {}, ended: [] };
  if (!holder) {
    holder = turn;
    return Promise.resolve();
  }
  return new Promise((resolve) => { turn.start = resolve; turns.push(turn); });
}

export function releaseStructuralWrite(): void {
  const ended = holder?.ended ?? [];
  holder = turns.shift() ?? null;
  holder?.start(); // handed straight on: a background try never jumps the queue
  for (const done of ended) done();
}

/** The gestures already started, saving or waiting their turn: resolves when the last of them is through. null: none. */
export function structuralGesturesInFlight(): Promise<void> | null {
  const last = [holder, ...turns].filter(turn => turn && !turn.quiet).pop();
  return last ? new Promise(resolve => last.ended.push(resolve)) : null;
}

/** Test-only: the in-flight tests leave a write pending on purpose. */
export function _resetStructuralWriteInFlightForTests(): void {
  holder = null;
  turns.length = 0;
}
