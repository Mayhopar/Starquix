import React, { useState } from 'react';
import { RefreshIcon } from '@/assets/icons';
import { Button, EmptyState, OperationNotice, Row } from '@/components/ui';
import { describe, KIND_LABEL, KIND_ORDER, plainName, promptFor, type ImportReport, type ReportItem } from '@/services/wpImport/report';
import { useRevealPart } from './useRevealPart';

const percent = (n: number) => `${(n * 100).toFixed(1)} %`;
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };
const idOf = (item: ReportItem) => `${item.kind}\n${item.what}\n${describe(item)}`;

interface Props {
  report: ImportReport;
  /** The running preview's address; null while it starts. */
  previewUrl: string | null;
  onCompare: (previewUrl: string) => void;
  progress: [number, number] | null;
  failure: string | null;
}

/** What the WordPress import couldn't copy (docs/plans/2026-11-25-wordpress-import-needs-ai-ledger.md): each part by
 *  name — a click shows it on the canvas — and one prompt for an AI agent to rebuild them all, copied. Also the last
 *  comparison of the copy with the live site. */
export const ImportReportPanel: React.FC<Props> = ({ report, previewUrl, onCompare, progress, failure }) => {
  const reveal = useRevealPart();
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const compare = () => { if (previewUrl) onCompare(previewUrl); };
  const pages = report.compare?.pages ?? [];

  const copy = async () => {
    await navigator.clipboard.writeText(promptFor(report.items, report));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const show = async (item: ReportItem) => {
    setShown(idOf(item));
    setMissing(null);
    if (!(await reveal(item))) setMissing(plainName(item));
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="import-report-panel">
      <Row title={hostOf(report.site)} size="sm" className="pl-3 pr-1" hover={false} right={[
        ...(report.items.length ? [{ type: 'custom' as const, unboxed: true, node: <Button variant="ghost" size="sm"
          label={copied ? 'Copied' : 'Copy prompt'} title="A prompt for an AI agent to rebuild all of these" onClick={() => void copy()} /> }] : []),
        { type: 'custom', unboxed: true, node: <Button variant="ghost" size="sm" iconOnly aria-label="Compare with live site"
          title={previewUrl ? 'Compare with live site' : 'Waiting for the preview…'} icon={<RefreshIcon className="w-4 h-4" />}
          disabled={!previewUrl || !!progress} onClick={compare} /> },
      ]} />
      <div className="flex-1 overflow-y-auto scrollbar-thin px-1 pb-1">
        {failure && <OperationNotice title="Couldn’t compare with the live site." detail={failure} />}
        {missing && <OperationNotice title={`“${missing}” isn’t on the page any more.`} />}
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
              <Row title={KIND_LABEL[kind]} size="sm" className="pl-2 pr-1 mt-2" hover={false} />
              {items.map((item) => (
                <Row key={idOf(item)} size="sm" className="px-2" title={plainName(item)} selected={shown === idOf(item)}
                  rightText={item.pages.length === 1 ? item.pages[0] : `${item.pages.length} pages`} rowProps={{ title: describe(item) }}
                  {...(item.part ? { onClick: () => void show(item) } : { hover: false })} />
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
