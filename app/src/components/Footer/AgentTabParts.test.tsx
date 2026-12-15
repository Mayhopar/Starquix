import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { AgentTabNotices, plainDetail } from './AgentTabParts';
import { OFF } from '@/ai/agentSessions';

const handlers = () => ({ onAnswer: vi.fn(), onRetry: vi.fn() });

describe('AgentTabNotices', () => {
  it("an approval request shows the agent's own options; a click answers with that option", () => {
    const h = handlers();
    render(<AgentTabNotices kind="claude" agent={{ ...OFF, status: 'working', permission: { id: '1', title: 'Write hello.txt',
      options: [{ optionId: 'y', name: 'Allow once', kind: 'allow_once' }, { optionId: 'n', name: 'Decline', kind: 'reject_once' }] } }} {...h} />);
    expect(screen.getByText('Write hello.txt')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(h.onAnswer).toHaveBeenCalledWith('n');
  });

  it("signed out: plain steps in the agent's own CLI, never a Starquix sign-in", () => {
    const h = handlers();
    render(<AgentTabNotices kind="claude" agent={{ ...OFF, problem: { code: 'signed-out' } }} {...h} />);
    expect(screen.getByText("Claude isn't signed in")).toBeTruthy();
    expect(screen.getByText(/run claude, then type \/login/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /sign in/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(h.onRetry).toHaveBeenCalled();
  });

  it('not installed links the install guide; a crash offers a restart', () => {
    const h = handlers();
    const { rerender } = render(<AgentTabNotices kind="codex" agent={{ ...OFF, problem: { code: 'not-installed' } }} {...h} />);
    expect(screen.getByText("Codex isn't installed")).toBeTruthy();
    rerender(<AgentTabNotices kind="codex" agent={{ ...OFF, problem: { code: 'exited', detail: 'out of memory' } }} {...h} />);
    expect(screen.getByText('Codex stopped')).toBeTruthy();
    expect(screen.getByText('out of memory')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    expect(h.onRetry).toHaveBeenCalled();
  });

  it("no reply: says so, with the agent's own reason, or where to look", () => {
    const h = handlers();
    const { rerender } = render(<AgentTabNotices kind="codex" agent={{ ...OFF, status: 'idle', problem: { code: 'no-reply',
      detail: 'Warning: x\n{"type":"error","status":400,"error":{"message":"The \'gpt-6-astra\' model is not supported when using Codex with a ChatGPT account."}}' } }} {...h} />);
    expect(screen.getByText('Codex sent no reply')).toBeTruthy();
    expect(screen.getByText("The 'gpt-6-astra' model is not supported when using Codex with a ChatGPT account.")).toBeTruthy();
    rerender(<AgentTabNotices kind="opencode" agent={{ ...OFF, status: 'idle', problem: { code: 'no-reply' } }} {...h} />);
    expect(screen.getByText(/Open this session in the Terminal to see why/)).toBeTruthy();
  });
});

describe('plainDetail', () => {
  it("prefers an error message inside a JSON line, else the last line; long text is cut", () => {
    expect(plainDetail('a\n{"error":{"message":"bad model"}}\n')).toBe('bad model');
    expect(plainDetail('first\n{"message":"plain"}')).toBe('plain');
    expect(plainDetail('one\ntwo')).toBe('two');
    expect(plainDetail(undefined)).toBeUndefined();
    expect(plainDetail('x'.repeat(400))).toHaveLength(240);
  });
});
