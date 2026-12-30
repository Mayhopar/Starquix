import React from 'react';
import { isMac } from '@/utils/platform';
import { EntityMenu, type EntityMenuItem } from './EntityMenu';

/**
 * InstanceMenu — thin builder over the shared EntityMenu: Go to main / Push / Resets / Detach, in Figma's words.
 * A layout keeps its own words and order (+ its extras).
 *
 * Push and Reset act at once — no dialog: ⌘Z takes either back (owner 2026-11-10: "Good ux is when you can delete
 * anything AND UNDO!", culture.md Law 6; supersedes the 2026-08-03 confirmation gate). The local Push is one ⌘Z via
 * store/localPushUndo.ts, the doc Push via its snapshot; Reset was always undoable. The push toast reports what moved.
 */

interface InstanceMenuProps {
  /** A layout: its own words and order, no Detach instance. */
  layout?: boolean;
  /** Whether there are changes to push */
  canPush?: boolean;
  /** Whether push is currently in progress */
  isPushing?: boolean;
  /** Push changes to the main — runs on the click (⌘Z takes it back). Absent on a component page. */
  onPush?: () => void;
  /** Whether there is something to reset (diverged OR outdated) */
  canReset?: boolean;
  /** Reset text, style, image of the outermost layer itself (hooks/useLayerResets), before Reset all changes. */
  layerResets?: EntityMenuItem[];
  /** Reset all changes — discards local edits AND adopts the latest main (⌘Z brings them back). Absent on a component page. */
  onReset?: () => void;
  /** Open the main */
  onGoToSource?: () => void;
  /** The component is deleted: "Restore component", in the place of the go-to item. */
  onRestore?: () => void;
  /** Detach instance (hooks/useDetachInstances); absent where useCanDetach says no. */
  onDetach?: () => void;
  /** Entity-specific items appended after the shared set (a layout adds Replace / Detach / Delete). */
  extraItems?: EntityMenuItem[];
}

export const InstanceMenu: React.FC<InstanceMenuProps> = ({
  layout = false,
  canPush = false,
  isPushing = false,
  onPush,
  layerResets = [],
  canReset = false,
  onReset,
  onGoToSource,
  onRestore,
  onDetach,
  extraItems,
}) => {
  const goTo: EntityMenuItem[] = onRestore ? [{ label: 'Restore component', onClick: onRestore }]
    : onGoToSource ? [{ label: layout ? 'Go to source' : 'Go to main component', onClick: onGoToSource }] : [];
  const edits: EntityMenuItem[] = [
    ...(onPush ? [{
      label: isPushing ? 'Pushing...' : layout ? 'Push changes to source' : 'Push changes to main component',
      enabled: canPush && !isPushing,
      onClick: onPush,
    }] : []),
    ...layerResets,
    ...(onReset ? [{ label: layout ? 'Reset to master' : 'Reset all changes', enabled: canReset, onClick: onReset }] : []),
  ];
  const items: EntityMenuItem[] = [
    ...(layout ? [...edits, ...goTo] : [...goTo, ...edits]),
    ...(onDetach && !layout ? [{ label: 'Detach instance', shortcut: isMac() ? '⌥⌘B' : 'Ctrl+Alt+B', onClick: onDetach }] : []),
    ...(extraItems ?? []),
  ];
  return <EntityMenu title="Component options" items={items} />;
};

export default InstanceMenu;
