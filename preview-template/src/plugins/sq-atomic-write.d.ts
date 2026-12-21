// Type surface for sq-atomic-write.js (a user's file replaced via sibling temp + rename).

export const TMP_SUFFIX: string;

export function discardTmp(tmp: string): void;
export function writeFileAtomic(abs: string, data: string, encoding?: BufferEncoding, beforeReplace?: () => void): void;
