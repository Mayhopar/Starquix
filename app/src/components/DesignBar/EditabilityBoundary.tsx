import { createContext, useContext, useId, type ReactNode } from 'react';
import type { Capability, Field, TagCapabilities } from '../../../../preview-template/src/plugins/sq-editable-capabilities.js';
export const EditabilityContext = createContext<TagCapabilities | null>(null);
const OPEN: Capability = { writable: true, writer: 'literal', spans: [], grammar: 'unchecked' };
export function FieldBoundary({ field, children }: { field: Field; children: ReactNode }) {
  const capabilities = useContext(EditabilityContext);
  // One tree whether the answer is there or not: a check that lands must not remount the field the user is in.
  return <EditabilityBoundary capability={capabilities?.fields[field] ?? OPEN}>{children}</EditabilityBoundary>;
}
export function EditabilityBoundary({ capability, children }: { capability: Capability; children: ReactNode }) {
  const id = useId();
  return <div>
    <fieldset disabled={!capability.writable} title={capability.writable ? undefined : capability.reason} aria-describedby={capability.writable ? undefined : id}
      onClickCapture={capability.writable ? undefined : e => { e.preventDefault(); e.stopPropagation(); }}
      onDropCapture={capability.writable ? undefined : e => { e.preventDefault(); e.stopPropagation(); }}
      onPointerDownCapture={capability.writable ? undefined : e => { e.preventDefault(); e.stopPropagation(); }}
      style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>{children}</fieldset>
    {/* The reason is a tooltip and a screen-reader note: a visible caption under every section broke the bar's layout. */}
    {!capability.writable && <p id={id} role="note" className="sr-only">{capability.reason}</p>}
  </div>;
}
