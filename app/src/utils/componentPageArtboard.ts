import { isComponentPageFile } from './componentPages';
import type { ScannedElement } from '@/context/SelectionContext';

/** Recognize the generated Assets canvas, including existing unmarked pages. */
export function isComponentPageArtboard(node: ScannedElement | undefined): boolean {
  if (!node || node.parentKey || !isComponentPageFile(node.sourceLocation?.file) || node.tagName.toLowerCase() !== 'div' || node.setName) return false;
  const classes = new Set((node.classes ?? '').split(/\s+/).filter(Boolean));
  return classes.size === 3 && ['relative', 'w-full', 'min-h-screen'].every(name => classes.has(name));
}

export function omitComponentPageArtboards(nodes: readonly ScannedElement[]): ScannedElement[] {
  const hidden = new Map(nodes.filter(isComponentPageArtboard).map(node => [node.key, node.parentKey]));
  return nodes.filter(node => !hidden.has(node.key)).map(node => {
    let parentKey = node.parentKey;
    while (parentKey && hidden.has(parentKey)) parentKey = hidden.get(parentKey)!;
    return parentKey === node.parentKey ? node : { ...node, parentKey };
  });
}
