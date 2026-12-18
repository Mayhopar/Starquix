export type SourceSpan = { start: number; end: number; tag: string };
export function findFrontmatterFences(lines: string[]): { openIdx: number; closeIdx: number } | null;
export function templateStartOffset(normalized: string): number;
export function expressionOwnership(content: string, span: SourceSpan): null | { whole: boolean };
export function widenToExpression(content: string, span: SourceSpan): SourceSpan;
