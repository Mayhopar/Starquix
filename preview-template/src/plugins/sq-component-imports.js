/**
 * Conservative literal dependencies for mixed Astro, MDX and JS sources.
 * Consume only the keyword. A false hit (e.g. const x = 'from') can see
 * across to the next quote, but must never hide another import or re-export.
 * Comments and examples can retain a file when the syntax is ambiguous.
 */
export function* astroImportPaths(source) {
  const imports = /\b(?:from|import|require)\b(?=(?:\s|\(|\/\*(?:(?!\*\/)[\s\S])*\*\/|\/\/[^\r\n\u2028\u2029]*(?=[\r\n\u2028\u2029]|$))*(['"`])((?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*)\1)/g;
  for (const [, , raw] of source.matchAll(imports)) {
    const spec = raw.replace(/\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|u\{([\da-fA-F]+)\}|(\r\n|[\r\n\u2028\u2029])|(.))/g,
      (_, hex, unicode, point, newline, char) => newline ? '' : char ?? String.fromCodePoint(parseInt(hex ?? unicode ?? point, 16)))
      .replace(/\.astro[?#][\s\S]*$/i, '.astro');
    if (/\.astro$/i.test(spec)) yield spec;
  }
}
