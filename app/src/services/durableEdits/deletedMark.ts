/**
 * The mark of a deleted component something still uses: one comment line in its
 * own frontmatter, with the main component it took off its component page.
 * `sq-project-fs.js` (the scan) reads the same line.
 */
import { splitFrontmatter } from '@/store/seo/astroScan';

export interface DeletedMain { page: string; markup: string }

/** `standalone`: the frontmatter was made for the mark and goes with it. */
const MARK = /^\/\/ @sq-deleted(?: (standalone)(?= |$))?(?: (.*))?$/m;

function findMark(source: string) {
  const fm = splitFrontmatter(source);
  const match = fm && MARK.exec(fm.code);
  return match ? { fm, start: fm.codeStart + match.index, line: match[0], standalone: !!match[1], json: match[2] } : null;
}

/** undefined: not marked. null: marked, there was no main. */
export function readDeletedMark(source: string): DeletedMain | null | undefined {
  const mark = findMark(source);
  if (!mark) return undefined;
  try {
    const main = JSON.parse(mark.json ?? 'null') as Partial<DeletedMain> | null;
    return typeof main?.page === 'string' && typeof main.markup === 'string' ? { page: main.page, markup: main.markup } : null;
  } catch { return null; }
}

/** One line of JSON that cannot end the line or, for readers that look for the next `---`, the frontmatter. */
const oneLine = (main: DeletedMain) => JSON.stringify(main)
  .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029').replace(/---/g, '--\\u002d');

export function withDeletedMark(source: string, main: DeletedMain | null): string {
  const clean = withoutDeletedMark(source);
  const eol = clean.includes('\r\n') ? '\r\n' : '\n';
  const at = splitFrontmatter(clean)?.codeStart;
  const line = `// @sq-deleted${at === undefined ? ' standalone' : ''}${main ? ` ${oneLine(main)}` : ''}${eol}`;
  return at === undefined ? `---${eol}${line}---${eol}${clean}` : clean.slice(0, at) + line + clean.slice(at);
}

export function withoutDeletedMark(source: string): string {
  const mark = findMark(source);
  if (!mark) return source;
  if (mark.standalone && mark.fm.code.trim() === mark.line.trim()) return source.slice(mark.fm.templateStart);
  const rest = source.slice(mark.start + mark.line.length);
  return source.slice(0, mark.start) + rest.replace(/^\r?\n/, '');
}
