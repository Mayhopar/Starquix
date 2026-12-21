/**
 * D5 (plan 2026-12-20): the dragged key's live offset lives outside React
 * state. It arrives at pointer rate, so as ViewportFrame state every frame
 * would re-render the whole frame; only the Position block subscribes.
 *
 * It carries the key alongside the delta so the block can tell, from one
 * atomic update, whether the offset belongs to the element it shows.
 *
 * Display only: no class write reads this store.
 */
export interface DragOffset {
  key: string;
  dx: number;
  dy: number;
}

let current: DragOffset | null = null;
const listeners = new Set<() => void>();

export const dragOffsetStore = {
  get(): DragOffset | null {
    return current;
  },
  set(offset: DragOffset | null): void {
    if (offset === current) return;
    current = offset;
    listeners.forEach((l) => l());
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
