import React from 'react';
import { RefreshIcon, SparklesIcon } from '@/assets/icons';
import { Button, EmptyState, OperationNotice, Row } from '@/components/ui';
import { describe, KIND_ORDER, promptFor, type ImportReport, type ItemKind, type ReportItem } from '@/services/wpImport/report';

const LABELS: Record<ItemKind, string> = {
  motion: 'Moves by itself', scroll: 'Changes on scroll', click: 'Reacts to clicks',
  popup: 'Popups left out', form: 'Forms', differs: 'Looks different',
};

/** "Fix with AI": the AI panel opens with the item's task in the composer (Footer), for the user to read and send. */
const fixWithAi = (item: ReportItem, report: ImportReport) =>
  window.dispatchEvent(new CustomEvent('sq:ai-prompt', { detail: { prompt: promptFor(item, report) } }));

const percent = (n: number) => `${(n * 100).toFixed(1)} %`;
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };

interface Props {
  report: ImportReport;
  /** The running preview's address; null while it starts. */
  previewUrl: string | null;
  onCompare: (previewUrl: string) => void;
  progress: [number, number] | null;
  failure: string | null;
}

/** What the WordPress import couldn't copy (docs/plans/2026-11-25-wordpress-import-needs-ai-ledger.md), each a task
 *  for the AI agent, and the last comparison of the copy with the live site. */
export const ImportReportPanel: React.FC<Props> = ({ report, previewUrl, onCompare, progress, failure }) => {
  const compare = () => { if (previewUrl) onCompare(previewUrl); };
  const pages = report.compare?.pages ?? [];
  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="import-report-panel">
      <Row title={hostOf(report.site)} size="sm" className="pl-3 pr-1" hover={false}
        right={[{ type: 'custom', unboxed: true, node: <Button variant="ghost" size="sm" iconOnly aria-label="Compare with live site"
          title={previewUrl ? 'Compare with live site' : 'Waiting for the preview…'} icon={<RefreshIcon className="w-4 h-4" />}
          disabled={!previewUrl || !!progress} onClick={compare} /> }]} />
      <div className="flex-1 overflow-y-auto scrollbar-thin px-1 pb-1">
        {failure && <OperationNotice title="Couldn’t compare with the live site." detail={failure} />}
        {progress && <Row size="sm" className="px-2" title="Comparing with the live site…" left={[{ type: 'spinner' }]}
          rightText={`${progress[0]} / ${progress[1]}`} hover={false} />}
        {report.items.length === 0 && !pages.length && !progress && (
          <EmptyState title="Nothing needs AI" {...(previewUrl ? { action: { label: 'Compare with live site', onClick: compare } } : {})} />
        )}
        {KIND_ORDER.map((kind) => {
          const items = report.items.filter((i) => i.kind === kind);
          if (!items.length) return null;
          return (
            <React.Fragment key={kind}>
              <Row title={LABELS[kind]} size="sm" className="pl-2 pr-1 mt-2" hover={false} />
              {items.map((item) => (
                <Row key={`${item.what}\n${describe(item)}`} size="sm" className="px-2" title={item.what}
                  rightText={item.pages.length === 1 ? item.pages[0] : `${item.pages.length} pages`} rowProps={{ title: describe(item) }}
                  right={[{ type: 'custom', unboxed: true, showOnHover: true, node: <Button variant="ghost" size="sm" iconOnly
                    aria-label={`Fix with AI: ${item.what}`} title="Fix with AI" icon={<SparklesIcon className="w-4 h-4" />}
                    onClick={() => fixWithAi(item, report)} /> }]} />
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
    </div>
  );
};
