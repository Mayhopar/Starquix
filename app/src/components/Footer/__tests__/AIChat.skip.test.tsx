import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AIChat, SKIP_SITE_PROMPT, SKIP_TASK_PROMPT } from '../AIChat';
import type { AIMessage } from '@/ai/types';

const user: AIMessage = { id: 'u1', role: 'user', content: 'Make it nicer', timestamp: 1 };
const ask = (id: string, over: Partial<AIMessage> = {}): AIMessage => ({ id, role: 'assistant', content: 'Who is it for?', timestamp: 2, status: 'complete', asks: 'site', ...over });

function chat(messages: AIMessage[], isGenerating = false, onSkip: ((asks: 'site' | 'task') => void) | null = vi.fn()) {
  render(
    <AIChat messages={messages} isGenerating={isGenerating} genSeconds={0} prompt="" onPromptChange={() => {}} queued={null}
      onUnqueue={() => {}} onSubmit={() => {}} onStop={() => {}} onContinue={() => {}} onSkip={onSkip ?? undefined} contextElements={[]}
      onRemoveContext={() => {}} emptyNotice={null} onOpenSettings={() => {}} placeholder="Ask" pills={null} />,
  );
  return onSkip;
}

describe('AIChat Skip', () => {
  it('shows Skip on the last reply that asked, and sends the skip prompt', () => {
    const onSkip = chat([user, ask('a1')]);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onSkip).toHaveBeenCalledWith('site');
    expect(SKIP_SITE_PROMPT).toBe('Skip. Do it with your best reading.');
  });

  it('a task question skips with the task prompt, which leaves About this site alone', () => {
    const onSkip = chat([user, ask('a1', { asks: 'task' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(onSkip).toHaveBeenCalledWith('task');
    expect(SKIP_TASK_PROMPT).toBe('Skip this question. Do this task with your best reading. Do not change About this site.');
  });

  it('hides Skip while generating and on earlier replies', () => {
    chat([user, ask('a1')], true);
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });

  it('hides Skip on an earlier reply and when the reply did not ask', () => {
    chat([user, ask('a1'), { ...user, id: 'u2' }, ask('a2', { asks: undefined })]);
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });

  it('hides Skip when there is no onSkip (agent tabs)', () => {
    chat([user, ask('a1')], false, null);
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });
});
