import { createContext, useCallback, useRef, useState, type FC, type RefObject, type ReactNode } from 'react';
import { getSelectionEpoch, setLocalPendingSelection } from '@/utils/localPendingSelection';
import { useComponentFileOps } from '@/hooks/useComponentFileOps';
import { useUndoContext } from '@/context/UndoContext';
import { Button, Field, InlineEdit, Menu, MenuItem, Popover, Row, SegmentedControl } from '@/components/ui';
import { CloseIcon, ComponentIcon, InstanceIcon, TextIcon, VisibleIcon, MinusIcon, PencilIcon, PlusIcon } from '@/assets/icons';
import type { SourceLocation } from '@/bridge/types';
import { currentSourceLocation } from '@/utils/acceptedSource';
import {
  addBooleanPropertyOnComponent, bindBooleanOnComponent, readBooleanBinding, readComponentProperties,
  removeBooleanPropertyOnComponent, renameComponentProperty, setComponentPropertyDefault, unbindBooleanOnComponent,
  addTextPropertyOnComponent, bindTextOnComponent, readTextBinding, removeTextPropertyOnComponent, unbindTextOnComponent,
  type ComponentProperty,
} from '@/services/durableEdits/componentProperties';
import { basenameFromAstroSource } from '@/utils/astroAssetPaths';
import { readProjectedSourceState } from '@/services/durableEdits/projectedSource';
import {
  addPropertyOnSet, readSetProperties, removePropertyOnSet, renamePropertyOnSet, renamePropertyValueOnSet, variantCollisions, type SetProperty,
} from '@/services/durableEdits/componentSetProperties';
import { EditPropertyPopover, NOTE, say, useLoaded, useSetGesture, type SetTarget } from './ComponentSetBlocks';

const nextPropertyName = (source: string) => {
  let n = 1;
  while (new RegExp(`\\bProperty${n}\\b`).test(source)) n++;
  return `Property${n}`;
};

type Property = (SetProperty & { kind: 'variant' }) | ComponentProperty;

const propertyIcons = { boolean: <VisibleIcon />, text: <TextIcon />, variant: <InstanceIcon /> };
const removeProperty = {
  boolean: removeBooleanPropertyOnComponent,
  text: removeTextPropertyOnComponent,
  variant: removePropertyOnSet,
};

function propertySummary(property: Property) {
  if (property.kind === 'variant') return property.values.join(', ');
  if (property.kind === 'text') return property.defaultValue;
  return property.defaultValue ? 'On' : 'Off';
}

function orderedProperties(source: string): Property[] {
  const properties: Property[] = [
    ...readSetProperties(source).map(p => ({ ...p, kind: 'variant' as const })),
    ...readComponentProperties(source),
  ];
  const order = new Map<string, number>();
  const props = /\b(?:interface\s+Props|type\s+Props\s*=)\s*\{([^{}]*)\}/.exec(source)?.[1] ?? source;
  for (const match of props.matchAll(/^[ \t]*([A-Za-z][A-Za-z0-9]*)\??:/gm)) {
    if (!order.has(match[1])) order.set(match[1], match.index);
  }
  return properties.sort((a, b) => order.get(a.name)! - order.get(b.name)!);
}

// A declaration moves the root's source key. Re-select by the unchanged
// page usage on the next scan, unless a newer user selection wins.
function usePropertyGesture(target: SetTarget, reload: () => Promise<void>, usage?: SourceLocation | null) {
  const change = useSetGesture(target, reload);
  return (run: Parameters<typeof change>[0]) => {
    const epoch = getSelectionEpoch();
    return change(async args => {
      const result = await run(args);
      if (result.ok && usage) setLocalPendingSelection(usage.file, usage.line, epoch);
      return result;
    });
  };
}

interface ComponentBlockProps {
  onRenamed?: () => void;
  existingNames?: string[];
  usage?: SourceLocation | null;
  target: SetTarget;
  scan: unknown;
  /** A selected placement creates a set or copies a variant. A frame adds a property. */
  onAddVariant?: () => Promise<void>;
  /** A root can remount between the source write and the placement rescan. */
  pendingEditor?: string;
  onEditorChange?: (name: string | null) => void;
}

function ComponentName({ target: { componentPath }, usage, onRenamed, existingNames }:
  Pick<ComponentBlockProps, 'target' | 'usage' | 'onRenamed' | 'existingNames'>) {
  const { renameWithHistory } = useComponentFileOps();
  const { pushFileReplay } = useUndoContext();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  const busy = useRef(false);
  const name = basenameFromAstroSource(componentPath)!;
  // InlineEdit skips empty commits. Give the same feedback on Enter and blur.
  const checkEmpty = (field: EventTarget) => {
    if (field instanceof HTMLInputElement && !field.value.trim()) setNote('Enter a component name.');
  };
  const commit = async (next: string) => {
    if (busy.current || name === next) return;
    if (!/^[A-Z][A-Za-z0-9]*$/.test(next)) {
      setNote('Start with an uppercase letter and use only letters and numbers.');
      return;
    }
    if (existingNames?.includes(next)) {
      setNote(`A component named “${next}” already exists.`);
      return;
    }
    const epoch = getSelectionEpoch();
    busy.current = true;
    try {
      const replay = await renameWithHistory(componentPath, next).catch(() => null);
      if (!replay) {
        setNote(`Could not rename to “${next}”. Check that the name is available.`);
        return;
      }
      pushFileReplay({ ...replay, onSuccess: onRenamed });
      if (usage) setLocalPendingSelection(usage.file, usage.line, epoch);
      onRenamed?.();
    } finally {
      busy.current = false;
    }
  };
  return <>
    <Row hover={false} left={[{ type: 'icon', icon: <ComponentIcon /> }]} title={
      <div className="min-w-0 cursor-text truncate"
        onKeyDownCapture={e => { if (e.key === 'Enter') checkEmpty(e.target); }}
        onBlurCapture={e => checkEmpty(e.target)}
        onClick={() => { if (!busy.current) { setNote(''); setEditing(true); } }}>
        <InlineEdit value={name} editing={editing} onEditingChange={setEditing}
          aria-label="Component name" onCommit={commit} />
      </div>
    } />
    {note && <div role="alert" className={NOTE}>{note}</div>}
  </>;
}

export const ComponentBlock: FC<ComponentBlockProps> = ({ target, scan, onAddVariant, usage, pendingEditor, onEditorChange, onRenamed, existingNames }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { projectId, componentPath } = target;
  const load = useCallback(async () => {
    const source = await readProjectedSourceState(projectId, componentPath);
    return source ? { source, properties: orderedProperties(source), collisions: variantCollisions(source) } : null;
  }, [projectId, componentPath]);
  const [loaded, reload] = useLoaded(load, scan);
  const change = usePropertyGesture(target, reload, usage);
  const [localEditor, setLocalEditor] = useState<string | null>(null);
  const editing = pendingEditor ?? localEditor;
  const setEditing = (name: string | null) => {
    setLocalEditor(name);
    onEditorChange?.(name);
  };
  const anchor = useRef<HTMLDivElement>(null);
  if (!loaded) return null;
  const { source, properties, collisions } = loaded;
  const open = properties.find(p => p.name === editing);

  // As in Figma, a new property opens its editor so it can be named.
  const add = async (kind: Property['kind']) => {
    setMenuOpen(false);
    if (kind === 'variant' && onAddVariant) return onAddVariant();
    const name = nextPropertyName(source);
    const reason = await change(args => {
      if (kind === 'boolean') return addBooleanPropertyOnComponent(args, name);
      if (kind === 'text') return addTextPropertyOnComponent(args, name);
      return addPropertyOnSet(args, name, 'Default');
    });
    say(reason);
    if (!reason) setEditing(name);
  };
  const remove = async ({ name, kind }: Property) => {
    const reason = await change(args => removeProperty[kind](args, name));
    say(reason);
    if (!reason) setEditing(null);
  };
  const rename = async (property: Property, to: string) => {
    const reason = await change(args => property.kind === 'variant'
      ? renamePropertyOnSet(args, property.name, to)
      : renameComponentProperty(args, property.name, to));
    if (!reason) setEditing(to.trim());
    return reason;
  };

  return (
    <div data-testid="component-block" className="pb-2 border-b border-stroke">
      <ComponentName key={componentPath} target={target} usage={usage} onRenamed={onRenamed} existingNames={existingNames} />
      {onAddVariant && (
        <Button variant="ghost" size="md" onClick={() => void onAddVariant()}>
          <PlusIcon className="w-4 h-4" /> Add variant
        </Button>
      )}
      <div data-testid="set-properties">
        <Row title="Properties" hover={false} className="pl-1 pr-0" right={
          <Button variant="ghost" size="md" iconOnly ref={trigger} title="Add property" aria-label="Add property"
            aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>
            <PlusIcon className="w-4 h-4" />
          </Button>
        } />
        <Menu isOpen={menuOpen} triggerRef={trigger} onClose={() => setMenuOpen(false)} placement="bottom-end" width={180}>
          <MenuItem label="Variant" onSelect={() => void add('variant')} />
          <MenuItem label="Boolean" onSelect={() => void add('boolean')} />
          <MenuItem label="Text" onSelect={() => void add('text')} />
          <MenuItem label="Instance swap" disabled caption="Soon" />
        </Menu>
        {properties.map(p => (
          <Row key={p.name} ref={p.name === editing ? anchor : undefined} size="sm" selected={p.name === editing}
            left={[{ type: 'icon', icon: propertyIcons[p.kind] }]}
            title={<>{p.kind === 'variant' ? p.displayName ?? p.name : p.name}<span className="text-text-secondary"> · {propertySummary(p)}</span></>}
            onClick={() => setEditing(p.name)}
            right={[
              { type: 'custom', unboxed: true, showOnHover: true, node: (
                <Button variant="ghost" size="sm" iconOnly title="Edit property" onClick={() => setEditing(p.name)} aria-label={`Edit ${p.name}`}>
                  <PencilIcon className="w-4 h-4" />
                </Button>
              ) },
              { type: 'custom', unboxed: true, showOnHover: true, node: (
                <Button variant="ghost" size="sm" iconOnly title="Remove property" aria-label={`Remove ${p.name}`}
                  onClick={(e) => { e.stopPropagation(); void remove(p); }}>
                  <MinusIcon className="w-4 h-4" />
                </Button>
              ) },
            ]} />
        ))}
      </div>
      {collisions.length > 0 && (
        <div className={NOTE}>Some variants have the same values: {collisions.map(group => group[0].name).join('; ')}. Change one of each to tell them apart.</div>
      )}
      {open && open.kind !== 'variant' && (
        <DefaultEditor key={open.name} property={open} anchor={anchor} onClose={() => setEditing(null)}
          onRename={to => void rename(open, to).then(say)}
          onDefault={value => void change(args => setComponentPropertyDefault(args, open.name, value)).then(say)} />
      )}
      {open?.kind === 'variant' && (
        <EditPropertyPopover key={open.name} property={open} anchor={anchor} onClose={() => setEditing(null)}
          onRename={to => rename(open, to)}
          onRenameValue={(from, to) => change(args => renamePropertyValueOnSet(args, open.name, from, to))}
          onRemove={() => void remove(open)} />
      )}
    </div>
  );
};

const DefaultEditor: FC<{
  property: ComponentProperty;
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  onRename: (name: string) => void;
  onDefault: (value: boolean | string) => void;
}> = ({ property, anchor, onClose, onRename, onDefault }) => {
  const [editing, setEditing] = useState(true);
  return (
    <Popover isOpen onClose={onClose} triggerRef={anchor} placement="bottom-start" width={240}>
      <div data-testid={`edit-${property.kind}-property`}>
        <Row title={`Edit ${property.kind} property`} hover={false} size="sm" className="pl-3 pr-1" right={
          <Button variant="ghost" size="sm" iconOnly aria-label="Close" onClick={onClose}><CloseIcon className="w-4 h-4" /></Button>
        } />
        <div className="flex items-center gap-2 px-3 py-2 border-t border-stroke">
          <span className="w-16 shrink-0 text-xs text-text-muted">Name</span>
          <div className="min-w-0 flex-1 cursor-text text-xs" onClick={() => setEditing(true)}>
            <InlineEdit value={property.name} editing={editing} onEditingChange={setEditing}
              aria-label="Property name" onCommit={onRename} />
          </div>
        </div>
        <div className="flex items-center gap-2 px-3 py-2 border-t border-stroke">
          <span className="w-16 shrink-0 text-xs text-text-muted">Default</span>
          {property.kind === 'text' ? (
            <DefaultText key={property.defaultValue} value={property.defaultValue} onCommit={onDefault} />
          ) : (
            <SegmentedControl className="flex-1" options={[{ value: 'false', label: 'Off' }, { value: 'true', label: 'On' }]}
              value={String(property.defaultValue)} onChange={value => onDefault(value === 'true')} />
          )}
        </div>
      </div>
    </Popover>
  );
};

const DefaultText: FC<{ value: string; onCommit: (value: string) => void }> = ({ value, onCommit }) => {
  const [draft, setDraft] = useState(value);
  const cancel = useRef(false);
  return (
    <Field size="sm" aria-label="Default text" value={draft} onChange={setDraft}
      onFocus={() => { cancel.current = false; }}
      onBlur={() => { if (!cancel.current && draft !== value) onCommit(draft); }}
      onKeyDown={e => {
        if (e.key === 'Escape') {
          cancel.current = true;
          setDraft(value);
        }
        if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur();
      }} />
  );
};

/** The single-selection panel hosts both controls, each in its own section. */
export const PropertyControls = createContext<{ boolean: ReactNode; text: ReactNode } | null>(null);

/** The location is the selected layer in the component file, never the page usage. */
export const ApplyProperty: FC<{
  target: SetTarget;
  location: SourceLocation;
  scan: unknown;
  usage?: SourceLocation | null;
  kind: ComponentProperty['kind'];
}> = ({ target, location, scan, kind, usage }) => {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { projectId, componentPath } = target;
  const load = useCallback(async () => {
    const [source, here] = await Promise.all([
      readProjectedSourceState(projectId, componentPath), currentSourceLocation(location),
    ]);
    if (!source || !here) return null;
    const properties = readComponentProperties(source).filter(p => p.kind === kind);
    const binding = kind === 'boolean' ? readBooleanBinding(source, here) : readTextBinding(source, here);
    return { properties, binding, next: nextPropertyName(source) };
  }, [projectId, componentPath, location, kind]);
  const [loaded, reload] = useLoaded(load, scan);
  const change = usePropertyGesture(target, reload, usage);
  if (!loaded) return null;
  const { properties, binding, next } = loaded;
  const pick = (name: string | null, create = false) => {
    setOpen(false);
    const bind = kind === 'boolean' ? bindBooleanOnComponent : bindTextOnComponent;
    const unbind = kind === 'boolean' ? unbindBooleanOnComponent : unbindTextOnComponent;
    void change(args => name ? bind(args, location, name, create) : unbind(args, location)).then(say);
  };
  return (
    <>
      <Button ref={trigger} title="Apply property" aria-label={binding ?? 'Apply property'} data-testid={`apply-${kind}-property`}
        variant="ghost" size="sm" iconOnly={!binding} className="shrink-0 max-w-24" aria-haspopup="menu"
        aria-expanded={open} onClick={() => setOpen(value => !value)}>
        {binding ? <span className="truncate text-stroke-component">{binding}</span> : <ComponentIcon className="w-4 h-4" />}
      </Button>
      <Menu isOpen={open} triggerRef={trigger} placement="bottom-end" onClose={() => setOpen(false)} width={180}>
        {binding ? <MenuItem label="Detach property" onSelect={() => pick(null)} /> : (
          <>
            {properties.map(p => <MenuItem key={p.name} label={p.name} onSelect={() => pick(p.name)} />)}
            <MenuItem label="New property" onSelect={() => pick(next, true)} />
          </>
        )}
      </Menu>
    </>
  );
};
