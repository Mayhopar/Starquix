// app/src/components/VariablesEditor/constants.ts

import type { VariableType } from '@/core/variables/types';

export { defaultValueForType, VARIABLE_TYPES } from '@/core/variables/types';
export type { VariableType };

export const TYPE_ICONS: Record<VariableType, string> = {
  color: '\u25D0',  // ◐
  number: '#',
  string: 'Aa',
  text: 'Ag',
};

export const TYPE_LABELS: Record<VariableType, string> = {
  color: 'Color',
  number: 'Number',
  string: 'String',
  text: 'Text style',
};

// ── Shared class constants ─────────────────────────────────────────────

export const CELL_CLASS = 'border-b border-r border-stroke/40';

export const HEADER_CELL_CLASS = `${CELL_CLASS} px-3 py-1 text-left text-xs font-semibold text-text-muted`;

// ── Helpers ────────────────────────────────────────────────────────────

export function arrowKeyDelta(e: React.KeyboardEvent): number {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return 0;
  const step = e.shiftKey ? 8 : 1;
  return e.key === 'ArrowUp' ? step : -step;
}
