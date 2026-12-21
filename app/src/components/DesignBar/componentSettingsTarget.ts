/**
 * Which placed component's settings a selection shows: the nearest component
 * around the element whose tag is in the file on screen. An icon inside a
 * button climbs to the button. With no such tag (a layout or another component
 * places it) the nearest component is shown read-only, naming that file.
 */
import type { SourceLocation } from '@/store/types';
import { isPlacementRoot } from './placementRoot';

interface Node { parentKey?: string | null; sourceLocation?: SourceLocation; usageLocation?: SourceLocation }
export interface SettingsTarget {
  /** The component's outermost element. */
  rootKey: string;
  component: string;
  usage: SourceLocation;
  /** `placed-elsewhere`: the tag is in another file. `loop`: one tag draws several copies. */
  readOnly: null | 'placed-elsewhere' | 'loop';
}

const at = (l?: SourceLocation) => l && `${l.file}:${l.line}:${l.column}`;

export function componentSettingsTarget(key: string | null | undefined, scanned: ReadonlyMap<string, Node>, pageFile: string | null): SettingsTarget | null {
  if (!key || !pageFile || !scanned.has(key)) return null;
  if (scanned.get(key)!.sourceLocation?.file === pageFile) return null; // the page's own element, also inside a slot
  let nearest: SettingsTarget | null = null;
  const seen = new Set<string>();
  for (let cur: string | null | undefined = key; cur && !seen.has(cur); cur = scanned.get(cur)?.parentKey) {
    seen.add(cur);
    const node = scanned.get(cur);
    const component = node?.sourceLocation?.file, usage = node?.usageLocation;
    if (!component || !usage || !/^src\/components\/(?!sq\/)/.test(component) || !isPlacementRoot(cur, scanned)) continue;
    if (usage.file !== pageFile) { nearest ??= { rootKey: cur, component, usage, readOnly: 'placed-elsewhere' }; continue; }
    const copies = [...scanned.values()].filter(n => at(n.sourceLocation) === at(node!.sourceLocation) && at(n.usageLocation) === at(usage));
    return { rootKey: cur, component, usage, readOnly: copies.length > 1 ? 'loop' : null };
  }
  return nearest;
}
