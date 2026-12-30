import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Menu, MenuItem } from '@/components/ui';
import { useScannedElementsRef, useSelectionContext } from '@/context/SelectionContext';
import { instanceActions } from '@/components/DesignBar/instanceActions';
import { useMainLayers } from '@/components/LayersPanel/useMainLayers';
import { useCanDetach } from '@/hooks/useCanDetach';
import { useDetachInstances } from '@/hooks/useDetachInstances';
import { useLayerResets } from '@/hooks/useLayerResets';
import { useWrapSelection } from '@/hooks/useWrapSelection';
import { useProjectId } from '@/store/hooks';
import { getLocalPageFile, getLocalScreenPageFile } from '@/utils/localPageSync';
import { canCreateComponent, createLocalComponent } from './localStructuralOps';
import { isMac } from '@/utils/platform';
import { layerMenu } from './layerMenuStore';

/** The right-click menu of the selected layers (canvas and Layers). Mounted once in Editor. */
export function LayerContextMenu() {
  const point = useSyncExternalStore(layerMenu.subscribe, layerMenu.get);
  const { selectedKey, additionalSelections } = useSelectionContext();
  const { scannedByKeyRef, scannedElementsRef } = useScannedElementsRef();
  const wrapSelection = useWrapSelection();
  const createComponent = useWrapSelection(createLocalComponent);
  const detachInstance = useDetachInstances();
  const pageFile = getLocalScreenPageFile();
  const projectId = useProjectId();
  const mains = useMainLayers(projectId, pageFile, scannedElementsRef.current);
  // Asked on selection, so that the item is there when the menu opens. The gesture leaves out what cannot be detached.
  // A main has its own button and the shortcut.
  const canDetach = useCanDetach(projectId, selectedKey ? [selectedKey, ...additionalSelections.map(e => e.key)].filter(key =>
    instanceActions({ key, scannedByKey: scannedByKeyRef.current, pageFile, isMain: mains.has(key), deletedPaths: [] })?.detach) : [], scannedByKeyRef.current, pageFile);
  const layerResets = useLayerResets(additionalSelections.length ? null : selectedKey);
  const anchorRef = useRef<HTMLSpanElement>(null);

  useEffect(() => { if (point && !selectedKey) layerMenu.open(null); }, [point, selectedKey]);
  // A right-click whose simulated click selected nothing must not open on a later click.
  useEffect(() => {
    const disarm = () => { layerMenu.takeArmed(); };
    document.addEventListener('mousedown', disarm, true);
    return () => document.removeEventListener('mousedown', disarm, true);
  }, []);

  if (!point || !selectedKey) return null;
  const close = () => layerMenu.open(null);
  // Not on what is a component already.
  const canCreate = additionalSelections.length > 0 || canCreateComponent(selectedKey, scannedByKeyRef.current, getLocalPageFile());
  return <>
    {createPortal(<span ref={anchorRef} aria-hidden="true" className="fixed pointer-events-none" style={{ left: point.x, top: point.y, width: 0, height: 0 }} />, document.body)}
    <Menu isOpen onClose={close} triggerRef={anchorRef} placement="bottom-start" offset={0} key={`${point.x}:${point.y}`}>
      {canCreate && <MenuItem label="Create component" shortcut={isMac() ? '⌥⌘K' : 'Ctrl+Alt+K'} onSelect={() => { close(); createComponent(); }} />}
      <MenuItem label="Create container" shortcut={isMac() ? '⌘G' : 'Ctrl+Alt+G'} onSelect={() => { close(); wrapSelection(); }} />
      {layerResets.map(({ label, onClick }) => <MenuItem key={label} label={label} onSelect={() => { close(); onClick(); }} />)}
      {canDetach && <MenuItem label="Detach instance" shortcut={isMac() ? '⌥⌘B' : 'Ctrl+Alt+B'} onSelect={() => { close(); detachInstance(); }} />}
    </Menu>
  </>;
}
