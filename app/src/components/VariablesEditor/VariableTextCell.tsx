// app/src/components/VariablesEditor/VariableTextCell.tsx

import { memo, useRef, useState } from 'react';
import { Button, Field, Popover, Row } from '@/components/ui';
import type { TextStyleProps, TextStyleValue, VariableValue } from '@/core/variables/types';
import { firstFamilyName } from '@/components/DesignBar/blocks/fontFamilyClass';

const FIELDS: { key: keyof TextStyleProps; label: string; placeholder: string }[] = [
  { key: 'fontFamily', label: 'Font', placeholder: "'Inter', sans-serif" },
  { key: 'fontSize', label: 'Size', placeholder: '16px' },
  { key: 'fontWeight', label: 'Weight', placeholder: '400' },
  { key: 'lineHeight', label: 'Line height', placeholder: '1.5' },
  { key: 'letterSpacing', label: 'Letter spacing', placeholder: '0' },
];

/** "Inter 48px/1.1 700" — the style at a glance. */
export function textStyleSummary(v: TextStyleValue): string {
  const family = firstFamilyName(v.fontFamily);
  const size = v.fontSize && v.lineHeight ? `${v.fontSize}/${v.lineHeight}` : v.fontSize || v.lineHeight;
  return [family, size, v.fontWeight].filter(Boolean).join(' ') || 'Empty';
}

/** The five CSS values of a text style; any may be a var(--…). */
export function TextStyleFields({ value, onChange }: { value: TextStyleValue; onChange: (value: VariableValue) => void }) {
  return (
    <div className="py-1">
      {FIELDS.map(({ key, label, placeholder }) => (
        <Row key={key} title={label} size="sm" className="px-2" hover={false}
          right={[{ type: 'custom', unboxed: true, node: <div className="w-36">
            <Field value={value[key]} placeholder={placeholder} aria-label={label}
              onChange={v => onChange({ ...value, [key]: v })} />
          </div> }]} />
      ))}
    </div>
  );
}

export const VariableTextCell = memo(function VariableTextCell({ value, onChange }: { value: TextStyleValue; onChange: (value: VariableValue) => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button ref={ref} variant="ghost" size="sm" onClick={() => setIsOpen(!isOpen)}
        className="w-full justify-start px-1 font-normal text-text" label={textStyleSummary(value)} />
      <Popover isOpen={isOpen} onClose={() => setIsOpen(false)} triggerRef={ref} placement="bottom-start" width={260}>
        <TextStyleFields value={value} onChange={onChange} />
      </Popover>
    </>
  );
});
