import { Row } from './Row';
import { Button } from './Button';
import { cx } from './cx';

export interface OperationNoticeProps {
  title: string;
  detail?: string;
  action?: { label: string; onClick: () => void; busy?: boolean; disabled?: boolean };
  /** Pages that explain or fix it (GitHub settings, a build log): ghost buttons before the action, opened in the browser. */
  links?: { label: string; href: string }[];
  urgency?: 'polite' | 'assertive';
  /** warning: the notice waits on the user (an agent asks to run something); its border and fill carry the warning tint. */
  tone?: 'default' | 'warning';
  /** A question's answers, in the order given (the decline first): ghost buttons, the `strong` one filled. */
  choices?: { label: string; onClick: () => void; strong?: boolean }[];
}
/** Curated copy only. The operation owner controls recovery and lifetime. */
export function OperationNotice({ title, detail, action, links = [], urgency = 'polite', tone = 'default', choices = [] }: OperationNoticeProps) {
  return <div role={urgency === 'assertive' ? 'alert' : 'status'} aria-live={urgency} aria-atomic="true">
    <Row hover={false} size="sm" className={cx('h-auto min-h-8 py-2 px-2 border rounded-inner', tone === 'warning' ? 'border-warning/40 bg-warning/5' : 'border-stroke')}
      title={<div className="whitespace-normal break-words font-normal">
        <div>{title}</div>
        {detail && <div className="text-xs text-text-secondary mt-1">{detail}</div>}
      </div>}
      right={action || links.length || choices.length ? [{ type: 'custom', unboxed: true, node: <div className="flex items-center gap-2">
        {links.map(l => <Button key={l.href} variant="ghost" size="sm" label={l.label} onClick={() => window.open(l.href, '_blank', 'noopener,noreferrer')} />)}
        {choices.map(c => <Button key={c.label} variant={c.strong ? 'secondary' : 'ghost'} size="sm" label={c.label} onClick={c.onClick} />)}
        {action && <Button variant="secondary" size="sm" label={action.label} aria-label={action.label} loading={action.busy}
          disabled={action.disabled} onClick={action.onClick} />}
      </div> }] : undefined}
    />
  </div>;
}
