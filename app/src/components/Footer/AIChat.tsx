// The AI tab's chat — the built-in API agent (owner 2026-11-08: "UX like in any modern tool inside the chat like claude
// code"; ledger docs/plans/2026-11-08-ai-chat-ux-ledger.md): prompts as filled blocks, replies as text with each step's
// tool calls grouped (ReplyFeed), a working line, and ONE composer box holding the selected elements, the
// model/style/prompt pills and send/stop. The draft and the queue live in Footer, so they survive the panel closing.
import React, { useLayoutEffect, useRef } from 'react';
import type { AIContextElement, AIFailureCode, AIMessage } from '@/ai/types';
import { aiFailureCopy } from '@/ai/failure';
import { Badge, Button, IconButton, Row, cx, fieldBox } from '@/components/ui';
import { OperationNotice } from '@/components/ui/OperationNotice';
import { ArrowUpIcon, CloseIcon, StopIcon } from '@/assets/icons';
import { PROSE, ReplyFeed } from './AIActivityFeed';

export function AIFailureNotice({ failure, onSettings }: { failure?: AIFailureCode; onSettings: () => void }) {
  const { title, detail, settings } = aiFailureCopy(failure);
  return <OperationNotice title={title} detail={detail}
    action={settings ? { label: 'Open AI settings', onClick: onSettings } : undefined} />;
}

type Props = {
  messages: AIMessage[];
  isGenerating: boolean;
  genSeconds: number;
  prompt: string;
  onPromptChange: (prompt: string) => void;
  /** Typed while the agent worked: sent when the run completes, handed back to the composer otherwise. */
  queued: string | null;
  onUnqueue: () => void;
  onSubmit: () => void;
  onStop: () => void;
  onContinue: () => void;
  /** Starquix AI only: answers a question the reply asked with "do it your way". Agent tabs pass nothing. */
  onSkip?: (asks: 'site' | 'task') => void;
  contextElements: AIContextElement[];
  onRemoveContext: (key: string) => void;
  /** An empty chat's notice: the last request failed. */
  emptyNotice: { failure?: AIFailureCode } | null;
  /** A blank chat's agent row, right above the composer. */
  above?: React.ReactNode;
  /** Agent tabs: "Starting…", an approval request or why the agent isn't running. It belongs to the conversation, so it
   *  is the transcript's last item (Paradev), scrolling with it. */
  tail?: React.ReactNode;
  onOpenSettings: () => void;
  placeholder: string;
  /** The model / Style / Prompt pills, left in the composer's footer. */
  pills: React.ReactNode;
  /** Right in the footer, before send (Paradev's model pill): the agent a tab talks to. */
  trailing?: React.ReactNode;
};

// The user's turn: a tinted bubble on the right (Paradev), so the replies read as the column under it.
const USER_BLOCK = cx(PROSE, 'self-end max-w-[85%] whitespace-pre-wrap rounded-xl bg-text/8 px-3 py-2');
// Send and stop: a filled circle; with nothing to send it greys out (Paradev) so it doesn't call for a click.
const ROUND = 'size-7 rounded-full';
const ROUND_ON = cx(ROUND, 'bg-text text-bg hover:bg-text hover:text-bg hover:opacity-90');
const STICK_PX = 48; // within this much of the bottom still counts as "following"

const duration = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);
const workedFor = (m: AIMessage) => (m.endedAt ? `Worked for ${duration(Math.max(0, Math.round((m.endedAt - m.timestamp) / 1000)))}` : null);

/** What Skip sends: the agent goes ahead with its best reading. A question about the site may be noted in About this
 *  site as skipped; a question about one task must not touch it. */
export const SKIP_SITE_PROMPT = 'Skip. Do it with your best reading.';
export const SKIP_TASK_PROMPT = 'Skip this question. Do this task with your best reading. Do not change About this site.';

function Reply({ message: m, onContinue, onSkip, isGenerating, onOpenSettings }: {
  message: AIMessage; onContinue: () => void; onSkip?: (asks: 'site' | 'task') => void; isGenerating: boolean; onOpenSettings: () => void;
}) {
  // An error without a typed failure is a legacy reply whose text may be a raw provider error (keys, tokens): not shown.
  const shown = m.status === 'error' && !m.failure ? { ...m, content: '' } : m;
  const meta = m.status !== 'streaming' ? workedFor(m) : null;
  return (
    <div className="flex flex-col gap-1">
      <ReplyFeed message={shown} />
      {m.status === 'error' && <AIFailureNotice failure={m.failure} onSettings={onOpenSettings} />}
      {m.status === 'needs-continue' && (
        <Row size="sm" className="h-6 px-1" hover={false} title={<span className="text-warning">Stopped mid-task</span>}
          right={[{ type: 'custom', unboxed: true, node: (
            <Button variant="ghost" size="sm" label="Continue" onClick={onContinue} disabled={isGenerating} />
          ) }]} />
      )}
      {onSkip && !isGenerating && m.asks && (
        <Row size="sm" className="h-6 px-1" hover={false} title={<span className="text-xs text-text-secondary">Not sure? Let it decide.</span>}
          right={[{ type: 'custom', unboxed: true, node: (
            <Button variant="ghost" size="sm" label="Skip" onClick={() => onSkip(m.asks!)} />
          ) }]} />
      )}
      {meta && m.content && (
        <Row size="sm" className="h-6 px-1" hover={false} title={<span className="text-xs text-text-secondary">{meta}</span>}
          right={[{ type: 'custom', unboxed: true, showOnHover: true, node: (
            <Button variant="ghost" size="sm" label="Copy" title="Copy the reply"
              onClick={() => void navigator.clipboard?.writeText(m.content).catch(() => {})} />
          ) }]} />
      )}
    </div>
  );
}

export function AIChat({
  messages, isGenerating, genSeconds, prompt, onPromptChange, queued, onUnqueue, onSubmit, onStop, onContinue, onSkip,
  contextElements, onRemoveContext, emptyNotice, above, tail, onOpenSettings, placeholder, pills, trailing,
}: Props): React.ReactElement {
  // Follow the bottom only while the reader is parked there: reasoning streams several updates a second, and a
  // reader who scrolled up to a thought block must not be yanked back mid-sentence.
  // "Parked" is read on scroll, before new content lands: measured after, any item taller than STICK_PX (a long
  // prompt, an approval card) looked like the reader had scrolled away, and the chat stopped following.
  const listRef = useRef<HTMLDivElement>(null);
  const parked = useRef(true);
  const onScroll = () => {
    const list = listRef.current;
    if (list) parked.current = list.scrollHeight - list.scrollTop - list.clientHeight <= STICK_PX;
  };
  // Layout effect: the scroll lands in the same task as the new content. After paint, a scroll event still queued from
  // the last follow could read the grown list first, find the bottom out of reach, and unpark the chat.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && parked.current) list.scrollTop = list.scrollHeight;
  });
  const empty = messages.length === 0 && queued === null && !tail; // the composer is the whole panel, nothing above it

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div ref={listRef} onScroll={onScroll} data-testid="chat-messages" className={cx('min-h-0 overflow-y-auto scrollbar-thin px-4 pt-4 pb-4 flex-col gap-4', empty ? 'hidden' : 'flex flex-1')}>
        {messages.map((m, i) => (m.role === 'user'
          ? <div key={m.id} className={USER_BLOCK}>{m.content}</div>
          : <Reply key={m.id} message={m} onContinue={onContinue} onSkip={i === messages.length - 1 ? onSkip : undefined} isGenerating={isGenerating} onOpenSettings={onOpenSettings} />))}
        {/* Paradev's live line at the end of the turn: plain text with a sweeping highlight, no box, no spinner. It
            becomes the reply's "Worked for Ns" when the turn ends. */}
        {isGenerating && <p data-testid="chat-working" className="w-fit px-1 text-xs sq-text-shimmer">Working for {duration(genSeconds)}</p>}
        {queued !== null && (
          <div data-testid="chat-queued" className={cx(USER_BLOCK, 'flex items-start gap-2 text-text-secondary')}>
            <span className="flex-1 min-w-0">{queued}<span className="block text-2xs text-text-muted">Queued — sends when this finishes</span></span>
            <IconButton size="sm" onClick={onUnqueue} aria-label="Unqueue" title="Back to the composer"
              className="bg-transparent text-text-secondary hover:text-text hover:bg-text/10">
              <CloseIcon className="w-4 h-4" />
            </IconButton>
          </div>
        )}
        {tail}
      </div>

      {/* 8px from the panel's sides and bottom to the composer card, 4px above it: the transcript runs down to the card,
          and its own 16px bottom padding keeps the last line clear of it. */}
      <div className={cx('flex flex-col gap-2 px-2 pb-2 pt-1', empty ? 'flex-1 min-h-0' : 'shrink-0')}>
        {!isGenerating && messages.length === 0 && emptyNotice && <AIFailureNotice failure={emptyNotice.failure} onSettings={onOpenSettings} />}
        {above}
        {/* Paradev's composer card: the text on top with room to breathe, its controls in one footer row. */}
        <div {...fieldBox} className={cx('flex flex-col gap-2 rounded-xl border border-input-stroke bg-input-fill cursor-text', empty && 'flex-1 min-h-0')}>
          <div className={cx('flex flex-col gap-2 px-4 pt-3', empty && 'flex-1 min-h-0')}>
          {contextElements.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {contextElements.map(el => (
                <Badge key={el.key} className="gap-0.5 pl-1.5 pr-0.5 py-0.5 rounded bg-text/8 text-text border-text/12 max-w-[120px]">
                  <span className="truncate">{el.displayLabel}</span>
                  <IconButton size="sm" onClick={() => onRemoveContext(el.key)} aria-label="Remove context element"
                    className="w-3.5 h-3.5 bg-transparent text-text-secondary hover:text-text hover:bg-text/10">
                    <CloseIcon className="w-4 h-4" />
                  </IconButton>
                </Badge>
              ))}
            </div>
          )}
          <textarea
            aria-label="Message"
            value={prompt}
            onChange={e => onPromptChange(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSubmit(); }
              else if (e.key === 'Escape' && isGenerating) { e.preventDefault(); onStop(); }
            }}
            placeholder={placeholder}
            rows={1}
            className={cx(PROSE, 'w-full resize-none bg-transparent placeholder-text-secondary outline-none field-sizing-content', empty ? 'flex-1' : 'max-h-40')}
          />
          </div>
          <div className="flex items-center gap-1 px-2 pb-2">
            {pills}
            <span className="flex-1" />
            {trailing}
            {isGenerating ? (
              <Button iconOnly size="sm" onClick={onStop} title="Stop (Esc)" aria-label="Stop" icon={<StopIcon className="w-4 h-4" />} className={ROUND_ON} />
            ) : (
              <Button iconOnly size="sm" onClick={onSubmit} disabled={!prompt.trim()} title="Send (Enter)" aria-label="Send"
                icon={<ArrowUpIcon className="w-4 h-4" />} className={prompt.trim() ? ROUND_ON : cx(ROUND, 'bg-bg-hover text-text-secondary')} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
