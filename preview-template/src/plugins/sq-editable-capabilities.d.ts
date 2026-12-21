export type Field = 'classes' | 'text' | 'src' | 'alt' | 'href' | `prop:${string}` | `variable:${string}`;
export type Operation = 'insert' | 'delete' | 'move' | 'duplicate' | 'replace';
export type Span = { start: number; end: number }; // UTF-16, half-open, full source offsets
export type ReasonCode = 'dynamic-expression' | 'missing-baseline' | 'dynamic-token'
  | 'unowned-content' | 'ambiguous-source' | 'parse-error' | 'unsupported-prop'
  | 'loop-structure' | 'variant-content' | 'variant-structure'
  | 'runtime-dependency' | 'invalid-variant-table' | 'stale-source' | 'missing-node';
export type Capability =
  | { writable: true; writer: 'literal' | 'partial-literal' | 'instance-fallback'
      | 'variable' | 'component-prop' | 'variant-classes' | 'structure'; spans: Span[]; grammar: string }
  | { writable: false; code: ReasonCode; reason: string };
export type Diagnostic = { file: string; line: number; column: number;
  field: Field | Operation | 'source'; code: ReasonCode; reason: string };
export type VariantTarget = { componentFile: string; configurationKey: string;
  node: { kind: 'marker'; id: string } | { kind: 'source'; span: Span; tagName: string };
  sourceVersion: string };
export type AnalyzeContext = { file: string; source: string; baseClasses?: string;
  variant?: VariantTarget };
export type TagCapabilities = { fields: Partial<Record<Field, Capability>>;
  operations: Record<Operation, Capability> };
export function analyzeTag(start: number, context: AnalyzeContext): Promise<TagCapabilities>;
export function fieldReason(capability: Capability): string | null;
export function checkEditableFiles(files: readonly { file: string; source: string }[], options?: { parse?: import('./sq-editable-scan.js').EditableParser }): Promise<Diagnostic[]>;

export function unavailableCapabilities(code: ReasonCode, reason: string): TagCapabilities;
