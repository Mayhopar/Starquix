import { members, type Binding } from './playbackIndex';
import type { Mode } from './playbackSource';
import { rewriteTokens } from './playbackTokens';

export type Scope = 'group' | 'detach' | 'single';
export type Edit = { key: string; classes: string };

/** Plans the class edits for one playback change; one edit per source carrier, no writes when nothing changes. */
export function planPlayback(all: Binding[], id: string, mode: Mode, scope: Scope): Edit[] {
  const b = all.find(x => x.id === id);
  if (!b) throw new Error('Animation changed. Select it again.');
  if (b.mode === mode) return [];
  const group = members(all, b);
  if (group.length > 1 ? scope === 'single' : scope !== 'single') throw new Error('Trigger membership changed.');
  const unsafe = group.find(x => x.problem);
  if (unsafe) throw new Error(unsafe.problem!);
  const changes = new Map<string, string>();
  for (const x of scope === 'group' ? group : [b]) {
    const key = x.row.key;
    changes.set(key, rewriteTokens(changes.get(key) ?? x.row.classes, x, mode, scope === 'detach'));
  }
  return Array.from(changes, ([key, classes]) => ({ key, classes }));
}
