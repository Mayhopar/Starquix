/** Shared playback scope controls in the Design bar. */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Playback } from '@/components/Footer/motion/usePlayback';
import { PlaybackField } from '../PlaybackField';

const playbackOf = (patch: Partial<Playback> = {}): Playback => ({
  revision: 'one', name: '--split', labels: ['box', 'scene', 'one', 'two', 'three', 'pause'],
  mode: 'scroll', reason: null, busy: false, change: vi.fn(async () => {}), ...patch,
});

describe('PlaybackField', () => {
  it.each([['Edit group', 'group'], ['Detach', 'detach'], ['Cancel', null]] as const)(
    '%s only commits the requested scope', async (action, scope) => {
      const change = vi.fn(async () => {});
      const playback = { revision: 'one', name: '--split', labels: ['box', 'scene', 'one', 'two', 'three', 'pause'],
        mode: 'scroll' as const, reason: null, busy: false, change };
      render(<PlaybackField mode="scroll" playback={playback} />);
      expect(screen.getByText('Shared trigger · 6 animations')).toBeVisible();
      fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'once' } });
      expect(change).not.toHaveBeenCalled();
      expect(screen.getByText(/below the fold/i)).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: action }));
      if (scope) expect(change).toHaveBeenCalledWith('once', scope);
      else expect(change).not.toHaveBeenCalled();
    });

  it('renders a single-member playback without a shared-trigger label and commits directly', () => {
    const change = vi.fn(async () => {});
    render(<PlaybackField mode="scroll" playback={playbackOf({ labels: ['box'], name: '--box', change })} />);
    expect(screen.queryByText(/Shared trigger/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'loop' } });
    expect(change).toHaveBeenCalledWith('loop', 'single');
    expect(screen.queryByRole('button', { name: 'Edit group' })).toBeNull();
  });

  it('shows the pending choice with its group name, labels and the page-load explanation', () => {
    render(<PlaybackField mode="scroll" playback={playbackOf()} />);
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'once' } });
    expect(screen.getByRole('group', { name: 'Change shared trigger' })).toBeVisible();
    expect(screen.getByText('--split · box, scene, one, two, three, pause')).toBeVisible();
    expect(screen.getByText('Playback starts on page load, even below the fold.')).toBeVisible();
  });

  it('shows the page-load explanation for an independent single-member playback', () => {
    render(<PlaybackField mode="once" playback={playbackOf({ labels: ['box'], name: '--box' })} />);
    expect(screen.getByText('Playback starts on page load, even below the fold.')).toBeVisible();
  });

  it('cancels the pending choice on Escape, on Cancel and when returning to the current mode', () => {
    const change = vi.fn(async () => {});
    render(<PlaybackField mode="scroll" playback={playbackOf({ change })} />);
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'once' } });
    expect(screen.getByRole('group', { name: 'Change shared trigger' })).toBeVisible();
    fireEvent.keyDown(screen.getByLabelText('Plays'), { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Change shared trigger' })).toBeNull();
    expect(change).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'once' } });
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'scroll' } });
    expect(screen.queryByRole('group', { name: 'Change shared trigger' })).toBeNull();
    expect(change).not.toHaveBeenCalled();
  });

  it('keeps Plays locked with its source explanation when playback is not editable', () => {
    const change = vi.fn(async () => {});
    render(<PlaybackField mode="scroll" playback={playbackOf({ reason: 'Timing depends on var(--t).', change })} />);
    expect(screen.getByLabelText('Plays')).toBeDisabled();
    expect(screen.getByText('Timing depends on var(--t).')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'once' } });
    expect(change).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: 'Change shared trigger' })).toBeNull();
  });

  it('ignores changes while busy and disables repeated submissions', () => {
    const change = vi.fn(async () => {});
    render(<PlaybackField mode="scroll" playback={playbackOf({ busy: true, change })} />);
    expect(screen.getByLabelText('Plays')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'once' } });
    expect(change).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: 'Change shared trigger' })).toBeNull();
  });

  it('does nothing when choosing the current mode', () => {
    const change = vi.fn(async () => {});
    render(<PlaybackField mode="scroll" playback={playbackOf({ change })} />);
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'scroll' } });
    expect(change).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: 'Change shared trigger' })).toBeNull();
  });
});
