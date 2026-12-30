import { ArrowUpRightIcon as SharedArrowUpRightIcon, RefreshIcon as SharedRefreshIcon, UndoIcon as SharedUndoIcon } from '@/assets/icons';
import React from 'react';
import { Button } from '@/components/ui';
import { isLayoutFile } from '@/utils/astroAssetPaths';

/**
 * Shared Design Bar header affordances used by BOTH a component-instance header
 * and the (now instance-backed) layout header — so the ↻ pull icon, the ↗
 * go-to-source icon, and the go-to-source event live in ONE place.
 */

/** Fire the editor's "open this .astro in the source tab" event. */
export function goToSource(path: string | null, name: string | null | undefined): void {
  window.dispatchEvent(new CustomEvent('sq:go-to-source-component', { detail: { path, name } }));
}

/**
 * Amber ↻ "updates available" button. Directional (wiki
 * design-bar.md UC8): shown when the MASTER moved and this instance isn't
 * receiving it for free (today: BlogSlot settings vs the defaults binding).
 * Plain local edits show the heading asterisk instead — reload outranks it.
 */
export const PullFromSourceButton: React.FC<{ onClick: () => void; layout?: boolean }> = ({ onClick, layout }) => (
  <Button
    variant="ghost"
    size="sm"
    iconOnly
    onClick={onClick}
    title={layout ? 'Updates available — pull from source' : 'Updates available in the main component'}
  >
    {/* Amber (text-warning) lives on the svg, not the button: the ghost
        variant's text-btn-ghost-text-default wins the cascade against a
        button-level warning color (both are same-specificity utilities), which
        rendered the indicator gray — indistinguishable from the neutral icons. */}
    <SharedRefreshIcon className="w-4 h-4 text-warning" />
  </Button>
);

/** ↗ opens the main component, or the layout. */
export const GoToSourceButton: React.FC<{ path: string; name: string | null | undefined }> = ({ path, name }) => (
  <Button variant="ghost" size="sm" iconOnly onClick={() => goToSource(path, name)} title={isLayoutFile(path) ? 'Go to source' : 'Go to main component'}>
    <SharedArrowUpRightIcon className="w-4 h-4" />
  </Button>
);

/** In the place of ↗ on an instance of a deleted component. */
export const RestoreComponentButton: React.FC<{ onClick: () => void; disabled?: boolean }> = ({ onClick, disabled }) => (
  <Button variant="ghost" size="sm" iconOnly onClick={onClick} disabled={disabled} title="Restore component">
    <SharedUndoIcon className="w-4 h-4" />
  </Button>
);
