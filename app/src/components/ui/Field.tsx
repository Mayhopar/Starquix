/**
 * Field - THE input. Text/number/date inputs, textareas and selects, one API.
 *
 * Slots: `label`/`icon` (leading, legacy) or `leftSlot`; `unit`/`suffix`
 * (trailing text) or `trailing`/`rightSlot`. `error` renders an error border +
 * message line; `mono` renders monospace value text.
 *
 * Presets: SearchField, UnitField, InlineEdit (see their files).
 *
 * @example
 * <Field label="W" value={width} onChange={setWidth} />
 * <Field as="select" label="Font" value={font} onChange={setFont} options={FONTS} />
 * <Field value={slug} onChange={setSlug} error="Already taken" mono />
 */
import React, { forwardRef, useCallback, useContext, useRef } from 'react';
import { GestureHostContext, useValueGesture } from './valueGesture';
import { InputContainer, type InputSize } from './InputContainer';
import { ChevronDownIcon } from '@/assets/icons';
import { cx } from './cx';
import { Skeleton } from './Skeleton';

/** THE dropdown chevron: a select Field's, and any field-looking trigger's (the font and colour pickers). */
export const FieldChevron = () => <ChevronDownIcon className="w-4 h-4 shrink-0 text-text-secondary" />;
/** A Button that looks like a select Field: the Field's 1px edge (a real border, not the outline's inset ring) and its
 *  4px trailing gap, so a `<FieldChevron />` as the Button's last child sits exactly where a select Field's does. */
export const fieldTrigger = 'h-7 py-0 pr-1 font-normal bg-input-fill inset-ring-0 border border-input-stroke hover:bg-input-fill hover:border-input-stroke-hover';

/** THE unit on a field's right ("px", "rem", "%"): dim text that opens its list, like Photoshop's; on hover a chip
 *  (bg-btn-secondary-fill-hover: bg-bg-hover vanishes on the field fill), no chevron of its own: a field has one. Changing it keeps the
 *  number. The current unit is always listed, even when the field doesn't offer it (a site's `w-[10em]`). */
export const UnitSelect: React.FC<{
  value: string;
  units: readonly string[];
  onChange: (unit: string) => void;
  'aria-label': string;
  disabled?: boolean;
}> = ({ value, units, onChange, disabled, 'aria-label': ariaLabel }) => (
  <select aria-label={ariaLabel} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
    className="shrink-0 min-w-4 h-4 px-0.5 last:mr-1 rounded-sm text-3xs text-text-secondary hover:text-text hover:bg-btn-secondary-fill-hover transition-colors bg-transparent outline-none cursor-pointer appearance-none text-center">
    {(units.includes(value) ? units : [...units, value]).map(u => <option key={u} value={u}>{u}</option>)}
  </select>
);

const SKELETON_BOX: Record<InputSize, string> = { sm: 'h-6', md: 'h-7', lg: 'h-8' }; // InputContainer's heights

export type { InputSize };

export interface SelectOption {
  value: string;
  label: string;
}

interface FieldBaseProps {
  value: string | number;
  onChange: (value: string) => void;
  /** Leading text label (16×16 slot; word labels should also pass aria-label) */
  label?: string;
  'aria-label'?: string;
  /** Leading icon (takes precedence over label) */
  icon?: React.ReactNode;
  /** Alias for icon/label slot */
  leftSlot?: React.ReactNode;
  /** Trailing unit string (e.g. "px", "%") — input mode only */
  unit?: string;
  /** The units the user can pick: `unit` becomes a UnitSelect (pass `onUnitChange`). Mixed shows none: no one unit. */
  units?: readonly string[];
  onUnitChange?: (unit: string) => void;
  /** Trailing element (e.g. a button) */
  trailing?: React.ReactNode;
  /** Alias for trailing */
  rightSlot?: React.ReactNode;
  /** Alias for unit */
  suffix?: string;
  /** Leading text inside the input line (e.g. "https://") */
  prefix?: string;
  /** Error state; a string also renders as a message under the field */
  error?: boolean | string;
  /** Monospace value text */
  mono?: boolean;
  /** Caption line under the field */
  caption?: string;
  /** The loading state: the field's own box as a pulsing shape (no input) — see Row `skeleton` */
  skeleton?: boolean;
  /** Several elements selected and their values differ: show "Mixed", never a value
   *  (input = empty + placeholder; select = an unpickable "Mixed" option). */
  mixed?: boolean;
  size?: InputSize;
  containerClassName?: string;
  disabled?: boolean;
  className?: string;
}

interface FieldInputProps extends FieldBaseProps {
  as?: 'input';
  type?: 'text' | 'number' | 'date' | 'password';
  /** Opt a TEXT field into the value gesture kit (margin: it must stay text so typing "auto" works). */
  gesture?: boolean;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  onFocus?: (e: React.FocusEvent<HTMLInputElement>) => void;
  title?: string;
  /** Selectable, not editable: a value the user reads or copies (an address, a repository). */
  readOnly?: boolean;
  /** A read-only field that opens something (its menu) on click gets a pointer. */
  onClick?: (e: React.MouseEvent<HTMLInputElement>) => void;
  /** Defaults to 'new-password' for type="password": a token field must never get the browser's saved password. */
  autoComplete?: string;
}

interface FieldSelectProps extends FieldBaseProps {
  as: 'select';
  options: SelectOption[];
  placeholder?: string;
  showChevron?: boolean;
}

interface FieldTextareaProps extends FieldBaseProps {
  as: 'textarea';
  rows?: number;
  placeholder?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLTextAreaElement>) => void;
  onFocus?: (e: React.FocusEvent<HTMLTextAreaElement>) => void;
}
export type FieldProps = FieldInputProps | FieldSelectProps | FieldTextareaProps;

/** The one ↑/↓ stepping rule for value inputs: ±1, Shift ±10, clamped to min/max. Null (key left alone) when the key
 *  is not an arrow or there is no number to step from. */
export function arrowStep(e: React.KeyboardEvent, current: number, min?: number, max?: number): number | null {
  if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !Number.isFinite(current)) return null;
  e.preventDefault();
  const next = Math.round((current + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1)) * 1e6) / 1e6; // 1.1 - 1 = 0.1, not 0.10000000000000009
  return Math.min(max ?? Infinity, Math.max(min ?? -Infinity, next));
}

const baseFieldStyles = 'flex-1 h-full px-2 bg-transparent text-text outline-none min-w-0';

export const Field = forwardRef<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, FieldProps>(
  (props, ref) => {
    const {
      value,
      onChange,
      label,
      icon,
      leftSlot,
      rightSlot,
      suffix,
      prefix,
      error,
      mono,
      caption,
      size = 'md',
      containerClassName = '',
      disabled,
      className,
    } = props;

    // Mixed shows no value: typing or picking sets one for every selected element.
    const shown = props.mixed ? '' : value;

    const handleChange = useCallback(
      (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        onChange(e.target.value);
      },
      [onChange],
    );

    const inputProps = props.as === 'select' || props.as === 'textarea' ? null : props;
    const numericMin = inputProps?.min;
    const numericMax = inputProps?.max;

    // Value gesture kit (instant-edit P2): a number field under a GestureHost types into a draft that commits once (settle,
    // Enter, Tab, blur), steps by preview ticks that commit once, and aborts on Esc. No host / custom onKeyDown = per-event
    // commit exactly as before.
    const gestureHost = useContext(GestureHostContext);
    const gestureOn = !!gestureHost && (inputProps?.type === 'number' || inputProps?.gesture === true) && !inputProps.onKeyDown;
    const gesture = useValueGesture({
      value: String(shown ?? ''), onChange: onChange as (text: string) => void, host: gestureHost, enabled: gestureOn,
      min: numericMin, max: numericMax,
    });

    // Universal numeric-input stepping: ↑/↓ = ±1, Shift+↑/↓ = ±10.
    // A caller's own `onKeyDown` runs first; it keeps an arrow key only by calling preventDefault.
    // The value of the last handled arrow press. Key events can arrive faster than React re-renders (key repeat
    // at 30/s while the editor is busy), so stepping from the RENDERED value repeated the same number and lost
    // increments. Dropped when the rendered value catches up to it, and on blur.
    const running = useRef<number | null>(null);
    const rendered = typeof value === 'number' ? value : parseFloat(String(value));
    if (running.current !== null && (props.mixed || rendered === running.current)) running.current = null; // Mixed shows no number to step from
    const handleNumericKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        const next = arrowStep(e, running.current ?? (typeof shown === 'number' ? shown : parseFloat(String(shown))), numericMin, numericMax);
        if (next === null) return;
        running.current = next;
        onChange(String(next));
      },
      [shown, numericMin, numericMax, onChange],
    );

    if (props.skeleton) return <Skeleton className={cx('w-full min-w-0 rounded-inner', SKELETON_BOX[size], containerClassName || className)} />;

    const leading = leftSlot ?? icon ?? label;

    let trailing: React.ReactNode = props.trailing ?? rightSlot;
    // A select's chevron lies OVER the select (pointer-events none), which spans the whole box: a click anywhere in the field
    // opens it (owner 2026-11-29: the chevron area beside it did nothing). Its padding keeps the text clear of the chevron.
    const chevron = props.as === 'select' && (props.showChevron ?? true) && !trailing;
    const unitText = props.as !== 'select' && props.as !== 'textarea' ? props.unit ?? suffix : undefined;
    const unitSelect = props.units && props.onUnitChange && unitText != null && !props.mixed && (
      <UnitSelect value={unitText} units={props.units} onChange={props.onUnitChange} disabled={disabled}
        aria-label={`${props['aria-label'] ?? label ?? ''} unit`.trim()} />
    );
    if (unitText && !props.units && !trailing) trailing = unitText;

    const opensOnClick = props.as === 'select' || (!!inputProps?.readOnly && !!inputProps.onClick);
    const lg = size === 'lg';
    // A window's field (lg) shows its value in the dimmed main text, like rows — ink while hovered or focused (owner 2026-11-30)
    const valueClasses = cx(baseFieldStyles, lg ? 'text-sm text-text-muted transition-colors group-hover/field:text-text group-focus-within/field:text-text' : 'text-xs',
      mono && 'font-mono');

    const field = (
      <InputContainer
        leading={leading}
        trailing={trailing}
        trailingInteractive={props.as !== 'select'}
        size={size}
        disabled={disabled}
        error={!!error}
        className={cx(props.as === 'textarea' && 'h-auto', chevron && 'relative', opensOnClick ? 'cursor-pointer' : 'cursor-text', containerClassName || className)}
      >
        {prefix && <span className="text-xs text-text-secondary shrink-0 pl-2 -mr-2">{prefix}</span>}
        {props.as === 'textarea' ? (
          <textarea ref={ref as React.Ref<HTMLTextAreaElement>} value={shown} rows={props.rows ?? 4}
            aria-label={props['aria-label']} placeholder={props.mixed ? 'Mixed' : props.placeholder} disabled={disabled}
            onChange={handleChange} onKeyDown={props.onKeyDown} onBlur={props.onBlur} onFocus={props.onFocus}
            className={cx(valueClasses, 'py-2 resize-y min-h-20')} />
        ) : props.as === 'select' ? (<>
          <select
            ref={ref as React.Ref<HTMLSelectElement>}
            value={shown}
            onChange={handleChange}
            disabled={disabled}
            aria-label={props['aria-label']}
            className={cx(valueClasses, 'cursor-pointer appearance-none', chevron && (lg ? 'pr-9' : 'pr-7'))}
          >
            {/* Mixed: shown but never pickable — the placeholder option is a real value ("clear") */}
            {props.mixed
              ? <option value="" disabled hidden>Mixed</option>
              : props.placeholder && <option value="">{props.placeholder}</option>}
            {props.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {chevron && (
            <span aria-hidden className={cx('pointer-events-none absolute right-1 inset-y-0 flex items-center justify-center text-text-secondary', lg ? 'min-w-6' : 'w-4')}>
              <FieldChevron />
            </span>
          )}
        </>) : (
          <input
            ref={ref as React.Ref<HTMLInputElement>}
            type={props.type || 'text'}
            value={gestureOn ? gesture.text : shown}
            onChange={gestureOn ? (e) => gesture.onText(e.target.value) : handleChange}
            onCompositionStart={gestureOn ? gesture.onCompositionStart : undefined}
            onCompositionEnd={gestureOn ? gesture.onCompositionEnd : undefined}
            onKeyDown={props.type === 'number' || gestureOn
              ? (e) => { props.onKeyDown?.(e); if (!e.defaultPrevented) (gestureOn ? gesture.onKeyDown : handleNumericKeyDown)(e); }
              : props.onKeyDown}
            onBlur={(e) => { running.current = null; if (gestureOn) gesture.onBlur(); props.onBlur?.(e); }}
            onFocus={props.onFocus}
            title={props.title}
            readOnly={props.readOnly}
            onClick={props.onClick}
            aria-label={props['aria-label']}
            disabled={disabled}
            placeholder={props.mixed ? 'Mixed' : props.placeholder}
            min={props.min}
            max={props.max}
            step={props.step}
            autoComplete={props.autoComplete ?? (props.type === 'password' ? 'new-password' : undefined)}
            className={cx(valueClasses, 'placeholder:text-text-secondary', props.readOnly && 'text-ellipsis', props.readOnly && props.onClick && 'cursor-pointer')}
          />
        )}
        {unitSelect}
      </InputContainer>
    );

    if (typeof error === 'string' || caption) {
      return (
        <div className="min-w-0">
          {field}
          {typeof error === 'string' ? (
            <div className={cx(lg ? 'text-xs mt-1' : 'text-2xs mt-0.5', 'text-error truncate')}>{error}</div>
          ) : (
            caption && <div className={cx(lg ? 'text-xs mt-1' : 'text-2xs mt-0.5', 'text-text-secondary truncate')}>{caption}</div>
          )}
        </div>
      );
    }
    return field;
  },
);

Field.displayName = 'Field';

export default Field;
