import { isComponentPageFile } from './componentPages';
import type { ScannedElement } from '@/context/SelectionContext';

/** Recognize the generated Assets canvas, including existing unmarked pages. */
export function isComponentPageArtboard(node: ScannedElement | undefined): boolean {
  if (!node || node.parentKey || !isComponentPageFile(node.sourceLocation?.file) || node.tagName.toLowerCase() !== 'div' || node.setName) return false;
  const classes = new Set((node.classes ?? '').split(/\s+/).filter(Boolean));
  return classes.size === 3 && ['relative', 'w-full', 'min-h-screen'].every(name => classes.has(name));
}

/** A free spot for a new component: below everything the artboard holds, in its
 *  coordinates. Null without an artboard. */
export function freeArtboardSpot(nodes: readonly ScannedElement[]): { x: number; y: number } | null {
  const artboard = nodes.find(node => isComponentPageArtboard(node));
  if (!artboard) return null;
  const bottoms = nodes.filter(node => node.parentKey === artboard.key).map(node => node.rect.top + node.rect.height - artboard.rect.top);
  return { x: 40, y: Math.round(Math.max(0, ...bottoms)) + 40 };
}

export function omitComponentPageArtboards(nodes: readonly ScannedElement[]): ScannedElement[] {
  const hidden = new Map(nodes.filter(isComponentPageArtboard).map(node => [node.key, node.parentKey]));
  return nodes.filter(node => !hidden.has(node.key)).map(node => {
    let parentKey = node.parentKey;
    while (parentKey && hidden.has(parentKey)) parentKey = hidden.get(parentKey)!;
    return parentKey === node.parentKey ? node : { ...node, parentKey };
  });
}
