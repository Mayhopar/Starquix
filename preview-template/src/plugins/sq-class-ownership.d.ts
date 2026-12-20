import type { Capability } from './sq-editable-capabilities.js';
export function classCapability(tagContent: string, baseClasses?: string, options?: { shapeOnly?: boolean }): Capability;
export function replaceOrAddClassAttribute(tagContent: string, filePath: string, newClasses: string, baseClasses?: string): string;
export function classTokens(value: string | null | undefined): string[];
export function resolvePartialLiteral(originalLiteral: string, target: string, baseClasses: string | undefined, mayFuse: boolean, what: string): { tokens: string[]; prefix: string };
export function tailSuppliesSeparator(rest: string): boolean;
export function propFallbackClass(tagContent: string, classes: string, recurse?: (tag: string) => string): string | null;
