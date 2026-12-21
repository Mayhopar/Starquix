import { isHidden } from '@/core/manifest/parseManifest';

export const PROPERTY_NAME = /^[A-Za-z][A-Za-z0-9]*$/;
// A destructured binding cannot be a reserved word: `const { default } = …` does not parse.
const RESERVED = /^(?:arguments|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|eval|export|extends|false|finally|for|function|if|implements|import|in|instanceof|interface|let|new|null|package|private|protected|public|return|static|super|switch|this|throw|true|try|typeof|var|void|while|with|yield)$/;

/** Placed copies cannot expose hidden props in their settings. */
export function isReservedPropertyName(name: string): boolean {
  return RESERVED.test(name) || isHidden(name);
}
