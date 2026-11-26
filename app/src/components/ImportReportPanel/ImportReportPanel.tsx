import React, { useState } from 'react';
import { ArrowUpRightIcon, CheckIcon, CompareIcon, CopyIcon, CursorIcon, DownloadIcon, FileTextIcon, FormIcon, HiddenIcon, LinkIcon, MotionIcon, PageIcon, PopupIcon, ScrollIcon, UndoIcon, type IconComponent } from '@/assets/icons';
import { Button, EmptyState, OperationNotice, Row, Spinner, type RowSlotSpec } from '@/components/ui';
import { describe, itemId, KIND_LABEL, KIND_ORDER, list, plainName, promptFor, type ImportReport, type ItemKind, type ReportItem } from '@/services/wpImport/report';
import { useRevealPart } from './useRevealPart';

const percent = (n: number) => `${(n * 100).toFixed(1)} %`;
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };
/** Where a part is, for its tooltip: `/`, `/ and /about/`, `/, /a/, /b/ and 4 more`. */
const where = ({ pages: p }: ReportItem) => list(p.length <= 3 ? p : [...p.slice(0, 3), `${p.length - 3} more`]);
type Icon = IconComponent;
const KIND_ICON: Record<ItemKind, Icon> = { page: PageIcon, file: DownloadIcon, link: LinkIcon, left: HiddenIcon, motion: MotionIcon, scroll: ScrollIcon, click: CursorIcon,
  popup: PopupIcon, form: FormIcon, differs: CompareIcon, note: FileTextIcon };
/** A row action, shown on hover unless `name` is absent (the header's): `title` names it, `name` says on what. */
/** The 24px column a group's icon sits in, on a round chip (the comparison's spinner: centred in it, no chip) — one
 *  left edge for every title. */
const chip = (node: React.ReactNode, round = true): RowSlotSpec => ({ type: 'custom', unboxed: true,
  node: <span className={`flex items-center justify-center w-6 h-6 rounded-full ${round ? 'bg-bg-selected' : ''}`}>{node}</span> });
const action = (title: string, name: string | null, Glyph: Icon, onClick: () => void, disabled = false): RowSlotSpec => ({
  type: 'custom', unboxed: true, showOnHover: name !== null,
  node: <Button variant="ghost" size="sm" iconOnly aria-label={name ? `${title}: ${name}` : title} title={title}
    icon={<Glyph className="w-4 h-4" />} disabled={disabled} onClick={onClick} />,
});

interface Props {
  report: ImportReport;
  /** The running preview's address; null while it starts. */
  previewUrl: string | null;
  onCompare: (previewUrl: string) => void;
  /** Resolves an item (or reopens it). */
  onDone: (item: ReportItem, done: boolean) => void;
  progress: [number, number] | null;
  failure: string | null;
}

/** What the WordPress import couldn't copy, as a checklist (docs/plans/2026-11-25-wordpress-import-needs-ai-ledger.md):
 *  a group per kind, like folders in Layers. A click on a part opens its page with the part selected and in view; on
 *  hover, Copy prompt hands that part to an AI agent and Resolve files it under Resolved. The header copies a prompt for
 *  everything left. Also the last comparison of the copy with the live site. */
export const ImportReportPanel: React.FC<Props> = ({ report, previewUrl, onCompare, onDone, progress, failure }) => {
  const reveal = useRevealPart();
  const [copied, setCopied] = useState<string | null>(null); // 'all' or an item's id
  const [shown, setShown] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set(['resolved']));
  const compare = () => { if (previewUrl) onCompare(previewUrl); };
  const pages = report.compare?.pages ?? [];
  const left = report.items.filter((i) => !i.done);
  const resolved = report.items.filter((i) => i.done);

  const copy = async (id: string, items: ReportItem[]) => {
    await navigator.clipboard.writeText(promptFor(items, report));
    setCopied(id);
    setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
  };
  const show = async (item: ReportItem) => {
    setShown(itemId(item));
    setMissing(null);
    if ((await reveal(item)) === 'missing') setMissing(plainName(item));
  };
  const toggle = (id: string) => setClosed((c) => { const n = new Set(c); if (!n.delete(id)) n.add(id); return n; });

  /** A group: its icon on a round chip, title, count, chevron; its rows under it while open, names lined up with the
   *  title (pl-9: the row's 8px + the 24px chip + 4px). */
  const group = (id: string, title: string, Glyph: Icon, count: number, rows: React.ReactNode) => (
    <Row key={id} size="sm" className="pl-2 pr-1 py-1" title={title} rightText={String(count)}
      expandable expanded={!closed.has(id)} onExpandChange={() => toggle(id)}
      left={[chip(<Glyph className="w-4 h-4" />)]}>
      {rows}
    </Row>
  );
  // Parts of one kind that share a name (39 "Image" on one site) say where each is: its first page, and how many more.
  const sameName = new Map<string, number>();
  const nameKey = (i: ReportItem) => `${i.kind}\n${plainName(i)}`;
  for (const i of report.items) sameName.set(nameKey(i), (sameName.get(nameKey(i)) ?? 0) + 1);
  const place = (i: ReportItem) => (sameName.get(nameKey(i))! > 1 && i.pages.length ? `${i.pages[0]}${i.pages.length > 1 ? ` +${i.pages.length - 1}` : ''}` : undefined);
  const part = (item: ReportItem) => {
    const id = itemId(item), name = plainName(item);
    // Its page on the live site — to see what "moves by itself" means there; for a page that wasn't imported, that page.
    const live = item.pages[0] ?? (item.kind === 'page' && item.what.startsWith('/') ? item.what : undefined);
    const toLive = live === undefined ? [] : [action('Open the live page', name, ArrowUpRightIcon, () => { window.open(new URL(live, report.site).href, '_blank', 'noopener,noreferrer'); })];
    return (
      <Row key={id} size="sm" className="pl-9 pr-1" title={name} selected={shown === id} rowProps={{ title: where(item) ? `${describe(item)}\nOn ${where(item)}` : describe(item) }}
        rightText={copied === id ? 'Copied' : place(item)}
        right={item.done ? [action('Reopen', name, UndoIcon, () => onDone(item, false))]
          : [...toLive, action('Copy prompt', name, CopyIcon, () => void copy(id, [item])), action('Resolve', name, CheckIcon, () => onDone(item, true))]}
        onClick={() => void show(item)} />
    );
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="import-report-panel">
      <Row title={hostOf(report.site)} size="sm" className="pl-3 pr-1" hover={false}
        rightText={copied === 'all' ? 'Copied' : left.length ? `${left.length} left` : undefined} right={[
          ...(report.items.length ? [action('Copy prompt for everything left', null, CopyIcon, () => void copy('all', left), !left.length)] : []),
          { type: 'custom', unboxed: true, node: <Button variant="ghost" size="sm" iconOnly aria-label="Compare with live site"
            title={previewUrl ? 'Compare with live site' : 'Waiting for the preview…'} icon={<CompareIcon className="w-4 h-4" />}
            disabled={!previewUrl || !!progress} onClick={compare} /> },
        ]} />
      <div className="flex-1 overflow-y-auto scrollbar-thin px-1 pb-1">
        {failure && <OperationNotice title={failure} />}
        {missing && <OperationNotice title={`“${missing}” isn’t on the page any more.`} />}
        {progress && <Row size="sm" className="pl-2 pr-1 py-1" title="Comparing with the live site…" left={[chip(<Spinner />, false)]}
          rightText={`${progress[0]} / ${progress[1]}`} hover={false} />}
        {report.items.length === 0 && !pages.length && !progress && (
          <EmptyState title="Nothing needs AI" {...(previewUrl ? { action: { label: 'Compare with live site', onClick: compare } } : {})} />
        )}
        {report.items.length > 0 && !left.length && <EmptyState title="Everything is resolved" />}
        {KIND_ORDER.map((kind) => {
          const items = left.filter((i) => i.kind === kind);
          return items.length ? group(kind, KIND_LABEL[kind], KIND_ICON[kind], items.length, items.map(part)) : null;
        })}
        {resolved.length > 0 && group('resolved', 'Resolved', CheckIcon, resolved.length, resolved.map(part))}
        {pages.length > 0 && group('compared', 'Compared with the live site', PageIcon, pages.length, pages.map((p) => (
          <Row key={p.route} size="sm" className="pl-9 pr-1" title={p.route} hover={false}
            {...(p.widths?.length
              ? { rightText: percent(Math.max(...p.widths.map((w) => w.mismatch))),
                  rowProps: { title: p.widths.map((w) => `${w.width} px: ${percent(w.mismatch)} differs${w.capped ? ' (first 16 000 px)' : ''}`).join(' · ') } }
              : { right: [{ type: 'badge', label: 'Failed', variant: 'error' }], rowProps: { title: p.error ?? '' } })} />
        )))}
      </div>
    </div>
  );
};
