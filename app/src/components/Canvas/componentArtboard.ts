import { useSyncExternalStore } from 'react';
import { HEX } from '../../../../preview-template/src/plugins/sq-backdrop.js';

// Assets and Design use a file path. The iframe uses the component viewer route.
// Layouts and page templates share that viewer but own their own document.
// A component page (src/component-pages/) is editor workspace and opens as an
// artboard through the same viewer.
export function isComponentArtboard(path: string | null | undefined): boolean {
  return !!path && (path.startsWith('src/components/') || path.startsWith('src/component-pages/')
    || path.startsWith('/__sq_component_view/src/components/') || path.startsWith('/__sq_component_view/src/component-pages/'));
}

export const ARTBOARD_BACKGROUNDS = [
  { label: 'White', color: '#ffffff' },
  { label: 'Gray', color: '#808080' },
  { label: 'Dark', color: '#0c0a09' },
  { label: 'Black', color: '#000000' },
] as const;

// Compare short and long hex values, including an explicit opaque alpha.
export function normalizeHex(hex: string) {
  const digits = hex.slice(1).toLowerCase();
  const full = digits.length <= 4 ? digits.replace(/./g, '$&$&') : digits;
  return '#' + (full.length === 8 && full.endsWith('ff') ? full.slice(0, 6) : full);
}

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const key = (id: string) => 'sq:artboard-background:' + id;
const session = new Map<string, string>();

function read(id: string | null) {
  if (!id) return null;
  const current = session.get(id);
  if (current) return current;
  try {
    const saved = localStorage.getItem(key(id));
    return saved && HEX.test(saved) ? normalizeHex(saved) : null;
  } catch { return null; }
}

export function setArtboardBackground(id: string, color: string) {
  if (!id || !HEX.test(color)) return;
  const value = normalizeHex(color);
  session.set(id, value);
  try { localStorage.setItem(key(id), value); }
  catch { /* Keep the session value if storage is blocked. */ }
  listeners.forEach(fn => fn());
}

export function useArtboardBackground(id: string | null) {
  return useSyncExternalStore(subscribe, () => read(id));
}
