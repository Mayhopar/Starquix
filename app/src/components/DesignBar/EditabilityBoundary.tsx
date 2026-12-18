import { createContext, useContext, useId, type ReactNode } from 'react';
import type { Capability, Field, TagCapabilities } from '../../../../preview-template/src/plugins/sq-editable-capabilities.js';
export const EditabilityContext = createContext<TagCapabilities | null>(null);
export function FieldBoundary({ field, children }: { field: Field; children: ReactNode }) {
  const capabilities = useContext(EditabilityContext);
  const capability = capabilities?.fields[field];
  return capability ? <EditabilityBoundary capability={capability}>{children}</EditabilityBoundary> : <>{children}</>;
}
export function EditabilityBoundary({ capability, children }: { capability: Capability; children: ReactNode }) {
  const id = useId();
  return <div>
    <fieldset disabled={!capability.writable} aria-describedby={capability.writable ? undefined : id}
      onClickCapture={capability.writable ? undefined : e => { e.preventDefault(); e.stopPropagation(); }}
      onDropCapture={capability.writable ? undefined : e => { e.preventDefault(); e.stopPropagation(); }}
      onPointerDownCapture={capability.writable ? undefined : e => { e.preventDefault(); e.stopPropagation(); }}
      style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>{children}</fieldset>
    {!capability.writable && <p id={id} role="note" className="px-2 py-1 text-xs text-text-muted">{capability.reason}</p>}
  </div>;
}
