import type { Capability, Field } from './sq-editable-capabilities.js';
export type EditableFixture = {
  id: string; field: Field; file: string; source: string;
  selectedNode: { start: number; tagName: string }; baseline?: string; requestedValue: string;
  expectedCapability: Pick<Extract<Capability, { writable: true }>, 'writable' | 'writer' | 'grammar'> | Extract<Capability, { writable: false }>;
  expectedWrittenSource?: string; expectedRefusal?: string;
  expectedRendered: { classes?: string[]; unchanged?: boolean };
};
export const editableCatalog: EditableFixture[];
export const classRefusalFixtures: EditableFixture[];
export function generateEditableGuide(): string;

export const fieldCatalog: (Omit<EditableFixture, 'requestedValue' | 'expectedRendered'> & { requestedValue: string | number | boolean; expectedRendered: Record<string, unknown> })[];

export type GuideFixture = {
  id: string; source: string; field: import('./sq-editable-capabilities.js').Field | import('./sq-editable-capabilities.js').Operation;
  nodeOffset: number; baseline?: string; value: string; expectedSource: string | null;
  expectedReason?: import('./sq-editable-capabilities.js').ReasonCode;
  expectedRefusal?: string;
  rendered: { selector: string; attribute?: string; value: string }[];
  dependencies?: Record<string, string>;
};
export const editableFixtures: GuideFixture[];
export function renderEditableGuide(): string;
