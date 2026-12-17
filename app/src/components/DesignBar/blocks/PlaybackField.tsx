/**
 * Plays control for found Motion animations. A single binding commits its playback directly; a shared trigger
 * asks whether the change applies to the whole group or detaches the selected animation. Escape and Cancel
 * only leave the pending local choice. The parent keys this component by selection and displayed revision so a
 * stale chooser never survives them.
 */
import React from 'react';
import { Button, Field, type SelectOption } from '@/components/ui';
import type { Playback } from '@/components/Footer/motion/usePlayback';
import type { Mode } from '@/components/Footer/motion/playbackSource';
import type { Scope } from '@/components/Footer/motion/playbackEdit';

export const PLAYS: SelectOption[] = [
  { value: 'once', label: 'Once on page load' }, { value: 'loop', label: 'Loop' }, { value: 'scroll', label: 'While scrolling' },
];

const LABEL = 'text-xs text-text-secondary w-14 shrink-0';
const NOTE = 'text-xs text-text-secondary break-words';

export function PlaybackField({ mode, playback }: { mode: Mode; playback: Playback }) {
  const [pending, setPending] = React.useState<Mode | null>(null);
  const shared = playback.labels.length > 1;
  // A new revision invalidates the scope the chooser was opened on.
  React.useEffect(() => { setPending(null); }, [playback.revision]);
  function choose(next: Mode) {
    if (playback.busy || playback.reason || next === mode) return;
    if (shared) setPending(next);
    else void playback.change(next, 'single');
  }
  function applyScope(scope: Scope) {
    if (!pending || playback.busy) return;
    setPending(null);
    void playback.change(pending, scope);
  }
  return (
    <div
      className="flex flex-col gap-1 pr-8"
      onKeyDown={e => { if (pending && e.key === 'Escape') { e.stopPropagation(); setPending(null); } }}
    >
      <div className="flex items-center gap-1">
        <span className={LABEL}>Plays</span>
        <Field as="select" aria-label="Plays" options={PLAYS} value={pending ?? mode}
          disabled={playback.busy || !!playback.reason} containerClassName="flex-1 min-w-0"
          onChange={v => (v === mode ? setPending(null) : choose(v as Mode))} />
      </div>
      {playback.reason && <span className={NOTE}>{playback.reason}</span>}
      {shared && <span className={NOTE}>Shared trigger · {playback.labels.length} animations</span>}
      {(pending ?? mode) === 'once' && <span className={NOTE}>Playback starts on page load, even below the fold.</span>}
      {pending && (
        <div role="group" aria-label="Change shared trigger" className="flex flex-col gap-1 rounded-inner border border-stroke p-1.5">
          <span className={NOTE}>{playback.name} · {playback.labels.join(', ')}</span>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" label="Edit group" disabled={playback.busy} onClick={() => applyScope('group')} />
            <Button variant="outline" size="sm" label="Detach" disabled={playback.busy} onClick={() => applyScope('detach')} />
            <Button variant="ghost" size="sm" label="Cancel" onClick={() => setPending(null)} />
          </div>
        </div>
      )}
    </div>
  );
}
