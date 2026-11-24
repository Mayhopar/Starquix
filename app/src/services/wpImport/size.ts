/**
 * WordPress import: width/height classes from what the browser drew. We see sizes, not intent, so each range's two
 * samples decide: fills its parent → nothing / w-full; same share of the parent → %; same px → px.
 */
import { valueAt, type WpIr } from './types';

const REPLACED = new Set(['img', 'video', 'iframe', 'svg', 'canvas']);
const near = (a: number, b: number) => Math.abs(a - b) <= 1;
const px = (n: number) => `${Math.round(n * 100) / 100}px`;

export function widthClass(ir: WpIr, i: number, r: number): string | null {
  const n = ir.nodes[i]!;
  const [wl, wh] = [n.box[r * 2][0], n.box[r * 2 + 1][0]];
  const [pl, ph] = [n.pcw[r * 2], n.pcw[r * 2 + 1]];
  const display = valueAt(ir, i, 'display', r);
  if (display === 'none') return null;
  const position = valueAt(ir, i, 'position', r);
  if (position === 'absolute' || position === 'fixed') return `w-[${px(wh)}]`; // shortcut: widest sample; % offsets drift
  const parentDisplay = n.parent >= 0 ? valueAt(ir, n.parent, 'display', r) : 'block';
  if (/grid/.test(parentDisplay)) return null; // the grid track decides
  const replaced = REPLACED.has(n.tag);
  if (!replaced && display.startsWith('inline')) return null; // content decides
  const fills = near(wl, pl) && near(wh, ph);
  const maxW = parseFloat(valueAt(ir, i, 'max-width', r));
  const capped = !Number.isNaN(maxW) && near(wl, Math.min(maxW, pl)) && near(wh, Math.min(maxW, ph));
  if (!replaced && !/flex/.test(parentDisplay) && (fills || capped)) return null; // a block fills / max-width caps it
  if (fills) return 'w-full';
  const [ratioLo, ratioHi] = [(wl / pl) * 100, (wh / ph) * 100];
  if (Number.isFinite(ratioHi) && Math.abs(ratioLo - ratioHi) < 0.5) return `w-[${Math.round(ratioHi * 100) / 100}%]`;
  if (near(wl, wh)) return `w-[${px(wh)}]`;
  return `w-[${px(wh)}]`; // shortcut: no rule explains it, the widest sample wins; fit a calc() if real sites need it
}

export function heightClass(ir: WpIr, i: number, r: number): string | null {
  const n = ir.nodes[i]!;
  const h = n.box[r * 2 + 1][1];
  if (valueAt(ir, i, 'display', r) === 'none') return null;
  const position = valueAt(ir, i, 'position', r);
  if (position === 'absolute' || position === 'fixed') return `h-[${px(h)}]`;
  if (REPLACED.has(n.tag)) {
    const w = widthClass(ir, i, r);
    const fluid = w === null || w === 'w-full' || w.endsWith('%]');
    return n.tag === 'img' && fluid && valueAt(ir, i, 'object-fit', r) === 'fill' ? 'h-auto' : `h-[${px(h)}]`;
  }
  return n.children.length === 0 && h > 0 ? `h-[${px(h)}]` : null; // an empty box (spacer, background) keeps its height
}
