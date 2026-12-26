/** A JS identifier, as the source of a pattern. */
export const IDENTIFIER = '[A-Za-z_$][\\w$]*';
/** An identifier that is not a member (`a.b`), spreads included (`...rest`). */
const READ = new RegExp(`(?<![\\w$])(?<!(?<!\\.\\.)\\.)${IDENTIFIER}`, 'g');
const ASTRO_PROPS = new RegExp(`\\bAstro\\s*\\.\\s*props\\b(?:\\s*\\??\\.\\s*(${IDENTIFIER}))?`, 'g');

/** The identifiers a code fragment reads: no strings, members, object keys or type casts. */
export function identifiersRead(code: string): string[] {
  const masked = maskSourceText(code, true);
  return [...masked.matchAll(READ)].filter(m => {
    const before = masked.slice(0, m.index).trimEnd();
    const after = masked.slice(m.index + m[0].length).trimStart();
    return !(/[{,]$/.test(before) && after.startsWith(':')) && !/\b(?:as|satisfies)$/.test(before);
  }).map(m => m[0]);
}

/** What a code fragment reads as `Astro.props.name`; `all`: the whole `Astro.props`. */
export function astroPropsRead(code: string): { names: string[]; all: boolean } {
  const reads = [...maskSourceText(code, true).matchAll(ASTRO_PROPS)].map(m => m[1] as string | undefined);
  return { names: reads.filter(name => name !== undefined), all: reads.includes(undefined) };
}

/** Mask non-code text without moving source offsets. Template substitutions remain code. */
export function maskSourceText(source: string, strings = false): string {
  const out = source.split('');
  let pos = 0;
  const mask = (start: number, end: number) => {
    for (let i = start; i < end; i++) if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
  };
  const quoted = (quote: string) => {
    const start = pos++;
    while (pos < source.length) {
      if (source[pos] === '\\') pos += 2;
      else if (source[pos++] === quote) break;
    }
    if (strings) mask(start, pos);
  };
  const template = () => {
    let start = pos++;
    while (pos < source.length) {
      if (source[pos] === '\\') pos += 2;
      else if (source[pos] === '`') {
        pos++;
        if (strings) mask(start, pos);
        return;
      } else if (source.startsWith('${', pos)) {
        pos += 2;
        if (strings) mask(start, pos);
        code(true);
        start = pos;
      } else pos++;
    }
    if (strings) mask(start, pos);
  };
  const code = (nested = false) => {
    while (pos < source.length) {
      if (source.startsWith('//', pos) || source.startsWith('/*', pos) || source.startsWith('<!--', pos)) {
        const start = pos;
        const html = source.startsWith('<!--', pos);
        const line = source.startsWith('//', pos);
        const end = source.indexOf(line ? '\n' : html ? '-->' : '*/', pos + 2);
        pos = end < 0 ? source.length : end + (line ? 0 : html ? 3 : 2);
        mask(start, pos);
      } else if (source[pos] === '"' || source[pos] === "'") quoted(source[pos]);
      else if (source[pos] === '`') template();
      else if (source[pos] === '{') { pos++; code(true); }
      else if (source[pos] === '}' && nested) { pos++; return; }
      else pos++;
    }
  };
  code();
  return out.join('');
}
