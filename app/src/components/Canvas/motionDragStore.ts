/**
 * The Motion tab's canvas drag. While the tab holds the selected element at the playhead, SelectionOverlay hands a
 * press on that element here in place of its move or reorder drag. dx and dy are page px from the press.
 */
export interface MotionDragTarget { move(dx: number, dy: number): void; end(dx: number, dy: number): void }

let target: MotionDragTarget | null = null;
const listeners = new Set<() => void>();

export const motionDragStore = {
  get: (): MotionDragTarget | null => target,
  set(next: MotionDragTarget | null): void {
    target = next;
    listeners.forEach((l) => l());
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
