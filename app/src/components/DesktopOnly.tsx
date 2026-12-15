// The web demo's stand-in for a desktop-only feature (Terminal, Publish, MCP): the feature's own button, dimmed with a
// lock, that opens a card saying it's in the desktop app, how to take the project there, and where to download it.
import React, { useCallback, useRef, useState } from 'react';
import { Button, Popover, type PopoverPlacement } from '@/components/ui';
import { LockIcon } from '@/assets/icons';
import { DOWNLOAD_URL, trackDemo } from '@/services/desktopApp';

export type DesktopFeature = 'terminal' | 'publish' | 'mcp';

const COPY: Record<DesktopFeature, { title: string; body: string; exportHow: string }> = {
  terminal: { title: 'Terminal is in the desktop app', body: "Run your project's shell and npm scripts next to the canvas.",
    exportHow: 'Export it (Settings → Export)' },
  publish: { title: 'Publish is in the desktop app', body: 'Deploy your site to GitHub Pages from the editor.',
    exportHow: 'Export it with the button on the left' },
  mcp: { title: 'MCP is in the desktop app', body: 'Let Claude Code and other coding agents edit your project.',
    exportHow: 'Export it (Settings → Export)' },
};

/** The card itself; also the content of the MCP row in AI Settings. */
export function DesktopOnlyCard({ feature, onLater, className = 'p-3 w-72' }: {
  feature: DesktopFeature; onLater?: () => void; className?: string;
}): React.ReactElement {
  const c = COPY[feature];
  const download = () => { trackDemo('Download clicked', { from: feature }); window.open(DOWNLOAD_URL, '_blank', 'noopener'); };
  return (
    <div data-testid={`desktop-only-${feature}`} className={`flex flex-col gap-2 ${className}`}>
      <p className="text-sm-medium text-text">{c.title}</p>
      <p className="text-xs text-text">{c.body}</p>
      <p className="text-xs text-text-muted">
        Already built something? {c.exportHow}, unzip it, and open the folder with Import project in the app.
      </p>
      <div className="flex items-center gap-1 pt-1">
        <Button variant="primary" size="sm" label="Download Starquix ↗" onClick={download} />
        {onLater && <Button variant="ghost" size="sm" label="Later" onClick={onLater} />}
      </div>
    </div>
  );
}

/** Wraps the feature's button (rendered as-is, its own onClick ignored): a click opens the card instead. */
export function DesktopOnly({ feature, placement = 'top', children }: {
  feature: DesktopFeature;
  placement?: PopoverPlacement;
  children: React.ReactElement;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation(); e.preventDefault();
    setOpen(o => { if (!o) trackDemo('Desktop CTA shown', { from: feature }); return !o; });
  };
  return (
    <>
      <span ref={ref} className="relative inline-flex shrink-0 opacity-60 hover:opacity-100 transition-opacity" onClickCapture={toggle}
        aria-haspopup="dialog" aria-expanded={open}>
        {React.cloneElement(children as React.ReactElement<Record<string, unknown>>, { 'aria-disabled': true, 'aria-pressed': undefined })}
        {/* A corner badge, not a second glyph: the icon system draws 16/24px only, so the size is set here. */}
        <span aria-hidden className="pointer-events-none absolute -bottom-0.5 -right-0.5 flex items-center justify-center size-3 rounded-full bg-bg border border-stroke text-text">
          <LockIcon style={{ width: 8, height: 8, padding: 0 }} strokeWidth={1.75} />
        </span>
      </span>
      <Popover isOpen={open} onClose={close} triggerRef={ref} placement={placement} offset={8}>
        <DesktopOnlyCard feature={feature} onLater={close} />
      </Popover>
    </>
  );
}
