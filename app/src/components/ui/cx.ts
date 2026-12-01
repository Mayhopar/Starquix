/**
 * cx - class joiner for the ui/ kit.
 *
 * twMerge-based so caller `className` overrides win over component defaults
 * (e.g. `<Row className="pl-0">` beats the built-in `pl-1`).
 */
import { extendTailwindMerge } from 'tailwind-merge';

/** The kit's radius tokens (rounded-inner / rounded-outer) are radii too: a caller's rounded-* replaces them. */
const twMerge = extendTailwindMerge({ extend: { theme: { radius: ['inner', 'outer'] } } });

export function cx(...parts: Array<string | false | null | undefined>): string {
  return twMerge(parts.filter(Boolean).join(' '));
}
