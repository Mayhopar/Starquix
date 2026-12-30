import { ComponentIcon as SharedComponentIcon, EditPageIcon as SharedEditPageIcon, ShuffleIcon as SharedShuffleIcon } from '@/assets/icons';
import { type FC } from 'react';
import { Button } from '@/components/ui';
import { PullFromSourceButton, GoToSourceButton, RestoreComponentButton, goToSource } from './HeaderActionButtons';
import { EntityMenu, type EntityMenuItem } from './EntityMenu';
import { InstanceMenu } from './InstanceMenu';
import { isLayoutFile } from '@/utils/astroAssetPaths';

/**
 * The right-hand action cluster of the element Design header: go-to-post / swap-
 * component context buttons, plus the instance lifecycle (pull / go-to-source /
 * push-reset menu) or the "Create component" button. Extracted from
 * DesignBar's render so the header reads as one line there.
 *
 * In the editor (isComponentEditor) there are NO lifecycle actions AND no status
 * affordance — you ARE the source (edits auto-flush into `masters`), so the
 * header right-cluster is empty. Only an instance on a component page has a menu:
 * go to its main (or restore it), and Detach instance where it can be detached.
 */
interface ElementHeaderActionsProps {
  goToPostTarget: { collection: string; slug: string } | null;
  onOpenPost: (collection: string, slug: string) => void;
  slotType?: string;
  slotComponentName?: string;
  slotKey: string | null;
  isComponentEditor: boolean;
  canResetInstance: boolean;
  /** ↻ master moved, instance not receiving it — see PullFromSourceButton. */
  showReload: boolean;
  onReset: () => void;
  isInstanceRoot: boolean;
  isBlogSlot: boolean;
  isPostRoot: boolean;
  astroSource: string | null;
  goToSourceComponentName?: string;
  isDiverged: boolean;
  isPushingToSource: boolean;
  onPush: () => void;
  canResetFromMenu: boolean;
  isDrawnElement: boolean;
  onMakeComponent: () => void;
  isMakingComponent: boolean;
  /** The selected layer can become a component (hooks/useWrapSelection). */
  onCreateComponent?: () => void;
  /** Component page: the selected layer is a main that can become plain layers
   *  (useCanDetach) — the same control detaches it. */
  onDetachComponentFromSource?: () => void;
  /** task-136 local mode: the user component/layout file this element lives in
   *  (source keys only) — ↗ opens its lone-component view. */
  localComponentSource?: string | null;
  /** task-149 local mode: that component carries unpushed instance edits. */
  localMasterDiverged?: boolean;
  isPushingLocalMaster?: boolean;
  /** Write this component's overrides into its real .astro file. */
  onLocalPush?: () => void;
  /** Reset all changes: discard them, and the changed options of the instance; the master file is untouched. */
  onLocalReset?: () => void;
  /** There is something to reset: a layer change, or an option alone. */
  canLocalReset?: boolean;
  /** ↻: discard the layer changes only. The options stay. */
  onLocalReload?: () => void;
  /** task-206 D4 (owner amendment): a SYSTEM component selection — hide
   *  ↻ / ⋮, but keep the ↗ every component has (consistency), routed to
   *  the given system master's Assets view. Present = suppress. */
  systemMaster?: { path: string; name: string };
  /** The selected instance's component is deleted: Restore in the place of ↗,
   *  on a component page too. */
  onRestoreComponent?: () => void;
  /** The selected instance's component file, on a component page too. */
  instanceSource?: string | null;
  /** Component page: the selected layer is an instance, so it has the menu, with or without Detach. */
  isInstanceOnComponentPage?: boolean;
  /** The selected layer is an instance that can be detached (useCanDetach). */
  onDetachInstance?: () => void;
  /** Reset text, style, image of the selected layer (hooks/useLayerResets). On the outermost layer they stand in the
   *  instance menu; a layer inside an instance gets a menu of its own with these alone, and none when unchanged. */
  layerResets?: EntityMenuItem[];
}

/** ❖ in the header of one layer or of several, as in Figma. */
export const CreateComponentButton: FC<{ onClick: () => void; disabled?: boolean }> = ({ onClick, disabled }) => (
  <Button variant="ghost" size="sm" iconOnly onClick={onClick} disabled={disabled} title="Create component">
    <SharedComponentIcon className="w-4 h-4" />
  </Button>
);

export const ElementHeaderActions: FC<ElementHeaderActionsProps> = ({
  goToPostTarget, onOpenPost, slotType, slotComponentName, slotKey,
  isComponentEditor, canResetInstance, showReload, onReset,
  isInstanceRoot, isBlogSlot, isPostRoot, astroSource, goToSourceComponentName,
  isDiverged, isPushingToSource, onPush, canResetFromMenu,
  isDrawnElement, onMakeComponent, isMakingComponent, onCreateComponent, onDetachComponentFromSource,
  localComponentSource,
  localMasterDiverged = false, isPushingLocalMaster = false, onLocalPush, onLocalReset, canLocalReset = localMasterDiverged, onLocalReload,
  systemMaster, onRestoreComponent, instanceSource = localComponentSource, isInstanceOnComponentPage = false, onDetachInstance, layerResets = [],
}) => {
  const isInstanceish = isInstanceRoot || isBlogSlot || isPostRoot;
  const noChrome = !!systemMaster;
  const hasInstanceMenu = !noChrome && (isInstanceOnComponentPage || !!onDetachInstance
    || (!isComponentEditor && !!localComponentSource && !!onLocalPush && !!onLocalReset));
  return (
    <>
      {onRestoreComponent && <RestoreComponentButton onClick={onRestoreComponent} disabled={isMakingComponent} />}
      {/* PATH-only navigation (name omitted): LeftSidebar's handler matches by
          NAME first, and WC's built-in library carries an unrelated legacy
          `library/Media.astro` stub also named "Media" — dispatching the name
          silently opened that wrong file. By path, local resolves the real
          sq/Media.astro; WC (which has no sq/ row) no-ops instead of lying. */}
      {systemMaster && !onRestoreComponent && (
        <GoToSourceButton path={systemMaster.path} name={undefined} />
      )}
      {!noChrome && !isComponentEditor && localComponentSource && !onRestoreComponent && (
        <GoToSourceButton path={localComponentSource} name={undefined} />
      )}
      {/* task-149: local mode has no doc-managed instances, so canResetInstance
          is false and the cluster below never renders — yet the element IS an
          instance of a real component file, with the same two lifecycle actions.
          Same InstanceMenu, so the menu is identical to normal mode.
          The isComponentEditor guard is the SAME one the WC cluster uses below:
          in a master/component view you ARE the source, so no ↗ and no ⋮ —
          local's lone-component view sets it too (selectionDescriptor.ts). */}
      {/* task-184: ↻ on a local placement. Same button, same meaning ("the
          master moved past your edit"), same remedy as WC's — discard the
          overrides that are shadowing it, and a preview reload, so the master's
          own bytes paint. Not onLocalReset: that takes the options back too. `showReload` already carries the runtime's own gate. */}
      {!noChrome && !isComponentEditor && localComponentSource && onLocalReload && showReload && (
        <PullFromSourceButton onClick={onLocalReload} layout={isLayoutFile(localComponentSource)} />
      )}
      {hasInstanceMenu && (
        <InstanceMenu
          layout={isLayoutFile(instanceSource)}
          canPush={localMasterDiverged}
          isPushing={isPushingLocalMaster}
          onPush={onLocalPush}
          layerResets={layerResets}
          canReset={canLocalReset}
          onReset={onLocalReset}
          onGoToSource={instanceSource ? () => goToSource(instanceSource, undefined) : undefined}
          onRestore={onRestoreComponent}
          onDetach={onDetachInstance}
        />
      )}
      {!noChrome && !hasInstanceMenu && layerResets.length > 0 && <EntityMenu title="Layer options" items={layerResets} />}
      {goToPostTarget && (
        <Button
          variant="ghost" size="sm" iconOnly
          onClick={() => onOpenPost(goToPostTarget.collection, goToPostTarget.slug)}
          title="Go to post"
        >
          <SharedEditPageIcon className="w-4 h-4" />
        </Button>
      )}
      {slotType && slotComponentName && (
        <Button
          variant="ghost" size="sm" iconOnly
          onClick={() => {
            window.dispatchEvent(new CustomEvent('sq:open-component-picker', { detail: { slotKey } }));
          }}
          title="Swap component"
        >
          <SharedShuffleIcon className="w-4 h-4" />
        </Button>
      )}
      {noChrome ? null : onDetachComponentFromSource ? (
        <Button
          variant="ghost" size="sm" iconOnly
          onClick={onDetachComponentFromSource}
          disabled={isMakingComponent}
          title="Detach component"
        >
          <SharedComponentIcon className="w-4 h-4" />
        </Button>
      ) : onCreateComponent ? (
        <CreateComponentButton onClick={onCreateComponent} />
      ) : noChrome || isComponentEditor ? null : canResetInstance ? (
        <>
          {showReload && <PullFromSourceButton onClick={onReset} layout={isLayoutFile(astroSource)} />}
          {isInstanceish && astroSource && (
            <GoToSourceButton path={astroSource} name={goToSourceComponentName} />
          )}
          {isInstanceish && (
            <InstanceMenu
              layout={isLayoutFile(astroSource)}
              canPush={!!(isDiverged && astroSource)}
              isPushing={isPushingToSource}
              onPush={onPush}
              canReset={canResetFromMenu}
              onReset={onReset}
              onGoToSource={() => goToSource(astroSource, goToSourceComponentName)}
            />
          )}
        </>
      ) : isDrawnElement ? (
        <CreateComponentButton onClick={onMakeComponent} disabled={isMakingComponent} />
      ) : null}
    </>
  );
};

export default ElementHeaderActions;
