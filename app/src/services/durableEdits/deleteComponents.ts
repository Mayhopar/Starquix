/**
 * Delete a component without breaking a page (2026-12-26 design, part 1).
 *
 * A component something still uses keeps its file and gets the mark of
 * `deletedMark.ts`; one nothing uses any more goes. Its main leaves the
 * component page, and the mark remembers it for Restore, which takes the mark
 * off and puts the main back. The plans are pure; `deleteComponents` and
 * `restoreComponent` accept them as one step, `deleteTakenMains` adds a delete
 * to one on the canvas, `cleanUpDeletedComponents` removes what is unused by now.
 */
import type { SourceLocation } from '@/bridge/types';
import type { MutationSnapshot } from '@/store/documentMutation';
import { decodeFolderManifest, type FolderManifest } from '@/store/folderManifest';
import type { DurableFileChange } from './types';
import { applySplices, isRawText, scanFile, scanTemplate, skipString, spanOf, splitFrontmatter, type Span, type Splice, type Tag } from '@/store/seo/astroScan';
import { maskSourceText } from '@/core/manifest/sourceText';
import { isComponentFile, isComponentPageFile, PAGE_NAME_MARKER } from '@/utils/componentPages';
import { importSpecifierFor } from '@/utils/localStructural';
import { undeletable } from '@/utils/cardFields';
import { findLocalProjectEntry } from '@/utils/localMode';
import { createSourceIdentityMap, sourceVersion, type PreservedSourceSpan } from '@/vite-plugin/source-transform-identity';
import { astroImportPaths } from '../../../../preview-template/src/plugins/sq-component-imports.js';
// @ts-expect-error the structural writer's own rules: a layer's range, and what goes with it
import { computeRemovalRegion, resolveElementSpan } from '../../../../preview-template/src/plugins/sq-source-transforms.js';
import { mainLines, mainTagOf, rewrite } from './componentPage';
import { offsetOf } from './componentPageLayout';
import { projectedComponentImporters } from './componentProperties';
import { readDeletedMark, withDeletedMark, withoutDeletedMark, type DeletedMain } from './deletedMark';
import { FOLDER_MANIFEST_FILE } from './featureAcceptance';
import { acceptFileChanges, finishAcceptedFiles } from './fileAcceptance';
import { namesNeeded } from './namesNeeded';
import { readProjectedSourceState } from './projectedSource';
import type { prepareSourceGesture } from './sourceGesture';
import { borrowedBy, boundNames, freeImportName, importedNames, importTarget, importTargets, mentions } from './templateScope';

export interface DeletePlanIO {
  read(file: string): Promise<string | null>;
  /** Files that import `component` directly, waiting edits included. */
  importers(component: string): Promise<string[]>;
}

export interface DeleteRequest {
  /** src/components/… */
  components: string[];
  /** Component pages that go too. */
  pages?: string[];
  /** Mains the caller already cut out of their page. */
  taken?: ReadonlyMap<string, DeletedMain>;
}

interface BoardMain {
  component: string;
  /** The name the page uses. */
  name: string;
  /** The tag or set frame itself. */
  own: Span;
  /** What goes with it: the whole expression when it stands alone in one. */
  span: Span;
  /** It shares an expression with other markup, so it cannot be cut out. */
  shared: boolean;
}

export const lf = (text: string) => text.replace(/\r\n/g, '\n');
/** The text with the line endings of the file it came from. */
export const endingsOf = (file: string, text: string) => file.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text;
const inside = (inner: Span, outer: Span) => inner.start >= outer.start && inner.end <= outer.end;
/** A span with the rest of its line, when nothing else stands on it. */
const cut = (source: string, span: Span): Splice => ({ ...computeRemovalRegion(source, span) as Span, text: '' });

/** Code without its comments; a string is a run of `"`. Same length: `?.` reads `..`, and `??` guards like `||`. */
function plainCode(code: string): string {
  const comment = /\/\/.*|\/\*[\s\S]*?\*\//y;
  let out = '';
  while (out.length < code.length) {
    const at = comment.lastIndex = out.length;
    if (comment.test(code)) out += ' '.repeat(comment.lastIndex - at);
    else if (/["'`]/.test(code[at])) out += '"'.repeat(Math.min(skipString(code, at), code.length) - at);
    else out += code[at];
  }
  return out.replace(/\?\.(?!\d)/g, '..').replace(/\?\?/g, '||');
}

/** Values that show nothing. */
const NOTHING = '(?:null|undefined|false|""(?!"))';
const returnsValue = (code: string) => new RegExp(`\\breturn\\b(?!\\s*${NOTHING}?\\s*(?:[;}\\n]|$))`).test(code);
/** Every closed bracket pair and fragment as one `#`; a block that returns a value keeps saying so. */
function folded(code: string): string {
  for (let before = ''; before !== code;) {
    before = code;
    code = code.replace(/\([^()[\]{}]*\)|\[[^()[\]{}]*\]|\{[^()[\]{}]*\}|<>(?:(?!<\/?>)[^{}])*<\/>/g,
      group => /^\{\s*\}$/.test(group) ? '' : group[0] === '{' && returnsValue(group) ? ' return #; ' : '#');
  }
  return code;
}
/** Where the condition before `&&` or `?` starts. */
const GUARD = /[([{?:,;]|\|\||=>|\breturn\b/g, CONDITION = /[([{?:,;]|=>|\breturn\b/g;
const beforeCondition = (code: string, starts: RegExp) =>
  code.slice(0, [...code.matchAll(starts)].reduce((_, m) => m.index + m[0].length, 0));
/** The innermost of the brackets still open: `{` is code, `<>` is markup again. */
const innermost = (code: string) => code.match(/<>|\{/g)?.pop() ?? '<>';

/** The code beside a tag, between the same parent's tags: one text from `start` to `end`, markup in it blank. */
function codeBeside(source: string, tags: Tag[], code: Span[], tag: Tag) {
  const siblings = tags.filter(t => t.parent === tag.parent).map(spanOf);
  const parent = tags[tag.parent];
  const from = parent?.openEnd ?? 0;
  const parts = code.filter(c => c.start >= from && c.end <= (parent?.close?.start ?? source.length) && !siblings.some(s => inside(c, s)));
  const around = (start: number, end: number) => {
    let text = '';
    for (const c of parts) if (c.start >= start && c.end <= end) text += ' '.repeat(c.start - start - text.length) + plainCode(source.slice(c.start, c.end));
    return text;
  };
  return { from, around };
}
/** Where the braces still open at the end of `head` stand, the outermost first. */
function openBraces(head: string, from: number): number[] {
  const opened: number[] = [];
  for (const { 0: brace, index } of head.matchAll(/[{}]/g)) if (brace === '{') opened.push(from + index); else opened.pop();
  return opened;
}

/**
 * The `{…}` a tag stands in, when nothing but the tag can come out of it: under
 * guards, `cond ? tag : null`, loops, and alone in a fragment. Anything not
 * known to show nothing counts as content of the page: then null.
 */
function wholeExpression(source: string, tags: Tag[], code: Span[], tag: Tag, own: Span): Span | null {
  // Only the code around the tag: markup beside it is blank here, and looked for at the end.
  const { from, around } = codeBeside(source, tags, code, tag);
  const [head, tail] = [around(from, own.start), around(own.end, source.length)];
  const opened = openBraces(head, from), closed: number[] = [];
  let depth = 0;
  for (const { 0: brace, index } of tail.matchAll(/[{}]/g)) if (brace === '{') depth++; else if (depth) depth--; else closed.push(own.end + index + 1);

  // From the tag outwards, one step at a time.
  let h = folded(head), t = folded(tail);
  let blocks = 0;
  /** What stands there is a function returning the tag. */
  let callback = false;
  for (;;) {
    h = h.trimEnd();
    t = t.trimStart();
    let m: RegExpExecArray | null;
    if (innermost(h) === '<>') {
      if (!h.endsWith('<>') || !t.startsWith('</>')) return null;
      [h, t] = [h.slice(0, -2), t.slice(3)];
    } else if (h.endsWith('{')) {
      if (innermost(h.slice(0, -1)) === '{' || t[0] !== '}') return null;
      const span = { start: opened[opened.length - 1 - blocks], end: closed[blocks] };
      return tags.some(other => inside(spanOf(other), span) && !inside(spanOf(other), own)) ? null : span;
    } else if (h.endsWith('&&')) {
      h = beforeCondition(h.slice(0, -2), GUARD);
    } else if (h.endsWith('?') && (m = new RegExp(`^:\\s*${NOTHING}(?![\\w$])`).exec(t))) {
      [h, t] = [beforeCondition(h.slice(0, -1), CONDITION), t.slice(m[0].length)];
    } else if ((m = new RegExp(`\\?\\s*${NOTHING}\\s*:$`).exec(h))) {
      h = beforeCondition(h.slice(0, m.index), CONDITION);
    } else if ((m = /(?:async\s+)?[\w$#]+\s*=>$/.exec(h))) {
      h = h.slice(0, m.index);
      callback = true;
    } else if (/\breturn$/.test(h)) {
      const block = h.lastIndexOf('{'), end = t.indexOf('}');
      if (!/^[;}]/.test(t) || returnsValue(h.slice(block, -'return'.length)) || returnsValue(t.slice(0, end))) return null;
      [h, t] = [h.slice(0, block).trimEnd(), t.slice(end + 1)];
      blocks++;
      callback = true;
      if (!h.endsWith('=>')) {
        if (!(m = /\bfunction\b[\w$\s]*#$/.exec(h))) return null;
        h = h.slice(0, m.index);
      }
    } else {
      // The array that `Array.from` counts by shows nothing itself.
      if (callback) h = h.replace(/(\bArray\s*\.\s*from\s*\()[^([{]*,$/, '$1');
      const close = h.endsWith('(') ? /^,?\s*\)/ : h.endsWith('[') ? /^,?\s*\]/ : null;
      if (!close || !(m = close.exec(t))) return null;
      const call = h.endsWith('(');
      [h, t] = [h.slice(0, -1).trimEnd(), t.slice(m[0].length)];
      m = /(?:\b(?:await|new)\s+)?[\w$#"!]+(?:\s*\.+\s*[\w$#!]+)*$/.exec(h);
      if (!m || m[0] === 'return') continue;
      // `items.map(` around a function loops; around the tag itself it may do anything.
      if (!call || !callback) return null;
      h = h.slice(0, m.index);
      t = t.replace(/^(?:\s*\.+\s*(?:slice|filter|reverse|flat)\s*#)+/, '');
      callback = false;
    }
  }
}

function boardMains(page: string, source: string): BoardMain[] {
  if (!isComponentPageFile(page)) return [];
  const { tags, code } = scanFile(source);

  /** The expression around a tag that stands directly in one. */
  const expressionOf = (tag: Tag, own: Span): { span: Span; shared: boolean } => {
    if (!tag.expr || (tags[tag.parent]?.start ?? -1) > tag.expr.start) return { span: own, shared: false };
    const span = wholeExpression(source, tags, code, tag, own);
    return span ? { span, shared: false } : { span: own, shared: true };
  };

  const out: BoardMain[] = [];
  for (const [name, component] of importTargets(source, page)) {
    if (!isComponentFile(component)) continue;
    const at = mainTagOf(source, tags, name), main = at?.frame ?? at?.usage;
    if (main) out.push({ component, name, own: spanOf(main), ...expressionOf(main, spanOf(main)) });
  }
  return out.sort((a, b) => a.own.start - b.own.start);
}

const mainOf = (page: string, source: string, { span }: BoardMain): DeletedMain => ({ page, markup: source.slice(span.start, span.end) });

/** Main tags and set frames in a page, or only those inside `span`. `component` is the file they import. */
export function mainsIn(page: string, source: string, span?: Span): Array<{ component: string; main: DeletedMain; span: Span }> {
  return boardMains(page, source).filter(m => !span || inside(m.own, span))
    .map(m => ({ component: m.component, main: mainOf(page, source, m), span: m.span }));
}

/** Is the tag at `loc` the main of `component`: the marked one, or any variant in its set's frame? */
export function isMainAt(source: string, loc: SourceLocation, component: string): boolean {
  const page = lf(source), start = offsetOf(page, loc);
  return boardMains(loc.file, page).some(m => m.component === component
    && (m.own.start === start || (!page.startsWith(`<${m.name}`, m.own.start) && start > m.own.start && start < m.own.end)));
}

/** The mains in the layer at `loc`, as they are written. */
export function mainsAt(source: string, loc: SourceLocation): Array<[component: string, main: DeletedMain]> {
  const page = lf(source);
  return mainsIn(loc.file, page, resolveElementSpan(page, loc) as Span).map(({ component, main }) => [component, { ...main, markup: endingsOf(source, main.markup) }]);
}

/** The mains as cuts: one inside or right beside another is one cut with it. */
function mainCuts(source: string, mains: BoardMain[]): Splice[] {
  const spans: Span[] = [];
  for (const { span } of [...mains].sort((a, b) => a.span.start - b.span.start)) {
    const last = spans[spans.length - 1];
    if (last && /^[ \t]*$/.test(source.slice(last.end, span.start))) last.end = Math.max(last.end, span.end);
    else spans.push({ ...span });
  }
  return [...spans.map(span => cut(source, span)), ...mainLines(source, mains.map(m => m.name))];
}

/** Import statements that bring in this component and nothing else. */
const ownImports = (source: string, file: string, component: string) =>
  importedNames(source).filter(i => i.only && importTarget(file, i.spec) === component);

/** Does any kind of import in the file name this component? An alias the editor cannot resolve counts by its file name. */
function importsComponent(source: string, file: string, component: string): boolean {
  const wanted = component.toLowerCase();
  return [...astroImportPaths(source)].some(path => {
    const target = importTarget(file, path).toLowerCase();
    return target === wanted || (!/^\.\.?\//.test(path) && !target.startsWith('src/') && target.split('/').pop() === wanted.split('/').pop());
  });
}

/** Does a component page do more with the component than import it? */
function boardUses(source: string, file: string, component: string): boolean {
  const imports = ownImports(source, file, component);
  const rest = applySplices(source, imports.map(i => ({ ...i.statement, text: '' })));
  if (importsComponent(rest, file, component)) return true;
  const names = new Set(imports.map(i => i.name));
  const from = splitFrontmatter(source)?.templateStart ?? 0;
  if (borrowedBy(source, { start: from, end: source.length }).imports.some(i => names.has(i.name))) return true;
  const code = maskSourceText(splitFrontmatter(rest)?.code ?? '', true);
  const unsure = scanTemplate(source, from).complete ? '' : source.slice(from);
  return [...names].some(name => mentions(code, name) || mentions(unsure, name));
}

/** The frontmatter blanked, line for line: it holds no layers, and a mark in it holds markup. */
function templateOnly(source: string): string {
  const from = splitFrontmatter(source)?.templateStart ?? 0;
  return source.slice(0, from).replace(/[^\n]/g, ' ') + source.slice(from);
}

function changed(file: string, beforeSource: string, afterSource: string, spans: PreservedSourceSpan[]): DurableFileChange {
  const map = createSourceIdentityMap(templateOnly(lf(beforeSource)), templateOnly(lf(afterSource)), spans);
  return { file, beforeSource, afterSource,
    identityMaps: [{ ...map, beforeVersion: sourceVersion(beforeSource), afterVersion: sourceVersion(afterSource) }] };
}

/** A mark set or taken off leaves the template as it is. */
function markChange(file: string, before: string, after: string): DurableFileChange[] {
  if (after === before) return [];
  const [old, next] = [lf(before), lf(after)];
  const length = old.length - (splitFrontmatter(old)?.templateStart ?? 0);
  return [changed(file, before, after, [{ beforeStart: old.length - length, afterStart: next.length - length, length }])];
}

/** Plan a delete: what is still used is marked, the rest goes. Rejects when the use of a component cannot be checked. */
export async function planDeleteComponents(io: DeletePlanIO, request: DeleteRequest): Promise<DurableFileChange[]> {
  const sources = new Map<string, string | null>();
  const read = async (file: string) => {
    if (!sources.has(file)) sources.set(file, await io.read(file));
    return sources.get(file)!;
  };
  const pages = new Set(request.pages);
  const deleted = new Set(request.components);
  const mains = new Map<string, DeletedMain | null>(request.taken);

  // The mains on a page that goes are deleted too.
  for (const page of pages) {
    const source = lf(await read(page) ?? '');
    for (const main of boardMains(page, source)) {
      deleted.add(main.component);
      if (!mains.has(main.component)) mains.set(main.component, mainOf(page, source, main));
    }
  }

  // Every importer that stays, and the main each component loses. `deleted` grows by the mains inside a cut.
  const importers = new Map<string, string[]>();
  const boards = new Map<string, { source: string; cuts: BoardMain[] }>();
  for (const component of deleted) {
    const files = [...new Set(await io.importers(component))].filter(file => file !== component && !pages.has(file));
    importers.set(component, files);
    for (const file of files) {
      const source = await read(file);
      if (source === null || !isComponentPageFile(file)) continue;
      const board = boards.get(file) ?? { source: lf(source), cuts: [] };
      boards.set(file, board);
      if (mains.has(component)) continue;
      const all = boardMains(file, board.source);
      const main = all.find(m => m.component === component);
      if (!main) continue;
      mains.set(component, main.shared ? null : mainOf(file, board.source, main));
      if (main.shared) continue;
      for (const m of all.filter(m => inside(m.own, main.span))) {
        board.cuts.push(m);
        deleted.add(m.component);
        if (!mains.get(m.component)) mains.set(m.component, mainOf(file, board.source, m));
      }
    }
  }
  /** The component pages without the mains that go. */
  const left = new Map([...boards].map(([file, { source, cuts }]) => [file, applySplices(source, mainCuts(source, cuts))]));

  // Used: by a file that stays. A deleted component that stays keeps what it uses in turn.
  const uses = async (file: string, component: string) => {
    const board = left.get(file);
    if (board !== undefined) return boardUses(board, file, component);
    const source = await read(file);
    return source !== null && importsComponent(source, file, component);
  };
  const stays = new Set<string>();
  for (let before = -1; before !== stays.size;) {
    before = stays.size;
    for (const [component, files] of importers) {
      if (stays.has(component)) continue;
      for (const file of files) {
        if ((!deleted.has(file) || stays.has(file)) && await uses(file, component)) { stays.add(component); break; }
      }
    }
  }

  const changes: DurableFileChange[] = [];
  for (const component of deleted) {
    const source = await read(component);
    if (source === null) continue;
    if (!stays.has(component)) { changes.push({ file: component, beforeSource: source, afterSource: null }); continue; }
    const main = mains.get(component);
    // Without a main now, one an earlier delete stored stays stored.
    changes.push(...markChange(component, source, withDeletedMark(source, main
      ? { ...main, markup: request.taken?.has(component) ? main.markup : endingsOf((await read(main.page))!, main.markup) }
      : readDeletedMark(source) ?? null)));
  }
  /** Would Restore of another component miss this one on the page? */
  const stored = (file: string, component: string, names: string[]) => [...stays].some(other => {
    const main = other === component ? null : mains.get(other);
    return main?.page === file && names.some(name => mentions(main.markup, name));
  });
  for (const [file, board] of boards) {
    const taken = [...importTargets(board.source, file)].filter(([, component]) => request.taken?.get(component)?.page === file);
    const lost = new Set([...board.cuts.map(m => m.component), ...taken.map(([, component]) => component)]);
    const imports = [...importers].filter(([component, files]) => files.includes(file)
      && (!stays.has(component) || lost.has(component)) && !boardUses(left.get(file)!, file, component))
      .flatMap(([component]) => {
        const own = ownImports(board.source, file, component);
        return stays.has(component) && stored(file, component, own.map(i => i.name)) ? [] : own;
      });
    const cutNames = new Set(board.cuts.map(m => m.name));
    const page = rewrite(board.source, [...mainCuts(board.source, board.cuts), ...imports.map(i => cut(board.source, i.statement)),
      ...mainLines(board.source, [...imports.map(i => i.name), ...taken.map(([name]) => name)].filter(name => !cutNames.has(name)))]);
    const before = (await read(file))!;
    if (page.text !== board.source) changes.push(changed(file, before, endingsOf(before, page.text), page.spans));
  }
  for (const page of pages) {
    const source = await read(page);
    if (source !== null) changes.push({ file: page, beforeSource: source, afterSource: null });
  }
  return changes;
}

/** The stored markup with the main, and the copies in it, under another name. */
function renamed(markup: string, name: string, next: string): string {
  const splices: Splice[] = [];
  const at = (start: number) => splices.push({ start, end: start + name.length, text: next });
  for (const tag of scanTemplate(markup).tags) {
    if (tag.name.split('.')[0] === name) {
      at(tag.start + 1);
      if (tag.close) at(markup.indexOf(name, tag.close.start));
    }
    const set = tag.attrs.find(a => a.name === 'data-sq-set' && a.kind === 'quoted' && a.value === name);
    if (set) at(markup.lastIndexOf(name, set.end));
  }
  return applySplices(markup, splices);
}

/** A main back on its page: before the layer of the artboard that holds the first copy left, else last in it. */
function mainPlace(source: string, names: ReadonlySet<string>, markup: string): Splice {
  const { tags, code } = scanFile(source);
  const top = tags.filter(tag => tag.parent < 0 && !isRawText(tag));
  const board = top.length === 1 && top[0].close && !names.has(top[0].name) ? top[0] : undefined;
  let child = tags.find(tag => names.has(tag.name));
  while (child && child.parent >= 0 && tags[child.parent] !== board) child = tags[child.parent];

  const lineOf = (at: number) => source.lastIndexOf('\n', at - 1) + 1;
  const ownLine = (at: number) => /^[ \t]*$/.test(source.slice(lineOf(at), at));
  if (child) {
    const { from, around } = codeBeside(source, tags, code, child);
    const at = openBraces(around(from, child.start), from)[0] ?? child.start;
    return { start: at, end: at, text: ownLine(at) ? `${markup}\n${source.slice(lineOf(at), at)}` : markup };
  }
  if (!board) return { start: source.length, end: source.length, text: `${/(^|\n)$/.test(source) ? '' : '\n'}${markup}\n` };
  const at = board.close!.start;
  if (!ownLine(at)) return { start: at, end: at, text: markup };
  const last = tags.filter(tag => tags[tag.parent] === board && !tag.expr && ownLine(tag.start)).pop();
  const indent = last ? source.slice(lineOf(last.start), last.start) : `${source.slice(lineOf(at), at)}  `;
  return { start: lineOf(at), end: lineOf(at), text: `${indent}${markup}\n` };
}

/** The page with the main a mark stored. Null when it has one, or would break with it. */
function withMain(page: string, source: string, component: string, stored: string) {
  if (boardMains(page, source).some(m => m.component === component)) return null;
  const first = scanTemplate(stored).tags[0];
  const name = first?.attrs.find(a => a.name === 'data-sq-set' && a.kind === 'quoted')?.value ?? first?.name;
  if (!name || !/^[A-Z][\w$]*$/.test(name)) return null;

  const imports = importedNames(source);
  const own = new Set(imports.filter(i => i.clause === i.name && importTarget(page, i.spec) === component).map(i => i.name));
  const spec = importSpecifierFor(page, component);
  const used = own.has(name) ? name : [...own][0] ?? freeImportName(source, name, spec);
  const markup = used === name ? stored : renamed(stored, name, used);
  const bound = boundNames(source).add(used);
  if (used !== name) bound.delete(name);
  if (namesNeeded(markup).some(needed => !bound.has(needed))) return null;

  const fm = splitFrontmatter(source);
  const importLine = own.size ? '' : `import ${used} from '${spec}';\n`;
  const mark = `// @sq-main ${used}`;
  const markLine = fm?.code.split('\n').some(line => line.trim() === mark) ? '' : `${mark}\n`;
  const insert = (at: number, text: string): Splice => ({ start: at, end: at, text });
  const place = mainPlace(source, own.add(used), markup);
  if (!fm) return rewrite(source, [insert(0, `---\n${importLine}${markLine}---\n`), place]);
  const pageName = new RegExp(`^[ \\t]*//[ \\t]*${PAGE_NAME_MARKER}[ \\t].*$`, 'm').exec(fm.code);
  const above = pageName ? fm.codeStart + pageName.index : imports.length ? Math.max(...imports.map(i => i.statement.end)) : null;
  return rewrite(source, [insert(fm.codeStart, importLine), insert(above === null ? fm.codeStart : source.indexOf('\n', above) + 1, markLine), place]);
}

/** Plan a restore: the mark goes, and the main it stored comes back to its component page. */
export async function planRestoreComponent(io: Pick<DeletePlanIO, 'read'>, component: string): Promise<DurableFileChange[]> {
  const source = await io.read(component);
  if (source === null) throw new Error('That component no longer exists');
  const main = readDeletedMark(source);
  const changes = markChange(component, source, withoutDeletedMark(source));
  const before = main && isComponentPageFile(main.page) ? await io.read(main.page) : null;
  if (!main || before === null) return changes;
  const page = withMain(main.page, lf(before), component, lf(main.markup));
  if (page) changes.push(changed(main.page, before, endingsOf(before, page.text), page.spans));
  return changes;
}

/** Plan the clean-up: marked files no file imports any more, or only ones that go. Rejects when the imports cannot be checked. */
export async function planCleanup(io: DeletePlanIO, marked: readonly string[]): Promise<DurableFileChange[]> {
  const unused = new Map<string, { source: string; importers: string[] }>();
  for (const file of marked) {
    const source = await io.read(file);
    if (source !== null && readDeletedMark(source) !== undefined) unused.set(file, { source, importers: await io.importers(file) });
  }
  for (let before = -1; before !== unused.size;) {
    before = unused.size;
    for (const [file, { importers }] of unused) if (importers.some(importer => !unused.has(importer))) unused.delete(file);
  }
  return [...unused].map(([file, { source }]) => ({ file, beforeSource: source, afterSource: null }));
}

/** Reads for a plan made inside the acceptance slot: edits still waiting to be saved are included. */
export function deletePlanIO(projectId: string, projectPath: string): DeletePlanIO {
  return {
    read: file => readProjectedSourceState(projectId, file),
    importers: componentPath => projectedComponentImporters({ projectId, projectPath, componentPath }),
  };
}

/** Reads a file as the gesture left it: its own version first, where null is a file it deletes. */
export const readInGesture = (gesture: ReturnType<typeof prepareSourceGesture>, projectId: string) => async (file: string): Promise<string | null> =>
  gesture.files.has(file) ? gesture.files.get(file)!.afterSource : readProjectedSourceState(projectId, file);

/** The changes of a component delete, planned on the gesture's own files and joined to them. */
async function deleteInGesture(gesture: ReturnType<typeof prepareSourceGesture>, projectId: string, request: DeleteRequest): Promise<DurableFileChange[]> {
  let changes: DurableFileChange[];
  try {
    const projectPath = findLocalProjectEntry(projectId)?.path;
    if (!projectPath) throw new Error('Project storage is not ready');
    changes = await planDeleteComponents({ ...deletePlanIO(projectId, projectPath), read: readInGesture(gesture, projectId) }, request);
  } catch (error) {
    // The cause talks about files and imports: for the log, never for the toast.
    console.error('Deleting the component failed:', error);
    throw new Error();
  }
  for (const change of changes) {
    const own = gesture.files.get(change.file);
    if (!own) gesture.files.set(change.file, change);
    else if (change.afterSource === null) gesture.files.set(change.file, { file: change.file, beforeSource: own.beforeSource, afterSource: null });
    else gesture.rewrite(change.file, change.afterSource, change.identityMaps);
  }
  return changes;
}

/**
 * Delete the components whose mains a canvas delete has just taken off their
 * page, in the same gesture. Returns the markup the marks store: the page keeps
 * what that needs.
 */
export async function deleteTakenMains(gesture: ReturnType<typeof prepareSourceGesture>, projectId: string,
  taken: ReadonlyMap<string, DeletedMain>): Promise<string[]> {
  if (!taken.size) return [];
  const changes = await deleteInGesture(gesture, projectId, { components: [...taken.keys()], taken });
  const gone = new Set(changes.filter(c => c.afterSource === null).map(c => c.file));
  return [...taken].filter(([component]) => !gone.has(component)).map(([, main]) => main.markup);
}

/** Nothing left to draw: only comments of either kind, styles, scripts and empty fragments. */
function drawsNothing(source: string): boolean {
  const from = splitFrontmatter(source)?.templateStart ?? 0;
  const { tags, code } = scanTemplate(source, from);
  const silent = [...tags.filter(tag => /^(style|script|link|meta)$/.test(tag.name)).map(spanOf),
    ...code.filter(c => !/[^{}\s]/.test(plainCode(source.slice(c.start, c.end))))];
  return !applySplices(source, silent.map(span => ({ ...span, text: '' }))).slice(from)
    .replace(/<!--[\s\S]*?-->|<\/?(?:Fragment\s*)?>/g, '').trim();
}

/**
 * The outermost layer of a component, deleted in the component's own view, is
 * the component: emptying its file would empty every copy, with no way back.
 * Its file stays as it was and the component is deleted, as in Assets. `keep`
 * (Cut) only leaves it alone, and so does Delete where Assets has none. Returns
 * those components.
 */
export async function deleteEmptiedComponents(gesture: ReturnType<typeof prepareSourceGesture>, projectId: string, keep = false): Promise<string[]> {
  const emptied = [...gesture.files.values()].filter(({ file, beforeSource, afterSource }) =>
    isComponentFile(file) && beforeSource !== null && afterSource !== null && !drawsNothing(beforeSource) && drawsNothing(afterSource)).map(c => c.file);
  for (const file of emptied) gesture.files.delete(file);
  const components = keep ? [] : emptied.filter(file => !undeletable(file));
  if (components.length) await deleteInGesture(gesture, projectId, { components });
  return emptied;
}

/** One accepted step. The plan is made inside the acceptance slot. */
async function accept(projectId: string, plan: () => Promise<DurableFileChange[]>, snapshot?: MutationSnapshot, background?: boolean): Promise<{ ok: true; files: DurableFileChange[] } | { ok: false; reason: string }> {
  try {
    const accepted = await acceptFileChanges(`wc://${projectId}`, plan, undefined, () => {}, snapshot, { background, shifts: 'gesture' });
    void finishAcceptedFiles(accepted);
    return { ok: true, files: accepted.files ?? [] };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Delete components and component pages, and save the folders that change with
 * them, as one step. `rewire` first takes the components out of files that get
 * something else instead. `deleted`: the files marked or removed.
 */
export async function deleteComponents({ projectId, projectPath, components, pages, folders, rewire, snapshot }: {
  projectId: string; projectPath: string; components: string[]; pages?: string[]; folders?: FolderManifest;
  rewire?: (read: DeletePlanIO['read']) => Promise<DurableFileChange[]>; snapshot?: MutationSnapshot;
}): Promise<{ ok: true; deleted: string[] } | { ok: false; reason: string }> {
  const result = await accept(projectId, async () => {
    const io = deletePlanIO(projectId, projectPath);
    const rewired = new Map((await rewire?.(io.read) ?? []).map(change => [change.file, change]));
    const read = async (file: string) => rewired.has(file) ? rewired.get(file)!.afterSource : io.read(file);
    const changes = [...rewired.values(), ...await planDeleteComponents({ ...io, read }, { components, pages })];
    if (folders) {
      const beforeSource = await readProjectedSourceState(projectId, FOLDER_MANIFEST_FILE);
      const afterSource = JSON.stringify(decodeFolderManifest(folders), null, 2) + '\n';
      if (afterSource !== beforeSource) changes.push({ file: FOLDER_MANIFEST_FILE, beforeSource, afterSource });
    }
    return changes;
  }, snapshot);
  return result.ok ? { ok: true, deleted: result.files.filter(c => c.afterSource === null || readDeletedMark(c.afterSource) !== undefined).map(c => c.file) } : result;
}

/** Take the mark off a deleted component and put its main back, as one step. */
export async function restoreComponent({ projectId, component, snapshot }: {
  projectId: string; component: string; snapshot?: MutationSnapshot;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const result = await accept(projectId, () => planRestoreComponent({ read: file => readProjectedSourceState(projectId, file) }, component), snapshot);
  return result.ok ? { ok: true } : result;
}

/** Remove the deleted components nothing uses any more: no undo step, and never in the user's way. */
export async function cleanUpDeletedComponents({ projectId, projectPath, marked }: { projectId: string; projectPath: string; marked: readonly string[] }): Promise<void> {
  const result = await accept(projectId, () => planCleanup(deletePlanIO(projectId, projectPath), marked), undefined, true);
  if (!result.ok) console.error('[deleted components] clean-up skipped', result.reason);
}
