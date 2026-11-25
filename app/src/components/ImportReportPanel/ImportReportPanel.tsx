import React, { useState } from 'react';
import { RefreshIcon } from '@/assets/icons';
import { Button, EmptyState, OperationNotice, Row } from '@/components/ui';
import { describe, itemId, KIND_LABEL, KIND_ORDER, plainName, promptFor, type ImportReport, type ItemKind, type ReportItem } from '@/services/wpImport/report';
import { useRevealPart } from './useRevealPart';

const percent = (n: number) => `${(n * 100).toFixed(1)} %`;
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };

interface Props {
  report: ImportReport;
  /** The running preview's address; null while it starts. */
  previewUrl: string | null;
  onCompare: (previewUrl: string) => void;
  /** Ticks an item off the checklist (or back on). */
  onDone: (item: ReportItem, done: boolean) => void;
  progress: [number, number] | null;
  failure: string | null;
}

/** What the WordPress import couldn't copy, as a checklist (docs/plans/2026-11-25-wordpress-import-needs-ai-ledger.md):
 *  a click on a part opens its page with the part selected, to check it and fix it; a tick says it's done. Copy prompt
 *  hands what's left to an AI agent. Also the last comparison of the copy with the live site. */
export const ImportReportPanel: React.FC<Props> = ({ report, previewUrl, onCompare, onDone, progress, failure }) => {
  const reveal = useRevealPart();
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<ItemKind>>(new Set());
  const compare = () => { if (previewUrl) onCompare(previewUrl); };
  const pages = report.compare?.pages ?? [];
  const left = report.items.filter((i) => !i.done);

  const copy = async () => {
    await navigator.clipboard.writeText(promptFor(left, report));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const show = async (item: ReportItem) => {
    setShown(itemId(item));
    setMissing(null);
    if ((await reveal(item)) === 'missing') setMissing(plainName(item));
  };
  const toggle = (kind: ItemKind, open: boolean) => setClosed((c) => { const n = new Set(c); if (open) n.delete(kind); else n.add(kind); return n; });

  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="import-report-panel">
      <Row title={hostOf(report.site)} size="sm" className="pl-3 pr-1" hover={false}
        rightText={report.items.length ? `${report.items.length - left.length}/${report.items.length}` : undefined} right={[
          ...(report.items.length ? [{ type: 'custom' as const, unboxed: true, node: <Button variant="ghost" size="sm"
            label={copied ? 'Copied' : 'Copy prompt'} disabled={!left.length}
            title={left.length ? 'A prompt for an AI agent to fix what’s left' : 'Everything is ticked off'} onClick={() => void copy()} /> }] : []),
          { type: 'custom', unboxed: true, node: <Button variant="ghost" size="sm" iconOnly aria-label="Compare with live site"
            title={previewUrl ? 'Compare with live site' : 'Waiting for the preview…'} icon={<RefreshIcon className="w-4 h-4" />}
            disabled={!previewUrl || !!progress} onClick={compare} /> },
        ]} />
      <div className="flex-1 overflow-y-auto scrollbar-thin px-1 pb-1">
        {failure && <OperationNotice title={failure} />}
        {missing && <OperationNotice title={`“${missing}” isn’t on the page any more.`} />}
        {progress && <Row size="sm" className="px-2" title="Comparing with the live site…" left={[{ type: 'spinner' }]}
          rightText={`${progress[0]} / ${progress[1]}`} hover={false} />}
        {report.items.length === 0 && !pages.length && !progress && (
          <EmptyState title="Nothing needs AI" {...(previewUrl ? { action: { label: 'Compare with live site', onClick: compare } } : {})} />
        )}
        {KIND_ORDER.map((kind) => {
          const items = report.items.filter((i) => i.kind === kind);
          if (!items.length) return null;
          const todo = items.filter((i) => !i.done).length;
          return (
            <Row key={kind} title={KIND_LABEL[kind]} hover={false} className="pl-1 pr-1" rightText={todo ? `${todo} left` : 'Done'}
              expandable expanded={!closed.has(kind)} onExpandChange={(open) => toggle(kind, open)}>
              {items.map((item) => (
                <Row key={itemId(item)} size="sm" className="px-2" title={plainName(item)} selected={shown === itemId(item)}
                  rightText={item.pages.length === 1 ? item.pages[0] : `${item.pages.length} pages`} rowProps={{ title: describe(item) }}
                  left={[{ type: 'checkbox', checked: !!item.done, onChange: (done: boolean) => onDone(item, done),
                    'aria-label': `Done: ${plainName(item)}` }]}
                  onClick={() => void show(item)} />
              ))}
            </Row>
          );
        })}
        {pages.length > 0 && <Row title="Compared with the live site" hover={false} className="pl-1 pr-1" />}
        {pages.map((p) => (
          <Row key={p.route} size="sm" className="px-2" title={p.route} hover={false}
            {...(p.widths?.length
              ? { rightText: percent(Math.max(...p.widths.map((w) => w.mismatch))),
                  rowProps: { title: p.widths.map((w) => `${w.width} px: ${percent(w.mismatch)} differs${w.capped ? ' (first 16 000 px)' : ''}`).join(' · ') } }
              : { right: [{ type: 'badge', label: 'Failed', variant: 'error' }], rowProps: { title: p.error ?? '' } })} />
        ))}
      </div>
    </div>
  );
};
