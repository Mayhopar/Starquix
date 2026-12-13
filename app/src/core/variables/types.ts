// app/src/core/variables/types.ts

export interface VariableMode {
  id: string;
  name: string;
  isDefault: boolean;
}

export type VariableValue =
  | { type: 'color'; hex: string; opacity: number }
  | { type: 'number'; value: number; unit: string }
  | { type: 'string'; value: string }
  | TextStyleValue;

/** A text style's CSS values ('' = not set). Emitted as the class `ts-<name>`. */
export interface TextStyleProps {
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  letterSpacing: string;
}

export type TextStyleValue = { type: 'text' } & TextStyleProps;

export const VARIABLE_TYPES = ['color', 'number', 'string', 'text'] as const;
export type VariableType = (typeof VARIABLE_TYPES)[number];

export const EMPTY_TEXT_STYLE: Readonly<TextStyleValue> = { type: 'text', fontFamily: '', fontSize: '', fontWeight: '', lineHeight: '', letterSpacing: '' };

export interface DesignVariable {
  id: string;
  name: string;                              // stored WITHOUT "--" prefix (text styles: without "ts-")
  type: VariableType;
  values: Record<string, VariableValue>;     // keyed by mode ID
}

/** Text styles are classes, not custom properties: `ts-` is no Tailwind or class-model prefix. */
export const TEXT_STYLE_PREFIX = 'ts-';

/** CSS property per text style field, in emit order. */
export const TEXT_STYLE_CSS: Record<keyof TextStyleProps, string> = {
  fontFamily: 'font-family',
  fontSize: 'font-size',
  fontWeight: 'font-weight',
  lineHeight: 'line-height',
  letterSpacing: 'letter-spacing',
};
export const TEXT_STYLE_FIELDS = Object.keys(TEXT_STYLE_CSS) as (keyof TextStyleProps)[];

/** How CSS names a variable: `--name`, or the class `ts-name` for a text style. */
export const variablePrefix = (type?: VariableType): string => (type === 'text' ? TEXT_STYLE_PREFIX : '--');
export const variableRef = ({ name, type }: { name: string; type?: VariableType }): string => variablePrefix(type) + name;

export function defaultValueForType(type: VariableType): VariableValue {
  switch (type) {
    case 'color': return { type: 'color', hex: '#000000', opacity: 100 };
    case 'number': return { type: 'number', value: 0, unit: 'px' };
    case 'string': return { type: 'string', value: '' };
    case 'text': return { type: 'text', fontFamily: '', fontSize: '16px', fontWeight: '400', lineHeight: '1.5', letterSpacing: '' };
  }
}

export interface VariableCollection {
  id: string;
  name: string;
  modes: VariableMode[];
  variables: DesignVariable[];
}

/** Default empty collection for new projects */
export function createDefaultCollection(): VariableCollection {
  const lightId = crypto.randomUUID();
  const darkId = crypto.randomUUID();
  return {
    id: crypto.randomUUID(),
    name: 'Variables',
    modes: [
      { id: lightId, name: 'Light', isDefault: true },
      { id: darkId, name: 'Dark', isDefault: false },
    ],
    variables: [],
  };
}
