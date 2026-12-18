export type EditableParser = (source: string, options: { position: boolean }) => Promise<{ ast: any; diagnostics?: any[] }>;
export type EditableTag = { start: number; end: number; name: string; contentEnd: number | null; expressions: string[]; component: boolean };
export type AttributeSpan = { name: string; start: number; end: number; valueStart: number | null };
export function openingTagAttributes(tagContent: string): { insertPos: number; endOffset: number; attributes: AttributeSpan[]; spreads: { start: number; end: number }[] };
export function byteToCodeUnitMap(source: string): number[];
export function scanEditableSource(source: string, parser?: EditableParser): Promise<{ tags: EditableTag[]; outputs: { start: number; expression: string }[]; diagnostics: { offset: number; reason: string }[] }>;
