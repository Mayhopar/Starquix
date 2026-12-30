/**
 * A placed component's settings (docs/plans/2026-12-18-component-variants-design.md):
 * the component's typed `Props` decide the controls, the page's tag holds the
 * values. Files are truth, so both are read from source after every scan.
 */
import { useCallback, useEffect, useRef, useState, type FC } from 'react';
import toast from 'react-hot-toast';
import { useEditorDoc } from '@/store/hooks';
import { parseKey } from '@/store/types';
import { useUndoContext } from '@/context/UndoContext';
import { parseComponentManifest, propDefaults } from '@/core/manifest/parseManifest';
import { changedOptions, readTagProps, resettableOptions, typesItsProps, type SettingValue, type TagProps } from '@/core/manifest/instanceProps';
import type { Manifest } from '@/core/manifest/types';
import { readLocalFile } from '@/utils/localElementSource';
import { currentSourceLocation, settleAcceptedWrites } from '@/utils/acceptedSource';
import { basenameFromAstroSource } from '@/utils/astroAssetPaths';
import { localOverridesForPlacement } from '@/store/localMasterOverrides';
import { acquireStructuralWrite, releaseStructuralWrite } from '@/store/structuralWriteGuard';
import { acceptComponentProp } from '@/services/durableEdits/propOverrideCommands';
import { nearestVariantWithValue, readSetProperties } from '@/services/durableEdits/componentSetProperties';
import { requestPreviewReload } from '@/components/Canvas/reloadPreview';
import { ComponentSettingsBlock, type PropValue } from './ComponentSettingsBlock';
import { GoToSourceButton } from '../HeaderActionButtons';
import type { SettingsTarget } from '../componentSettingsTarget';

interface Loaded { identity: string; sources: { component: string; page: string }; manifest: Manifest; defaults: Record<string, SettingValue>; tag: TagProps }

/** `scan` changes with every canvas scan: the sources are read again then.
 *  `onResettable`: does an option shown here change with "Reset all changes"? False again when the panel goes. */
export const InstanceSettingsBlock: FC<{ target: SettingsTarget; scan: unknown; onResettable?: (any: boolean) => void }> = ({ target, scan, onResettable }) => {
  const doc = useEditorDoc();
  const { takeSnapshot, claimSnapshot } = useUndoContext();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const { component, usage, rootKey } = target;
  const identity = JSON.stringify([rootKey, component, usage.file, usage.line, usage.column]);
  const current = useRef({ identity, readOnly: target.readOnly });
  current.current = { identity, readOnly: target.readOnly };
  const generation = useRef(0);
  const mounted = useRef(true);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [draftReset, setDraftReset] = useState(0);

  const load = useCallback(async (): Promise<Loaded | null> => {
    const [source, page, here] = await Promise.all([readLocalFile(component), readLocalFile(usage.file), currentSourceLocation(usage)]);
    if (!here || !typesItsProps(source)) return null;
    return { identity, sources: { component: source, page }, manifest: parseComponentManifest(source), defaults: propDefaults(source), tag: readTagProps(page, here) };
  }, [identity, component, usage.file, usage.line, usage.column]); // eslint-disable-line react-hooks/exhaustive-deps -- the location by value
  // Every read has a ticket: a newer scan or completed write retires older reads.
  const refresh = useCallback(async () => {
    const ticket = ++generation.current;
    const next = await load().catch(() => null);
    if (ticket === generation.current && current.current.identity === identity) setLoaded(next);
  }, [load, identity]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => { mounted.current = false; generation.current++; };
  }, [refresh, scan]);

  const resettable = loaded?.identity === identity && resettableOptions(loaded.manifest, loaded.defaults, loaded.tag).length > 0;
  useEffect(() => {
    onResettable?.(resettable);
    return () => onResettable?.(false);
  }, [resettable, onResettable]);

  if (!loaded || loaded.identity !== identity || loaded.manifest.props.length === 0) return null;
  const { manifest, defaults, tag } = loaded;
  const values = { ...defaults, ...tag.values };
  const name = basenameFromAstroSource(component) ?? 'Component';
  const locked = new Set(tag.spread ? manifest.props.map(p => p.name) : tag.code);

  /** Decision 6 (plan 2026-12-20): a set copy whose pick has no variant moves to the nearest one that has it.
   *  The other props that move, each as its new attribute value (null: back to its default). */
  const nearestMoves = (prop: string, picked: PropValue): Record<string, PropValue> => {
    if (typeof picked !== 'string') return {};
    const source = loaded.sources.component;
    const properties = readSetProperties(source);
    if (!properties.some(p => p.name === prop)) return {};
    const current = Object.fromEntries(properties.map(p => [p.name, String(tag.values[p.name] ?? p.defaultValue)]));
    // The exact variant, when there is one, is the nearest: it keeps every other value, so nothing else moves.
    const nearest = nearestVariantWithValue(source, current, prop, picked);
    if (!nearest) return {};
    // Null only for a default the file declares, as `apply` does: an absent prop with no default renders no variant.
    return Object.fromEntries(properties.filter(p => p.name !== prop && nearest[p.name] !== current[p.name])
      .map(p => [p.name, nearest[p.name] === defaults[p.name] ? null : nearest[p.name]]));
  };

  const apply = async (prop: string, picked: PropValue, failure = "Couldn't change this option") => {
    if (target.readOnly !== null || locked.has(prop) || saving.current) return;
    // Empty text where the tag passes nothing and no default is known: nothing was there to clear.
    const nothing = picked === '' && !(prop in tag.values) && !(prop in defaults);
    const value = nothing || picked === defaults[prop] ? null : picked;
    const also = nearestMoves(prop, picked);
    if (value === (tag.values[prop] ?? null) && Object.keys(also).length === 0) {
      setDraftReset(n => n + 1);
      return;
    }
    saving.current = true;
    setBusy(true);
    ++generation.current;
    await acquireStructuralWrite();
    try {
      await settleAcceptedWrites();
      if (!mounted.current || current.current.identity !== identity || current.current.readOnly !== null) return;
      const here = await currentSourceLocation(usage);
      if (!here) throw new Error('it is no longer on this page');
      if (!mounted.current || current.current.identity !== identity || current.current.readOnly !== null) return;
      const placement = (parseKey(rootKey) as { placement?: string } | null)?.placement;
      const overrides = localOverridesForPlacement(doc, component, placement);
      takeSnapshot();
      const claim = claimSnapshot();
      await acceptComponentProp(doc, { component, usage: here, prop, value, also, overrides, expectedSources: loaded.sources }, claim);
      requestPreviewReload();
      if (mounted.current && current.current.identity === identity) await refresh();
    } catch (error) {
      console.error('[instance settings]', failure, error);
      toast.error(failure);
    } finally {
      releaseStructuralWrite();
      saving.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const missing = manifest.props.filter(p => p.control.kind === 'enum' && p.name in tag.values
    && !p.control.values.some(v => String(v) === String(tag.values[p.name])));
  return (
    <div data-testid="instance-settings" className="pt-2 pb-1 border-b border-stroke">
      <ComponentSettingsBlock key={`${rootKey}|${JSON.stringify(values)}|${draftReset}`} name={name} manifest={manifest} captions locked={locked}
        values={values} readOnly={target.readOnly !== null || busy} onChange={(p, v) => void apply(p, v)}
        changed={changedOptions(manifest, defaults, tag)} onReset={p => void apply(p, defaults[p] ?? null, "Couldn't reset the changes")} keepEmptyText>
        {target.readOnly === 'placed-elsewhere' && (
          <div className="px-2 py-1 text-2xs text-text-secondary">
            Placed in {basenameFromAstroSource(usage.file)}. Change it there.{' '}
            <GoToSourceButton path={usage.file} name={basenameFromAstroSource(usage.file)} />
          </div>
        )}
        {target.readOnly === 'loop' && <div className="px-2 py-1 text-2xs text-text-secondary">One layer draws every copy here.</div>}
        {missing.map(p => (
          <div key={p.name} className="px-2 py-1 text-2xs text-text-secondary">{p.label} “{String(tag.values[p.name])}” is missing from {name}. Pick another.</div>
        ))}
      </ComponentSettingsBlock>
    </div>
  );
};
