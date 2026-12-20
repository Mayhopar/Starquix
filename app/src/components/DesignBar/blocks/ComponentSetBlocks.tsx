/**
 * A component set's variant properties, as Figma shows them (plan
 * docs/plans/2026-12-20-variant-properties-and-drag.md, 3.5 to 3.7): "Properties"
 * on the selected set, "Edit variant property" from one of its rows, and
 * "Current variant" on a selected variant. The set's file is read after every
 * scan and after every change. Each change is one model gesture, so one undo step.
 */
import { useCallback, useEffect, useRef, useState, type FC, type RefObject } from 'react';
import toast from 'react-hot-toast';
import { Button, Field, FieldChevron, InlineEdit, Menu, MenuItem, Popover, Row } from '@/components/ui';
import { CloseIcon, InstanceIcon, MinusIcon, PencilIcon, PlusIcon } from '@/assets/icons';
import { useUndoContext } from '@/context/UndoContext';
import type { SourceLocation } from '@/bridge/types';
import { readOpeningTag } from '@/vite-plugin/ast-updater';
import { readProjectedSourceState } from '@/services/durableEdits/projectedSource';
import { currentSourceLocation } from '@/utils/acceptedSource';
import {
  addPropertyOnSet, readSetProperties, readUsageValues, removePropertyOnSet, renamePropertyOnSet, renamePropertyValueOnSet,
  setVariantValueOnComponentPage, variantCollisions, type SetGestureArgs, type SetProperty,
} from '@/services/durableEdits/componentSetProperties';

/** The set a block edits: its project, the project folder and the component file. */
type SetTarget = Omit<SetGestureArgs, 'snapshot'>;
type Outcome = { ok: true } | { ok: false; reason: string };
const NOTE = 'px-2 py-1 text-2xs text-text-secondary';
/** A model refusal, in its own words. */
const say = (reason: string | null) => { if (reason) toast.error(reason); };

/** `load` after every `scan` and on `reload()`. A newer read retires older ones. */
function useLoaded<T>(load: () => Promise<T | null>, scan: unknown): [T | null, () => Promise<void>] {
  const [value, setValue] = useState<T | null>(null);
  const ticket = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++ticket.current;
    const next = await load().catch(() => null);
    if (mine === ticket.current) setValue(next);
  }, [load]);
  useEffect(() => {
    void reload();
    return () => { ticket.current++; };
  }, [reload, scan]);
  return [value, reload];
}

/** One change to the set: a snapshot, the model gesture, a fresh read. Resolves to the model's refusal, or null. */
function useSetGesture(target: SetTarget, reload: () => Promise<void>) {
  const { takeSnapshot, claimSnapshot } = useUndoContext();
  const busy = useRef(false);
  return async (run: (args: SetGestureArgs) => Promise<Outcome>): Promise<string | null> => {
    if (busy.current) return null;
    busy.current = true;
    try {
      takeSnapshot();
      const outcome = await run({ ...target, snapshot: claimSnapshot() });
      await reload();
      return outcome.ok ? null : outcome.reason;
    } finally {
      busy.current = false;
    }
  };
}

const nextPropertyName = (source: string) => {
  let n = 1;
  while (new RegExp(`\\bProperty${n}\\b`).test(source)) n++;
  return `Property${n}`;
};

/** 3.5: the selected set's properties, one row each. "+" adds one, a row opens its editor, "−" removes it. */
export const PropertiesBlock: FC<{ target: SetTarget; scan: unknown }> = ({ target, scan }) => {
  const { projectId, componentPath } = target;
  const load = useCallback(async () => {
    const source = await readProjectedSourceState(projectId, componentPath);
    return source ? { source, properties: readSetProperties(source), collisions: variantCollisions(source) } : null;
  }, [projectId, componentPath]);
  const [loaded, reload] = useLoaded(load, scan);
  const change = useSetGesture(target, reload);
  const [editing, setEditing] = useState<string | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  if (!loaded || loaded.properties.length === 0) return null;
  const { source, properties, collisions } = loaded;
  const open = properties.find(p => p.name === editing);

  // As in Figma, a new property opens its editor so it can be named.
  const add = async () => {
    const name = nextPropertyName(source);
    const reason = await change(args => addPropertyOnSet(args, name, 'Default'));
    say(reason);
    if (!reason) setEditing(name);
  };
  const remove = async (name: string) => {
    const reason = await change(args => removePropertyOnSet(args, name));
    say(reason);
    if (!reason) setEditing(null);
  };
  const rename = async (from: string, to: string) => {
    const reason = await change(args => renamePropertyOnSet(args, from, to));
    if (!reason) setEditing(to.trim());
    return reason;
  };

  return (
    <div data-testid="set-properties" className="pb-2 border-b border-stroke">
      <Row title="Properties" hover={false} className="pl-1 pr-0" right={
        <Button variant="ghost" size="md" iconOnly title="Add property" aria-label="Add property" onClick={() => void add()}>
          <PlusIcon className="w-4 h-4" />
        </Button>
      } />
      {properties.map(p => (
        <Row key={p.name} ref={p.name === editing ? anchor : undefined} size="sm" selected={p.name === editing}
          left={[{ type: 'icon', icon: <InstanceIcon /> }]}
          title={<>{p.name}<span className="text-text-secondary"> · {p.values.join(', ')}</span></>}
          onClick={() => setEditing(p.name)}
          right={[
            { type: 'custom', unboxed: true, showOnHover: true, node: (
              <Button variant="ghost" size="sm" iconOnly title="Edit property" aria-label={`Edit ${p.name}`}>
                <PencilIcon className="w-4 h-4" />
              </Button>
            ) },
            { type: 'custom', unboxed: true, showOnHover: true, node: (
              <Button variant="ghost" size="sm" iconOnly title="Remove property" aria-label={`Remove ${p.name}`}
                onClick={(e) => { e.stopPropagation(); void remove(p.name); }}>
                <MinusIcon className="w-4 h-4" />
              </Button>
            ) },
          ]} />
      ))}
      {collisions.length > 0 && (
        <div className={NOTE}>Some variants have the same values: {collisions.map(group => group[0].name).join('; ')}. Change one of each to tell them apart.</div>
      )}
      {open && (
        <EditPropertyPopover key={open.name} property={open} anchor={anchor} onClose={() => setEditing(null)}
          onRename={to => rename(open.name, to)}
          onRenameValue={(from, to) => change(args => renamePropertyValueOnSet(args, open.name, from, to))}
          onRemove={() => void remove(open.name)} />
      )}
    </div>
  );
};

/** 3.6: rename the property and each of its values in place, or remove it. */
const EditPropertyPopover: FC<{
  property: SetProperty;
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  onRename: (to: string) => Promise<string | null>;
  onRenameValue: (from: string, to: string) => Promise<string | null>;
  onRemove: () => void;
}> = ({ property, anchor, onClose, onRename, onRenameValue, onRemove }) => (
  <Popover isOpen onClose={onClose} triggerRef={anchor} placement="bottom-start" width={240}>
    <div data-testid="edit-variant-property">
      <Row title="Edit variant property" hover={false} size="sm" className="pl-3 pr-1" right={
        <Button variant="ghost" size="sm" iconOnly aria-label="Close" onClick={onClose}><CloseIcon className="w-4 h-4" /></Button>
      } />
      <div className="flex items-center gap-2 px-3 py-2 border-t border-stroke">
        <span className="w-16 shrink-0 text-xs text-text-muted">Name</span>
        <CommitField value={property.name} label="Property name" onCommit={onRename} />
      </div>
      <div className="flex flex-col gap-1 px-3 py-2 border-t border-stroke">
        <span className="text-xs text-text-muted">Values</span>
        {property.values.map(v => <CommitField key={v} value={v} label={`Value ${v}`} onCommit={to => onRenameValue(v, to)} />)}
      </div>
      <div className="px-2 py-1 border-t border-stroke">
        <Button variant="ghost" size="sm" label="Remove property" onClick={onRemove} />
      </div>
    </div>
  </Popover>
);

/** A text field that commits on Enter or blur when its text changed. The model's refusal shows under it. */
const CommitField: FC<{ value: string; label: string; onCommit: (next: string) => Promise<string | null> }> = ({ value, label, onCommit }) => {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const typed = useRef(value); // blur reads this: an Escape just before it wins over the last render
  const type = (next: string) => { typed.current = next; setDraft(next); setError(null); };
  const commit = async () => {
    if (typed.current !== value) setError(await onCommit(typed.current));
  };
  return (
    <Field size="sm" aria-label={label} value={draft} onChange={type} error={error ?? undefined}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') type(value);
      }} />
  );
};

/** 3.7: one value of the selected variant. Pick one of the property's values, or type a new one (Enter or blur). */
const ValuePicker: FC<{ property: SetProperty; value: string; onPick: (value: string) => void }> = ({ property, value, onPick }) => {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const pick = (next: string) => {
    setOpen(false);
    setDraft(null);
    if (next.trim() && next.trim() !== value) onPick(next.trim());
  };
  return (
    <div ref={box} className="flex-1 min-w-0" onClick={() => setOpen(true)}>
      <Field size="sm" aria-label={property.name} value={draft ?? value} trailing={<FieldChevron />} onChange={setDraft}
        onBlur={() => { if (draft !== null) pick(draft); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { setDraft(null); setOpen(false); }
        }} />
      <Menu isOpen={open} onClose={() => setOpen(false)} triggerRef={box} width="trigger">
        {/* The field keeps focus while a value is clicked, so its blur does not commit half-typed text first. */}
        <div onMouseDown={(e) => e.preventDefault()}>
          {property.values.map(v => <MenuItem key={v} label={v} selected={v === value} onSelect={() => pick(v)} />)}
        </div>
      </Menu>
    </div>
  );
};

/** 3.7: the selected variant's value per property. A pick changes this variant only; a click on a name renames the property. */
export const CurrentVariantBlock: FC<{ target: SetTarget; pageFile: string; usage: SourceLocation; scan: unknown }> = ({ target, pageFile, usage, scan }) => {
  const { projectId, componentPath } = target;
  const load = useCallback(async () => {
    const [component, page, here] = await Promise.all([
      readProjectedSourceState(projectId, componentPath), readProjectedSourceState(projectId, pageFile), currentSourceLocation(usage)]);
    if (!component || !page || !here) return null;
    const properties = readSetProperties(component);
    const values = readUsageValues(readOpeningTag(page, here), properties);
    // Decision 5: a variant that holds the same values as another is marked until one changes.
    const collides = !!values && variantCollisions(component).some(group => properties.every(p => group[0].values[p.name] === values[p.name]));
    return { properties, values, collides };
  }, [projectId, componentPath, pageFile, usage.file, usage.line, usage.column]); // eslint-disable-line react-hooks/exhaustive-deps -- the location by value
  const [loaded, reload] = useLoaded(load, scan);
  const change = useSetGesture(target, reload);
  const [renaming, setRenaming] = useState<string | null>(null);
  if (!loaded || loaded.properties.length === 0) return null;
  const { properties, values, collides } = loaded;

  return (
    <div data-testid="current-variant" className="pb-2 border-b border-stroke">
      <Row title="Current variant" hover={false} className="pl-1 pr-0" />
      {values ? properties.map(p => (
        <div key={p.name} className="flex items-center gap-2 px-2 py-1">
          <div className="w-20 shrink-0 text-xs text-text-muted cursor-text" onClick={() => setRenaming(p.name)}>
            <InlineEdit value={p.name} editing={renaming === p.name} aria-label={`Rename ${p.name}`}
              onEditingChange={on => setRenaming(on ? p.name : null)}
              onCommit={to => void change(args => renamePropertyOnSet(args, p.name, to)).then(say)} />
          </div>
          <ValuePicker key={values[p.name]} property={p} value={values[p.name]}
            onPick={v => void change(args => setVariantValueOnComponentPage({ ...args, pageFile, usage }, p.name, v)).then(say)} />
        </div>
      )) : <div className={NOTE}>This variant gets its values from code. Change it in the Source tab</div>}
      {collides && <div className={NOTE}>Another variant has these same values. Change one of them to tell the two apart.</div>}
    </div>
  );
};
