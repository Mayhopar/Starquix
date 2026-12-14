/** Motion v3: the Animations section on a found motion (keyframes in a Tailwind part, timing from the page). */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Motion } from '@/components/Footer/motion/motionKeyframes';

const motion: Motion = {
  name: 'edm-c1-spin1', axis: 'time', loop: true,
  points: [
    { at: 0, css: { translate: 'calc(1px + 2px) 0px', opacity: '0' }, ease: 'hold' },
    { at: 5000, css: { opacity: '1' }, ease: 'linear' },
  ],
  found: { source: {} as never, start: 0, end: 10000, pseudo: null, timeline: 'auto' },
};

vi.mock('@/context/ToolContext', () => ({ useTool: () => ({ setPreview: vi.fn() }) }));
vi.mock('@/components/Footer/motion/useMotion', () => ({
  setMotionUi: vi.fn(),
  useSelectedMotion: () => ({
    key: 'k1', motion, problem: null, apply: vi.fn(), setPose: vi.fn(), play: vi.fn(),
    ui: { axis: 'time', at: 0, open: true, recording: false },
    item: { element: { key: 'k1', tagName: 'SPAN' }, classes: '', read: { motion, custom: [], users: 3, others: ['edm-glow on ::after'] } },
  }),
}));

import { AnimationsSection } from '../AnimationsBlock';

describe('Animations section, found motion', () => {
  it('keeps the page\'s timing, lists the users, shows a calc() value as code and offers Hold', () => {
    render(<AnimationsSection />);
    expect(screen.getByLabelText('Plays')).toBeDisabled();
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
});
