/** Motion v3: the Animations section on a found motion (keyframes in a Tailwind part, timing from the page). */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Motion } from '@/components/Footer/motion/motionKeyframes';
import type { Playback } from '@/components/Footer/motion/usePlayback';

const h = vi.hoisted(() => ({
  key: 'k1' as string | null,
  playback: null as Playback | null,
}));

const motion: Motion = {
  name: 'edm-c1-spin1', axis: 'time', loop: true,
  points: [
    { at: 0, css: { translate: 'calc(1px + 2px) 0px', opacity: '0' }, ease: 'hold' },
    { at: 5000, css: { opacity: '1' }, ease: 'linear' },
  ],
  found: { source: {} as never, start: 0, end: 10000, pseudo: null },
};

const playbackOf = (patch: Partial<Playback> = {}): Playback => ({
  revision: 'one', name: 'edm-c1-spin1', labels: ['scene', 'one', 'two'], mode: 'loop', reason: null, busy: false,
  change: vi.fn(async () => {}), ...patch,
});

vi.mock('@/context/ToolContext', () => ({ useTool: () => ({ setPreview: vi.fn() }) }));
vi.mock('@/components/Footer/motion/useMotion', () => ({
  setMotionUi: vi.fn(),
  useSelectedMotion: () => ({
    key: h.key, motion, problem: null, apply: vi.fn(), setPose: vi.fn(), play: vi.fn(),
    ui: { axis: 'time', at: 0, open: true, recording: false },
    item: { element: { key: h.key, tagName: 'SPAN' }, classes: '', read: { motion, custom: [], users: 3, others: ['edm-glow on ::after'] } },
    playback: h.playback,
  }),
}));

import { AnimationsSection } from '../AnimationsBlock';

beforeEach(() => {
  h.key = 'k1';
  h.playback = playbackOf();
});

describe('Animations section, found motion', () => {
  it('keeps the page\'s timing, lists the users, shows a calc() value as code and offers Hold', () => {
    render(<AnimationsSection />);
    expect(screen.getByLabelText('Plays')).not.toBeDisabled();
    expect(screen.getByText('Shared trigger · 3 animations')).toBeVisible();
    expect(screen.queryByLabelText('Remove animation')).toBeNull();
    expect(screen.getByText(/Used by 3 elements/)).toBeInTheDocument();
    expect(screen.getByText('Also runs: edm-glow on ::after')).toBeInTheDocument();
    expect(screen.getByLabelText('X')).toBeDisabled();
    expect(screen.getByLabelText('X')).toHaveValue('calc(1px + 2px) 0px');
    expect(screen.getByLabelText('Opacity')).not.toBeDisabled();
    const easing = screen.getByLabelText('Easing') as HTMLSelectElement;
    expect(easing.value).toBe('hold');
    expect([...easing.options].map(o => o.text)).toContain('Hold');
    expect([...easing.options].map(o => o.text)).not.toContain('From code');
  });

  it('keeps Plays locked with its source reason while the rest of the animation stays editable', () => {
    h.playback = playbackOf({ reason: 'Timing depends on var(--t).' });
    render(<AnimationsSection />);
    expect(screen.getByLabelText('Plays')).toBeDisabled();
    expect(screen.getByText('Timing depends on var(--t).')).toBeVisible();
    expect(screen.getByText(/Used by 3 elements/)).toBeInTheDocument();
    expect(screen.getByLabelText('X')).toBeDisabled();
    expect(screen.getByLabelText('X')).toHaveValue('calc(1px + 2px) 0px');
    expect(screen.getByLabelText('Opacity')).not.toBeDisabled();
    expect(screen.getByLabelText('Easing')).toHaveValue('hold');
    expect(screen.queryByRole('button', { name: 'Remove animation' })).toBeNull();
  });

  it('shows a reading state while playback loads', () => {
    h.playback = null;
    render(<AnimationsSection />);
    expect(screen.getByLabelText('Plays')).toBeDisabled();
    expect(screen.getByText('Reading playback…')).toBeVisible();
    expect(screen.getByLabelText('Opacity')).not.toBeDisabled();
  });

  it('takes the shown mode from the loaded binding and falls back to the frame while loading or locked', () => {
    h.playback = playbackOf({ mode: 'scroll' });
    const { rerender } = render(<AnimationsSection />);
    expect((screen.getByLabelText('Plays') as HTMLSelectElement).value).toBe('scroll');
    h.playback = playbackOf({ mode: null, reason: 'Timing depends on var(--t).' });
    rerender(<AnimationsSection />);
    expect((screen.getByLabelText('Plays') as HTMLSelectElement).value).toBe('loop');
    expect(screen.getByLabelText('Plays')).toBeDisabled();
    h.playback = null;
    rerender(<AnimationsSection />);
    expect((screen.getByLabelText('Plays') as HTMLSelectElement).value).toBe('loop');
    expect(screen.getByText('Reading playback…')).toBeVisible();
  });

  it('keeps Plays disabled and offers no scope while playback is busy', () => {
    const playback = playbackOf({ busy: true });
    h.playback = playback;
    render(<AnimationsSection />);
    expect(screen.getByLabelText('Plays')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'once' } });
    expect(playback.change).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: 'Change shared trigger' })).toBeNull();
  });

  it('does nothing when choosing the current mode', () => {
    const playback = playbackOf();
    h.playback = playback;
    render(<AnimationsSection />);
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'loop' } });
    expect(screen.queryByRole('group', { name: 'Change shared trigger' })).toBeNull();
    expect(playback.change).not.toHaveBeenCalled();
  });

  it('closes the chooser on Escape from the field or the action group', () => {
    render(<AnimationsSection />);
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'once' } });
    expect(screen.getByRole('group', { name: 'Change shared trigger' })).toBeVisible();
    fireEvent.keyDown(screen.getByLabelText('Plays'), { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Change shared trigger' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'once' } });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Edit group' }), { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Change shared trigger' })).toBeNull();
  });

  it('clears an open chooser when the selection or displayed revision changes', () => {
    const { rerender } = render(<AnimationsSection />);
    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'once' } });
    expect(screen.getByRole('group', { name: 'Change shared trigger' })).toBeVisible();
    h.key = 'k2';
    rerender(<AnimationsSection />);
    expect(screen.queryByRole('group', { name: 'Change shared trigger' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Plays'), { target: { value: 'once' } });
    expect(screen.getByRole('group', { name: 'Change shared trigger' })).toBeVisible();
    h.playback = playbackOf({ revision: 'two' });
    rerender(<AnimationsSection />);
    expect(screen.queryByRole('group', { name: 'Change shared trigger' })).toBeNull();
  });
});
