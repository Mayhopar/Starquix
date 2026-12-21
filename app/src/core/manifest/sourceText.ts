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
