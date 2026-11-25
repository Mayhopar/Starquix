import React, { useRef, useState } from 'react';
import { MoreIcon, RefreshIcon } from '@/assets/icons';
import { Button, EmptyState, Menu, MenuItem, OperationNotice, Row } from '@/components/ui';
import { describe, KIND_LABEL, KIND_ORDER, promptFor, type ImportReport, type ReportItem } from '@/services/wpImport/report';
import { handOff, TARGET_LABEL, type Agent, type Target } from './handOff';

const percent = (n: number) => `${(n * 100).toFixed(1)} %`;
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };

interface Props {
  report: ImportReport;
  projectId: string;
  /** The running preview's address; null while it starts. */
  previewUrl: string | null;
  onCompare: (previewUrl: string) => void;
  progress: [number, number] | null;
  failure: string | null;
  /** Coding agents the user is signed in to: tasks can be sent to them in the Terminal. */
  agents: Record<Agent, boolean>;
}

/** What the WordPress import couldn't copy (docs/plans/2026-11-25-wordpress-import-needs-ai-ledger.md), each a task for
 *  an AI agent — one at a time or all at once: copied as a prompt, or handed to Starquix AI, Claude Code or Codex — and
 *  the last comparison of the copy with the live site. */
export const ImportReportPanel: React.FC<Props> = ({ report, projectId, previewUrl, onCompare, progress, failure, agents }) => {
  const anchor = useRef<HTMLElement | null>(null);
  const [menu, setMenu] = useState<{ items: ReportItem[]; copy: boolean } | null>(null);
  const [note, setNote] = useState<{ title: string; detail?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const compare = () => { if (previewUrl) onCompare(previewUrl); };
  const pages = report.compare?.pages ?? [];
  const targets: Target[] = ['starquix', ...(['claude', 'codex'] as const).filter((a) => agents[a])];
  const open = (e: React.MouseEvent<HTMLElement>, items: ReportItem[], copy: boolean) => { anchor.current = e.currentTarget; setMenu({ items, copy }); };

  const copy = async (items: ReportItem[]) => {
    await navigator.clipboard.writeText(promptFor(items, report));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const send = async (target: Target, items: ReportItem[]) => {
    setNote(null);
    try {
      const done = await handOff(target, promptFor(items, report), projectId);
      if (done === 'started') setNote({ title: `${TARGET_LABEL[target]} started in the Terminal.` });
      if (done === 'copied') setNote({ title: 'The Terminal is busy.', detail: `The task is in .starquix/ai-task.md; the line that hands it to ${TARGET_LABEL[target]} is copied — paste it there.` });
    } catch (error) {
      setNote({ title: 'Couldn’t hand the task over.', detail: error instanceof Error ? error.message : undefined });
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="import-report-panel">
      <Row title={hostOf(report.site)} size="sm" className="pl-3 pr-1" hover={false}
        right={[{ type: 'custom', unboxed: true, node: <Button variant="ghost" size="sm" iconOnly aria-label="Compare with live site"
          title={previewUrl ? 'Compare with live site' : 'Waiting for the preview…'} icon={<RefreshIcon className="w-4 h-4" />}
          disabled={!previewUrl || !!progress} onClick={compare} /> }]} />
      <div className="flex-1 overflow-y-auto scrollbar-thin px-1 pb-1">
        {failure && <OperationNotice title="Couldn’t compare with the live site." detail={failure} />}
        {note && <OperationNotice title={note.title} detail={note.detail} />}
        {progress && <Row size="sm" className="px-2" title="Comparing with the live site…" left={[{ type: 'spinner' }]}
          rightText={`${progress[0]} / ${progress[1]}`} hover={false} />}
        {report.items.length === 0 && !pages.length && !progress && (
          <EmptyState title="Nothing needs AI" {...(previewUrl ? { action: { label: 'Compare with live site', onClick: compare } } : {})} />
        )}
        {report.items.length > 0 && (
          <Row size="sm" className="px-2" title="Fix all with AI" hover={false} right={[
            { type: 'custom', unboxed: true, node: <Button variant="ghost" size="sm" label={copied ? 'Copied' : 'Copy'}
              aria-label="Copy the prompt for all" onClick={() => void copy(report.items)} /> },
            { type: 'custom', unboxed: true, node: <Button variant="ghost" size="sm" label="Send" aria-label="Send all to an AI agent"
              onClick={(e) => open(e, report.items, false)} /> },
          ]} />
        )}
        {KIND_ORDER.map((kind) => {
          const items = report.items.filter((i) => i.kind === kind);
          if (!items.length) return null;
          return (
            <React.Fragment key={kind}>
              <Row title={KIND_LABEL[kind]} size="sm" className="pl-2 pr-1 mt-2" hover={false} />
              {items.map((item) => (
                <Row key={`${item.what}\n${describe(item)}`} size="sm" className="px-2" title={item.what}
                  rightText={item.pages.length === 1 ? item.pages[0] : `${item.pages.length} pages`} rowProps={{ title: describe(item) }}
                  right={[{ type: 'custom', unboxed: true, showOnHover: true, node: <Button variant="ghost" size="sm" iconOnly
                    aria-label={`Fix with AI: ${item.what}`} title="Fix with AI" icon={<MoreIcon className="w-4 h-4" />}
                    onClick={(e) => open(e, [item], true)} /> }]} />
              ))}
            </React.Fragment>
          );
        })}
        {pages.length > 0 && <Row title="Compared with the live site" size="sm" className="pl-2 pr-1 mt-2" hover={false} />}
        {pages.map((p) => (
          <Row key={p.route} size="sm" className="px-2" title={p.route} hover={false}
            {...(p.widths?.length
              ? { rightText: percent(Math.max(...p.widths.map((w) => w.mismatch))),
                  rowProps: { title: p.widths.map((w) => `${w.width} px: ${percent(w.mismatch)} differs${w.capped ? ' (first 16 000 px)' : ''}`).join(' · ') } }
              : { right: [{ type: 'badge', label: 'Failed', variant: 'error' }], rowProps: { title: p.error ?? '' } })} />
        ))}
      </div>
      <Menu isOpen={!!menu} onClose={() => setMenu(null)} triggerRef={anchor} placement="bottom-end">
        {menu?.copy && <MenuItem label="Copy prompt" className="px-3" onSelect={() => { const m = menu; setMenu(null); void copy(m.items); }} />}
        {targets.map((t) => (
          <MenuItem key={t} label={`${t === 'starquix' ? 'Fix with' : 'Send to'} ${TARGET_LABEL[t]}`} className="px-3"
            onSelect={() => { const m = menu!; setMenu(null); void send(t, m.items); }} />
        ))}
      </Menu>
    </div>
  );
};
