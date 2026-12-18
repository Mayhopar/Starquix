export type EditableTag = { start: number; end: number; name: string; contentEnd: number | null; expressions: string[]; component: boolean };
export type AttributeSpan = { name: string; start: number; end: number; valueStart: number | null };
export function openingTagAttributes(tagContent: string): { insertPos: number; endOffset: number; attributes: AttributeSpan[]; spreads: { start: number; end: number }[] };
export function byteToCodeUnitMap(source: string): number[];
export function scanEditableSource(source: string): Promise<{ tags: EditableTag[]; diagnostics: { offset: number; reason: string }[] }>;
